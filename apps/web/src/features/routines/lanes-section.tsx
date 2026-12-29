import { Link } from "@tanstack/react-router";
import { useId, useLayoutEffect, useRef, type ComponentProps } from "react";
import { AskButton } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Alert02Icon, Cancel01Icon, HourglassIcon, HugeiconsIcon, SkipForwardIcon, SquareIcon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { momentTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { called } from "./display";
import { checkerLine } from "./lanes";
import { usePart } from "./pointing";
import { isMineToCheck, laneRows, resultWords, type LaneRow, type ResultMark, type ResultWords } from "./results";
import { Row, ROW_CONTROL, TONES } from "./row";
import type { Routine, RoutineResult } from "./types";
import { useCheckResult } from "./use-check-result";
import type { Firings } from "./use-firings";

const SIGNS: Record<Exclude<ResultMark, "working" | "still">, IconSvgElement> = {
  check: HourglassIcon,
  late: Alert02Icon,
  done: Tick02Icon,
  failed: Cancel01Icon,
  stopped: SquareIcon,
  skipped: SkipForwardIcon,
};

/** A result's sign: the dots while its agent is at it, else how it went. */
function Sign({ mark, tone }: Pick<ResultWords, "mark" | "tone">) {
  if (mark === "working" || mark === "still") return <HalftoneSea state={mark === "working" ? "working" : "done"} size="dots" />;
  return <HugeiconsIcon icon={SIGNS[mark]} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", mark === "done" ? "text-success" : TONES[tone])} />;
}

/** All that is known of it, in one line: "Late, waiting for you, Sam had until 11:30 AM". */
const said = ({ text, more }: ResultWords) => (more ? `${text}, ${more}` : text);

/** Its sign and its words. `isWhole`: with what is quiet in them. */
function How({ words, taskId = null, isWhole = false, id, className }: { words: ResultWords; taskId?: string | null; isWhole?: boolean; id?: string; className?: string }) {
  return (
    <span id={id} title={isWhole || !words.more ? undefined : said(words)} className={cn("flex min-w-0 items-start gap-2", className)}>
      <span className="flex h-5 shrink-0 items-center">
        <Sign {...words} />
      </span>
      {taskId ? <span className="shrink-0 text-muted-foreground tabular-nums">{taskId}</span> : null}
      <span className="min-w-0 wrap-anywhere">
        <span className={TONES[words.tone]}>{words.text}</span>
        {isWhole && words.more ? <span className="text-muted-foreground">, {words.more}</span> : null}
      </span>
    </span>
  );
}

/** The lanes of a routine: how it went in each of them last, and who that waits for. A click opens the task it made there. */
export function Lanes({ routine, firings }: { routine: Routine; firings: Firings }) {
  const { me } = useActiveWorkspace();
  const id = useId();
  const now = useNow(60_000);
  const { check, checking } = useCheckResult(routine);
  const checker = checkerLine(routine.keeper, me.user.id);
  const rows = laneRows(routine.lanes, firings.all ?? []);
  const newest = rows.flatMap(({ last }) => (last ? [last.createdAt] : [])).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <SectionTitle id={id} note={checker} action={newest ? <span className={cn(checker && "@max-[480px]/page:hidden")}>{momentTitle(newest, now)}</span> : null}>
        Lanes
      </SectionTitle>
      <ul aria-labelledby={id} className="flex flex-col">
        {rows.map((row) => (
          <Lane
            key={row.lane.id}
            routine={routine}
            row={row}
            words={row.last ? resultWords(row.last, routine, me.user.id, now) : null}
            isRead={firings.all !== null || firings.failed}
            onCheck={row.last && isMineToCheck(row.last, me.user.id) ? () => check(row.last!) : undefined}
            isChecking={checking.has(row.last?.id ?? "")}
          />
        ))}
      </ul>
    </section>
  );
}

/** A line of its own in a narrow page only. */
const LINE = "contents @max-[560px]/page:flex @max-[560px]/page:min-w-0 @max-[560px]/page:items-start @max-[560px]/page:gap-2.5";

