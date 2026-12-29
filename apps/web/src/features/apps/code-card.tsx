import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { Tag } from "@otterflo/ui/components/tag";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { thingName } from "@otterflo/ui/lib/thing-name";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { membersQuery } from "@/features/chats/api";
import { useNow } from "@/features/chats/use-now";
import { byWords } from "@/features/code/change-view";
import { rowState, type CodeChange } from "@/features/code/list";
import { useRepos } from "@/features/code/repos";
import { useChanges, useLiveChanges } from "@/features/code/use-changes";
import { TryAgain } from "@/features/files/home/home-section";
import type { RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pageTime } from "@/lib/time";
import { AppCard, PictureWaits, Quiet, type InMenu } from "./app-card";
import { APPS } from "./apps";
import { codeInShort } from "./code-in-short";

/** Code: the newest open changes in the repositories the person can open. */
export function CodeCard({ inMenu }: { inMenu: InMenu }) {
  const { workspace } = useActiveWorkspace();
  const repos = useRepos(workspace.id);
  const { query, rows, counts, unread } = useChanges(workspace.id, "open", { enabled: repos.loaded && repos.nothing === null });
  useLiveChanges(workspace.id);
  const failed = repos.failed || (query.isError && rows.length === 0);
  const short = codeInShort(repos, counts && { rows, counts, unread });
  const instead = failed ? (
    <TryAgain onRetry={() => void (repos.failed ? repos.retry() : query.refetch())}>Can't load your changes.</TryAgain>
  ) : short.quiet ? (
    <Quiet>{short.quiet}</Quiet>
  ) : null;
  return <AppCard app={APPS.code} line={short.line} inMenu={inMenu} target={short.target} instead={instead} picture={short.line ? <Newest changes={rows.slice(0, CHANGES)} /> : <PictureWaits />} />;
}

/** As many as stand side by side. */
const CHANGES = 3;

/** Each has a third of the room, also when there are fewer. One that has no room beside the others is left out whole. */
function Newest({ changes }: { changes: readonly CodeChange[] }) {
  const { workspace, me } = useActiveWorkspace();
  const { rows: runs } = useRunning();
  const people = useQuery(membersQuery(workspace.id)).data;
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  return (
    <div className="grid min-w-0 flex-1 auto-rows-[0px] grid-cols-[repeat(auto-fill,minmax(max(160px,(100%-24px)/3),1fr))] grid-rows-[196px] gap-x-3 overflow-hidden">
      {changes.map((change) => (
        <Change key={change.id} change={change} runs={runs} me={me.user.id} picture={people?.find(({ userId }) => userId === change.by.person?.userId)?.image ?? null} now={now} />
      ))}
    </div>
  );
}

function Change({ change, runs, me, picture, now }: { change: CodeChange; runs: readonly RunningRow[]; me: string; /** Of the person who made it. */ picture: string | null; now: Date }) {
  const state = rowState(change, runs);
  const { agent, person } = change.by;
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-[9px] border border-line-raised bg-card px-3.5 pt-[13px] pb-3">
      <div className="flex shrink-0 items-start gap-2">
        <span {...CUT} className="line-clamp-3 min-w-0 flex-1 text-sm font-medium wrap-anywhere text-foreground">
          {thingName(change.title)}
        </span>
        {state === "working" ? <WorkingDots label="" className="mt-[3px]" /> : state === "ready" ? <Tag tone="green">Ready</Tag> : null}
      </div>
      <ChangeTags tags={changeTags({ waiting: state === "asks", changes: change.changes })} size="row" className="mt-1" />
      <div className="mt-auto flex flex-col gap-1.5 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          {agent ? <Face aria-hidden agent={{ harness: agent.id, name: agent.name }} size={20} /> : <Face aria-hidden name={person?.name ?? "Someone"} picture={picture} size={20} />}
          <span {...CUT} className="min-w-0 truncate">
            {byWords(change.by, me)}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <ColorIcon name="repo" size={14} className="mx-[3px]" />
          <span {...CUT} className="min-w-0 flex-1 truncate">
            {change.name}
          </span>
          <span className="shrink-0">{pageTime(change.at, now)}</span>
        </span>
      </div>
    </div>
  );
}
