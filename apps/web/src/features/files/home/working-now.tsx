import { replaceEqualDeep, useQuery } from "@tanstack/react-query";
import { memo, useMemo, useRef } from "react";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { GitBranchIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { chatWorkQuery } from "@/features/chats/chat-work";
import { useNow } from "@/features/chats/use-now";
import { NameText } from "@/features/chats/work-line";
import { WorkingWord } from "@/features/chats/working-word";
import { routinesQuery } from "@/features/routines/api";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { isStill, openOf, type RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { runTime } from "@/lib/time";
import type { TreeState } from "@/lib/tree/tree-state";
import type { OpenItem } from "@/shell/open-item";
import { clockFrom, workNote, workRows, type WorkRow } from "./at-work";
import { MoreRows, TryAgain } from "./home-section";
import { placeMark } from "./place-mark";
import type { Places } from "./place";
import type { LinkTo } from "./use-home-links";
import { useShowMore } from "./use-show-more";

/*
 * "Working now": the agents at work, on Home for a person who has More detail on, and only while one
 * works. Its rows come from the list behind the button in the workspace row (features/runs), so both
 * say the same. Its clock ticks here and nowhere else on the page.
 */

/** Rows at first. */
const FIRST_ROWS = 5;

interface WorkingNowProps {
  tree: TreeState;
  places: Places;
  link: LinkTo;
  /** Something was opened from here. */
  onSeen: () => void;
  /** The list couldn't be read. */
  failed: boolean;
  onRetry: () => void;
}

export function WorkingNow({ tree, places, link, onSeen, failed, onRetry }: WorkingNowProps) {
  const { workspace, me } = useActiveWorkspace();
  const { rows } = useRunning();
  // Read once for the chats and routines that work now. The side panel reads the chats' again.
  const chats = useQuery({ ...chatWorkQuery(workspace.id), refetchInterval: false, enabled: rows.some((row) => row.target.chatId) }).data;
  const routines = useQuery({ ...routinesQuery(workspace.id), refetchInterval: false, enabled: rows.some((row) => row.target.routineId) }).data;
  const last = useRef<WorkRow[]>([]);
  const work = useMemo(() => {
    const facts = { chats: chats ?? {}, tree, places, routines: new Map((routines ?? []).map((routine) => [routine.id, routine.folder.teamId])) };
    // A step in one row leaves the other rows as they are.
    last.current = replaceEqualDeep(last.current, workRows(rows, me.user.id, facts));
    return last.current;
  }, [rows, chats, routines, tree, places, me.user.id]);
  return (
    <WorkingNowView
      rows={work}
      me={me.user.id}
      link={link}
      onSheet={(run) => {
        const target = openOf(run);
        onSeen();
        if (target.to === "sheet") openRunSheet({ runId: target.runId, title: target.title, ...(target.path ? { path: target.path } : {}) });
      }}
      failed={failed}
      onRetry={onRetry}
    />
  );
}

export interface WorkingNowViewProps {
  rows: readonly WorkRow[];
  /** The person reading. */
  me: string;
  link: LinkTo;
  /** Opens a run that has no page of its own. */
  onSheet: (run: RunningRow) => void;
  failed: boolean;
  onRetry: () => void;
}

export function WorkingNowView({ rows, me, link, onSheet, failed, onRetry }: WorkingNowViewProps) {
  if (rows.length === 0 && !failed) return null;
  return (
    <section aria-labelledby="home-working" className="flex flex-col pt-6">
      <SectionTitle id="home-working" className="mb-1.5 px-1">
        Working now
      </SectionTitle>
      {rows.length > 0 ? <Rows rows={rows} me={me} link={link} onSheet={onSheet} /> : <TryAgain onRetry={onRetry}>Can't load what's working now.</TryAgain>}
    </section>
  );
}

/** The rows and their clock: each second draws only the times that changed. */
function Rows({ rows, me, link, onSheet }: Pick<WorkingNowViewProps, "rows" | "me" | "link" | "onSheet">) {
  const now = useNow(1_000);
  const { shown, list, more } = useShowMore(rows, FIRST_ROWS);
  return (
    <ChatItemsProvider>
      <ul ref={list} aria-labelledby="home-working" className="tabular-nums">
        {shown.map((row) => (
          <li key={row.run.id}>
            <Row row={row} time={runTime(clockFrom(row.run), now)} me={me} link={link} onSheet={onSheet} />
          </li>
        ))}
      </ul>
      {more ? <MoreRows onClick={more} /> : null}
    </ChatItemsProvider>
  );
}

const Row = memo(function Row({ row: { run, branch, place }, time, me, link, onSheet }: { row: WorkRow; time: string } & Pick<WorkingNowViewProps, "me" | "link" | "onSheet">) {
  const item = itemOf(run);
  const note = workNote(run, me);
  const still = isStill(run);
  return (
    <ListRow
      title={run.title}
      // The dots move while its agent works, and while it waits for the reader, beside the amber tag.
      picture={still ? <HalftoneSea state="done" size="dots-lg" /> : undefined}
      working={still ? false : run.waiting ? "An agent is waiting" : "An agent is working"}
      note={note === null ? <WorkingWord runId={run.id} /> : typeof note === "string" ? note : <NameText parts={note} />}
      tags={run.waiting ? <ChangeTags tags={changeTags({ waiting: true })} /> : branch ? <Branch name={branch} /> : null}
      place={placeMark(place, 14.6)}
      // A lead's clock stands while it waits for the agents it started. The room stays.
      time={time || "\u00a0"}
      {...(item ? { render: <a {...link({ item })} /> } : { onClick: () => onSheet(run) })}
    />
  );
});

/** A repository's branch, never wider than a short sentence. In a narrow window its icon says it, and the row's tooltip has the name. */
function Branch({ name }: { name: string }) {
  return (
    <Tag tone="gray" icon={<HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-[13px]" />} className="gap-[5px] pr-[7px] pl-[5px] @max-[560px]/page:gap-0 @max-[560px]/page:px-1">
      <span className="sr-only">Branch </span>
      <span {...CUT} className="block max-w-[10rem] truncate @max-[560px]/page:sr-only">
        {name}
      </span>
    </Tag>
  );
}

/** The chat or the task an agent is in; null for work with no page of its own. */
function itemOf(run: RunningRow): OpenItem | null {
  const target = openOf(run);
  if (target.to === "chat") return { kind: "chat", chat: { id: target.chatId, title: target.title } };
  if (target.to === "task") return { kind: "task", id: target.taskId, title: target.title };
  return null;
}