function Lane({
  routine,
  row: { lane, last, recent },
  words,
  isRead,
  onCheck,
  isChecking,
}: {
  routine: Routine;
  row: LaneRow;
  words: ResultWords | null;
  isRead: boolean;
  /** Says that it looks good. Only for the one it waits for. */
  onCheck?: () => void;
  isChecking: boolean;
}) {
  const { me } = useActiveWorkspace();
  const { byId } = useTaskTeams();
  const id = useId();
  const taskId = last?.taskId ?? null;
  const { pointed, onAsk } = usePart({ kind: "lane", id: lane.id, label: lane.name, text: [`${routine.name} in ${lane.folder?.path ?? "a folder that is gone"}.`, words && `Last: ${taskId ? `${taskId}, ` : ""}${said(words)}.`].filter(Boolean).join(" ") });

  // Who checks this one, where that is somebody else than for the other lanes and its words don't say it.
  const own = lane.keeper && lane.keeper.userId !== routine.keeper?.userId && last?.holder?.userId !== lane.keeper.userId ? called(lane.keeper, me.user.id) : null;
  const facts = [lane.folder && lane.folder.name !== lane.name ? `In ${lane.folder.name}` : null, own && (own === "you" ? "You check it" : `${own} checks it`)].filter(Boolean).join(", ");

  return (
    <Row opens={taskId !== null} pointed={pointed} className="flex min-h-[42px] items-center gap-x-2.5 py-[5px] @max-[560px]/page:items-start @max-[560px]/page:py-2">
      <TeamFolderSquare team={lane.folder ? byId.get(lane.folder.teamId) : undefined} size={20} className="shrink-0" />
      {/* One line, and two in a narrow page: the lane with what to do about it, and how it went there. */}
      <span className="contents @max-[560px]/page:flex @max-[560px]/page:min-w-0 @max-[560px]/page:flex-1 @max-[560px]/page:flex-col @max-[560px]/page:gap-0.5">
        <span className={LINE}>
          <span className="flex w-36 min-w-0 shrink-0 flex-col @max-[560px]/page:w-auto @max-[560px]/page:flex-1">
            {taskId ? (
              <Link {...at.task({ id: taskId })} {...CUT} aria-describedby={id} className={cn("max-w-full truncate", ROW_CONTROL)}>
                {lane.name}
              </Link>
            ) : (
              <span {...CUT} className="max-w-full truncate">
                {lane.name}
              </span>
            )}
            {!lane.folder ? <span className="text-xs text-destructive">Its folder is gone</span> : facts ? <span className="text-xs wrap-anywhere text-muted-foreground">{facts}</span> : null}
          </span>
          <span className="order-2 flex shrink-0 items-center gap-1.5">
            <AskButton place="line" onAsk={onAsk} className="z-10 @max-[560px]/page:-my-0.5" />
            {/* With a ground of its own: a second click, while the first is on its way, isn't one on the row under it. */}
            {onCheck ? (
              <span className="relative z-10 flex @max-[560px]/page:-my-0.5">
                <LooksGood size="sm" loading={isChecking} aria-describedby={id} onClick={onCheck} />
              </span>
            ) : null}
          </span>
        </span>
        <span className={LINE}>
          <span className="order-1 min-w-0 flex-1">
            {words ? <How id={id} words={words} taskId={taskId} /> : isRead ? <span className="text-muted-foreground">Nothing yet</span> : <Skeleton className="my-[3px] h-3.5 w-28" />}
          </span>
          <Recent results={recent.map((result) => (result === last && words ? words : resultWords(result, routine, me.user.id, new Date())))} />
        </span>
      </span>
    </Row>
  );
}

const BARS: Record<ResultMark, string> = {
  done: "h-3.5 bg-success/60",
  check: "h-3.5 bg-muted-foreground/60",
  late: "h-3.5 bg-destructive",
  failed: "h-3.5 bg-destructive",
  working: "h-1.5 bg-muted-foreground/60",
  still: "h-1.5 bg-muted-foreground/60",
  stopped: "h-1.5 bg-muted-foreground/60",
  skipped: "h-1.5 bg-muted-foreground/60",
};

