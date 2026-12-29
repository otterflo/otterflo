import { Link } from "@tanstack/react-router";
import { useId, type ComponentProps, type ReactNode } from "react";
import { AskButton } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { HugeiconsIcon, PauseIcon } from "@otterflo/ui/lib/icons";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { startIcon } from "./bits";
import { pausedText } from "./display";
import { LaneStates } from "./lanes-section";
import { dateWords, endOf, isGoing, recentStarts, runLabel, startedBy, startNumbers, startWords, tabOf, waitsForChat } from "./past";
import type { StartsTab } from "./paths";
import { usePart } from "./pointing";
import { resultWords } from "./results";
import { Row, ROW_CONTROL, Words } from "./row";
import type { Firing, Routine } from "./types";
import type { Firings } from "./use-firings";

const TABS: ReadonlyArray<{ value: StartsTab; label: string; none: string }> = [
  { value: "all", label: "All", none: "Nothing has started it yet." },
  { value: "started", label: "Started", none: "Nothing here ran." },
  { value: "skipped", label: "Skipped", none: "Nothing was skipped." },
  { value: "failed", label: "Failed", none: "Nothing failed." },
];

/**
 * How a routine's runs went: the newest few, and all of its starts in the same place when somebody asks,
 * with what started each, how long it took and what it cost.
 */
export function PastRuns({
  routine,
  firings,
  tab,
  onTab,
  shownId,
  onPick,
}: {
  routine: Routine;
  firings: Firings;
  /** Every start, or those of a kind. Null: the newest few. */
  tab: StartsTab | null;
  onTab: (tab: StartsTab | null) => void;
  /** The one whose result the page shows in the place of the newest. */
  shownId: string | null;
  /** Shows what a run wrote. Null: the newest again. */
  onPick: (firing: Firing | null) => void;
}) {
  const id = useId();
  const now = useNow();
  const { all, hasOlder } = firings;
  if (firings.failed) {
    return (
      <Section id={id}>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Couldn't load its runs
          <Button variant="outline" size="sm" onClick={firings.retry}>
            Try again
          </Button>
        </div>
      </Section>
    );
  }
  if (!all?.some((firing) => tab || (!isGoing(firing) && !waitsForChat(firing, now)))) return null;

  const recent = recentStarts(all, now);
  const chosen = tab ? all.filter((firing) => tab === "all" || tabOf(firing) === tab) : recent;
  const list = (
    <Starts routine={routine} firings={chosen} all={all} now={now} isFull={tab !== null} withPause={tab === "all"} shownId={shownId} onPick={onPick} />
  );
  return (
    <Section
      id={id}
      action={
        <button type="button" aria-expanded={tab !== null} onClick={() => onTab(tab ? null : "all")} className="outline-none hover:underline focus-visible:underline">
          {tab ? "Show fewer" : all.length > recent.length && !hasOlder ? `See all ${all.length}` : "See all"}
        </button>
      }
    >
      {tab ? (
        <Tabs tab={tab} firings={all} isWhole={!hasOlder} onTab={onTab} />
      ) : recent.length ? null : (
        <p className="text-sm text-muted-foreground">Only starts it skipped while it was paused.</p>
      )}
      {chosen.some(({ plugin }) => plugin?.events.some(({ hidden }) => hidden)) ? <p className="pb-1.5 text-sm text-muted-foreground">Senders and subjects are shown to {firstName(routine.owner.name)} only.</p> : null}
      {tab && !chosen.length ? <p className="border-t border-line-subtle py-2 text-sm text-muted-foreground">{TABS.find(({ value }) => value === tab)!.none}</p> : list}
      {tab && hasOlder ? (
        <Button variant="outline" loading={firings.loadingOlder} onClick={firings.loadOlder} className="mt-2 self-start">
          Load older
        </Button>
      ) : null}
    </Section>
  );
}

