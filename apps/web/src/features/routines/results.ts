import { untilTime } from "@/features/chats/format";
import { called, isRunActive, skippedWords, waitingFor } from "./display";
import type { Firing, Routine, RoutineLane, RoutineResult } from "./types";

/*
 * What a routine made for each of its lanes, and for whoever checks what it makes (contracts/routines.md,
 * "Results" and "Keeper"): how each of them went, and which wait for somebody. Plain functions over the
 * API's shapes, tested on their own (__tests__/results.test.ts).
 */

/** How words about a run are drawn: `failed` in red, `waiting` in amber, which is for the person reading and nobody else. */
export type Tone = "quiet" | "failed" | "waiting";

type Checked = Pick<Routine, "lanes" | "keeper" | "owner">;

/**
 * Whether somebody was named to check a result: for the routine, for its lane, or by the time it was made.
 * The server gives every other lane's result to whoever the routine works for, who has nothing to do with it.
 */
function isNamed({ lanes, keeper, owner }: Checked, { lane, dueAt, createdAt, keeper: given }: RoutineResult, takenOverAt: string | null): boolean {
  if (!lane || keeper || dueAt || lanes.find(({ id }) => id === lane.id)?.keeper) return true;
  // What it made before somebody took it over was given to the one it worked for then.
  if (takenOverAt && Date.parse(createdAt) < Date.parse(takenOverAt)) return false;
  return given !== null && given.userId !== owner.userId;
}

/** The starts as a page tells of them: what nobody was named to check is done as soon as its run is. */
export function readResults<T extends Pick<Firing, "results">>(firings: readonly T[], routine: Checked, takenOverAt: string | null = null): T[] {
  const read = (result: RoutineResult): RoutineResult => {
    // Its run waits for its subagents, which some servers take for a failure.
    if (result.state === "failed" && isRunActive(result.run?.status)) return { ...result, state: "running" };
    const isOver = result.state === "review" || result.state === "done";
    return isOver && !isNamed(routine, result, takenOverAt) ? { ...result, state: "done", late: false, holder: null } : result;
  };
  return firings.map((firing) => (firing.results?.length ? { ...firing, results: firing.results.map(read) } : firing));
}

/** Whether it waits for the person reading to say that it looks good. */
export const isMineToCheck = ({ state, run, holder }: Pick<RoutineResult, "state" | "run" | "holder">, readerId: string): boolean => state === "review" && run !== null && holder?.userId === readerId;

/** `working`: an agent is at it, or it asks the person reading. `still`: it goes on when its turn comes, or when somebody else answers. */
export type ResultMark = "working" | "still" | "check" | "late" | "done" | "failed" | "stopped" | "skipped";

export interface ResultWords {
  mark: ResultMark;
  tone: Tone;
  /** "Checked by Sam", "Waiting for you", "Late, waiting for Sam". */
  text: string;
  /** Quiet, after it: "by 11:30 AM, then Sam". */
  more: string | null;
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function resultWords(result: RoutineResult, { owner, keeper }: Pick<Routine, "owner" | "keeper">, readerId: string, now: Date): ResultWords {
  const { state, run, holder, late, dueAt, error } = result;
  const words = (mark: ResultMark, text: string, tone: Tone = "quiet", more: string | null = null): ResultWords => ({ mark, tone, text, more });
  /** What still goes on: past its time it is late, whoever it waits for. */
  const going = (mark: ResultMark, text: string, tone: Tone = "quiet") => (late ? words(mark, `Late, ${lower(text)}`, "failed") : words(mark, text, tone));

  switch (state) {
    case "queued":
      return going("still", "Waits for its turn");
    case "running": {
      if (run?.status === "queued") return going("still", "Waits for its turn");
      if (run?.status === "waiting_helpers") return going("working", "Waiting for its subagents");
      if (run?.status !== "waiting_approval") return going("working", "Working");
      const { isYours, label } = waitingFor(owner, readerId);
      return going(isYours ? "working" : "still", label, isYours ? "waiting" : "quiet");
    }
    case "review": {
      const { isYours, label } = holder ? waitingFor(holder, readerId) : { isYours: false, label: "Waiting to be checked" };
      const until = dueAt ? untilTime(dueAt, now) : null;
      if (late) {
        // It went on to somebody else when the time was up.
        const was = result.handedOver?.why === "late" ? result.keeper : null;
        return words("late", `Late, ${lower(label)}`, "failed", until && (was ? `${called(was, readerId)} had until ${until}` : `due ${until}`));
      }
      const next = keeper?.backup && keeper.backup.userId !== holder?.userId ? keeper.backup : null;
      return words("check", label, isYours ? "waiting" : "quiet", until && `by ${until}${next ? `, then ${called(next, readerId)}` : ""}`);
    }
    case "done":
      return words("done", holder ? `Checked by ${called(holder, readerId)}${late ? ", late" : ""}` : "Done");
    case "failed":
      if (run?.status === "stopped") return words("stopped", "Stopped");
      return words("failed", run ? "Failed" : error ? `Couldn't start: ${error}` : "Couldn't start", "failed");
    case "skipped":
      return words("skipped", skippedWords(result));
  }
}

/** What each of them counts as, the ones to look at first. */
const COUNTED: ReadonlyArray<{ says: (words: ResultWords) => string; counts: (words: ResultWords) => boolean }> = [
  { says: () => "failed", counts: ({ mark }) => mark === "failed" },
  { says: () => "late", counts: ({ tone }) => tone === "failed" },
  { says: ({ text }) => lower(text), counts: ({ tone }) => tone === "waiting" },
  { says: ({ text }) => lower(text), counts: ({ mark }) => mark === "check" },
  { says: () => "still going", counts: ({ mark }) => mark === "working" || mark === "still" },
  { says: () => "stopped", counts: ({ mark }) => mark === "stopped" },
  { says: () => "skipped", counts: ({ mark }) => mark === "skipped" },
  { says: () => "done", counts: () => true },
];

/** How a start went in all of its lanes: "1 failed", "2 waiting for you", "9 done". */
export function lanesWords(results: readonly RoutineResult[], routine: Pick<Routine, "owner" | "keeper">, readerId: string, now: Date): Array<Pick<ResultWords, "text" | "tone">> {
  const all = results.map((result) => resultWords(result, routine, readerId, now));
  if (all.length === 1) return [{ text: all[0]!.text, tone: all[0]!.tone }];
  const tally = new Map<string, { rank: number; count: number; tone: Tone }>();
  for (const words of all) {
    const rank = COUNTED.findIndex(({ counts }) => counts(words));
    const says = COUNTED[rank]!.says(words);
    tally.set(says, { rank, tone: words.tone, count: (tally.get(says)?.count ?? 0) + 1 });
  }
  return [...tally].sort(([, a], [, b]) => a.rank - b.rank).map(([says, { count, tone }]) => ({ text: `${count} ${says}`, tone }));
}

/** A lane on the routine's page: its last result and its last few, newest first. */
export interface LaneRow {
  lane: RoutineLane;
  last: RoutineResult | null;
  recent: RoutineResult[];
}

/** The lanes as rows, from the starts (newest first) the page has. A lane's results follow its id. */
export function laneRows(lanes: readonly RoutineLane[], firings: readonly Pick<Firing, "results">[], recent = 8): LaneRow[] {
  return lanes.map((lane) => {
    const results = firings.flatMap((firing) => (firing.results ?? []).filter((result) => result.lane?.id === lane.id));
    return { lane, last: results[0] ?? null, recent: results.slice(0, recent) };
  });
}