/** How the last few went, the newest at the right. One alone says no more than the words beside it. */
function Recent({ results }: { results: readonly ResultWords[] }) {
  const shown = [...results].reverse();
  const label = `The last ${shown.length}: ${shown.map(({ text }) => text.toLowerCase()).join("; ")}`;
  return (
    <span className="order-3 flex h-3.5 w-[53px] shrink-0 items-end justify-end @max-[560px]/page:my-[3px] @max-[560px]/page:w-auto">
      {shown.length > 1 ? (
        <span role="img" aria-label={label} title={label} className="relative z-10 flex h-3.5 items-end gap-[3px]">
          {shown.map(({ mark }, index) => (
            <span key={index} className={cn("w-1 rounded-[1px]", BARS[mark])} />
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** So many say each how they went. Of more, only those that need a look: the line over them counts the rest. */
const MOST_STATES = 4;

/** How one start went in each lane, or who checked what it made. */
export function LaneStates({ results, routine }: { results: readonly RoutineResult[]; routine: Routine }) {
  const { me } = useActiveWorkspace();
  const now = useNow(60_000);
  const all = results.map((result) => ({ result, words: resultWords(result, routine, me.user.id, now) }));
  const shown = all.length > MOST_STATES ? all.filter(({ words: { mark, tone } }) => tone !== "quiet" || mark === "stopped" || mark === "check") : all;
  if (!shown.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
      {shown.map(({ result, words }) => (
        <span key={result.id} className="flex max-w-full min-w-0 items-start gap-1.5">
          <span className="flex h-4.5 shrink-0 items-center">
            <Sign {...words} />
          </span>
          {result.lane ? <LaneState taskId={result.taskId} name={result.lane.name} words={words} /> : <span className="min-w-0 wrap-anywhere">{said(words)}</span>}
        </span>
      ))}
    </span>
  );
}

function LaneState({ taskId, name, words }: { taskId: string | null; name: string; words: ResultWords }) {
  const how = <span className="sr-only">: {said(words)}</span>;
  if (!taskId) {
    return (
      <span title={said(words)} className="min-w-0 wrap-anywhere">
        {name}
        {how}
      </span>
    );
  }
  return (
    <Link {...at.task({ id: taskId })} title={`${taskId}, ${lowerFirst(said(words))}`} className="relative z-10 min-w-0 rounded-sm wrap-anywhere outline-none hover:underline focus-visible:underline">
      {name}
      {how}
    </Link>
  );
}

/** It goes with what it answered. The keyboard then goes on to the next one that waits, or to what was checked. */
function LooksGood(props: ComponentProps<typeof Button>) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    const [list, row] = [button?.closest("section"), button?.closest("li")];
    return () => {
      if (!button || document.activeElement !== button) return;
      const after = [...(list?.querySelectorAll<HTMLElement>("[data-looks-good]") ?? [])].filter((other) => other !== button && button.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
      // Once this change is through. Whoever has taken the keyboard by then keeps it.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const next = after[0] ?? list?.querySelector<HTMLElement>("[data-looks-good]") ?? (row ?? list)?.querySelector<HTMLElement>("a, button");
        next?.focus({ preventScroll: next !== after[0] });
      });
    };
  }, []);
  return (
    <Button ref={ref} variant="outline" data-looks-good="" {...props}>
      Looks good
    </Button>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Under what a run made: who checks it, and Looks good for the one it waits for. */
export function Check({ routine, result }: { routine: Routine; result: RoutineResult }) {
  const { me } = useActiveWorkspace();
  const now = useNow(60_000);
  const { check, checking } = useCheckResult(routine);
  const words = resultWords(result, routine, me.user.id, now);
  if (result.state !== "review" && result.state !== "done") return null;
  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-sm">
      {/* Until when it waits stands beside the title. */}
      <How words={words} isWhole={words.mark !== "check"} className="flex-[1_1_12rem]" />
      {isMineToCheck(result, me.user.id) ? <LooksGood loading={checking.has(result.id)} onClick={() => check(result)} /> : null}
    </div>
  );
}