const Section = ({ id, action, children }: { id: string; action?: ReactNode; children: ReactNode }) => (
  <section aria-labelledby={id} className="flex flex-col">
    <SectionTitle id={id} action={action}>
      Past runs
    </SectionTitle>
    {children}
  </section>
);

function Tabs({ tab, firings, isWhole, onTab }: { tab: StartsTab; firings: readonly Firing[]; /** Nothing older is missing, so they can be counted. */ isWhole: boolean; onTab: (tab: StartsTab) => void }) {
  const count = (value: StartsTab) => (value === "all" ? firings.length : firings.filter((firing) => tabOf(firing) === value).length);
  return (
    <Segmented
      label="Which starts to show"
      value={tab}
      onChange={onTab}
      items={TABS.map(({ value, label }) => ({ value, label: isWhole && count(value) ? `${label} ${count(value)}` : label }))}
      className="mt-1 mb-2.5 max-w-full"
    />
  );
}

function Starts({
  routine,
  firings,
  all,
  now,
  isFull,
  withPause,
  shownId,
  onPick,
}: {
  routine: Routine;
  firings: readonly Firing[];
  all: readonly Firing[];
  now: Date;
  isFull: boolean;
  /** Says among them when it was paused. */
  withPause: boolean;
  shownId: string | null;
  onPick: (firing: Firing | null) => void;
}) {
  const pausedAt = withPause && routine.state === "paused" ? routine.pausedAt : null;
  const rows: Array<{ at: string; draw: (isNewDay: boolean) => ReactNode }> = firings.map((firing) => ({
    at: endOf(firing),
    draw: (isNewDay) => <Start key={firing.id} routine={routine} firing={firing} all={all} now={now} isNewDay={isNewDay} isFull={isFull} isShown={firing.id === shownId} onPick={onPick} />,
  }));
  if (pausedAt) {
    const after = firings.findIndex(({ receivedAt }) => Date.parse(receivedAt) <= Date.parse(pausedAt));
    rows.splice(after === -1 ? rows.length : after, 0, { at: pausedAt, draw: (isNewDay) => <Pause key="paused" routine={routine} at={pausedAt} isNewDay={isNewDay} now={now} /> });
  }
  const days = rows.map(({ at }) => dateWords(at, now));
  return <ul className="flex flex-col">{rows.map(({ draw }, index) => draw(days[index] !== days[index - 1]))}</ul>;
}

function Start({
  routine,
  firing,
  all,
  now,
  isNewDay,
  isFull,
  isShown,
  onPick,
}: {
  routine: Routine;
  firing: Firing;
  all: readonly Firing[];
  now: Date;
  isNewDay: boolean;
  isFull: boolean;
  isShown: boolean;
  onPick: (firing: Firing | null) => void;
}) {
  const { me } = useActiveWorkspace();
  const { run, results } = firing;
  const words = startWords(firing, routine.owner, me.user.id, now);
  const { text, tone } = words;
  const label = runLabel(firing, all, now);
  const { pointed, onAsk } = usePart({ kind: "run", id: run?.id ?? firing.id, label, text });
  const going = isGoing(firing);
  // The dots lie still while nothing of it is an agent's turn, and not for what waits for the reader (docs/design.md, "The halftone sea").
  const isStill = run ? run.status === "queued" || (run.status === "waiting_approval" && tone !== "waiting") : Boolean(results?.length) && !results!.some((result) => resultWords(result, routine, me.user.id, now).mark === "working");

  const cut = isFull ? "line-clamp-3 wrap-anywhere" : "block max-w-full truncate @max-[480px]/page:line-clamp-2 @max-[480px]/page:whitespace-normal";
  const canOpen = run && !run.taskId && run.canRead !== false && !going && routine.action.kind === "chat";
  return (
    <Past
      at={endOf(firing)}
      now={now}
      isNewDay={isNewDay}
      mark={going ? <HalftoneSea state={isStill ? "done" : "working"} size="dots" /> : <Mark routine={routine} firing={firing} />}
      isShown={isShown}
      opens={Boolean(canOpen || run?.taskId)}
      pointed={pointed}
      onAsk={onAsk}
    >
      <span className="min-w-0 text-muted-foreground">
        {run?.taskId ? (
          <Link {...at.task({ id: run.taskId })} {...CUT} className={cn("min-w-0", ROW_CONTROL, cut)}>
            <Words words={words} />
          </Link>
        ) : canOpen ? (
          <button type="button" aria-label={`${label}: ${text}`} aria-pressed={isShown} onClick={() => onPick(isShown ? null : firing)} className={cn("block max-w-full min-w-0", ROW_CONTROL)}>
            {/* Safari's engine doesn't cut a button's own text after its second line, only that of something in it. */}
            <span {...CUT} className={cut}>
              <Words words={words} />
            </span>
          </button>
        ) : (
          <span {...CUT} className={cut}>
            <Words words={words} />
          </span>
        )}
      </span>
      {isFull ? (
        <span className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {results?.length ? <LaneStates results={results} routine={routine} /> : null}
          <span className="wrap-anywhere">{[startedBy(firing, routine, me.user.id), ...startNumbers(firing)].join(" · ")}</span>
        </span>
      ) : null}
    </Past>
  );
}

function Pause({ routine, ...when }: { routine: Routine; at: string; now: Date; isNewDay: boolean }) {
  const { me } = useActiveWorkspace();
  return (
    <Past {...when} mark={<HugeiconsIcon icon={PauseIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />}>
      <span className="wrap-anywhere text-muted-foreground">{pausedText(routine, { userId: me.user.id }).title}</span>
    </Past>
  );
}

/** Where it sent something, else what started it. */
function Mark({ routine, firing }: { routine: Routine; firing: Firing }) {
  const provider = firing.wrote?.sent.at(-1)?.provider ?? firing.plugin?.events[0]?.account.provider;
  if (provider) return <ProviderTile provider={provider} size={14} />;
  return <HugeiconsIcon icon={startIcon(firing, routine)} strokeWidth={1.75} aria-hidden className="size-3.5" />;
}

/** 38 high: when it ended, the sign of it, what came of it. In a narrow page that has two lines, and "Ask about this" shows in the place of the time. */
function Past({
  at,
  now,
  isNewDay,
  mark,
  onAsk,
  children,
  ...row
}: Pick<ComponentProps<typeof Row>, "isShown" | "opens" | "pointed"> & {
  at: string;
  now: Date;
  /** A day is said once, in the first of its rows. Screen readers hear it in each. */
  isNewDay: boolean;
  mark: ReactNode;
  onAsk?: () => void;
  children: ReactNode;
}) {
  return (
    <Row {...row} className="flex min-h-[38px] items-start gap-2.5 py-[8.5px]">
      <span className="w-28 shrink-0 @max-[480px]/page:w-[3.25rem]">
        {isNewDay ? (
          <span aria-hidden>
            <span className="@max-[480px]/page:hidden">{dateWords(at, now)}</span>
            <span className="hidden @max-[480px]/page:inline">{dateWords(at, now, "short")}</span>
          </span>
        ) : null}
        <span className="sr-only">{dateWords(at, now)}</span>
      </span>
      <span className="flex h-5 w-3.5 shrink-0 items-center justify-center text-muted-foreground">{mark}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">{children}</span>
      {onAsk ? <AskButton place="line" onAsk={onAsk} className="z-10 -my-0.5 @max-[480px]/page:absolute @max-[480px]/page:top-[8.5px] @max-[480px]/page:right-0" /> : null}
      <span className="shrink-0 text-muted-foreground tabular-nums @max-[480px]/page:opacity-[calc(1-var(--ask,0))]">{clockTime(at)}</span>
    </Row>
  );
}
