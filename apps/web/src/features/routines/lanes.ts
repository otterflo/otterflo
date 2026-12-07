import type { DraftProblem, RoutineDraft } from "./form";
import type { CopyGroup, Firing, KeeperInput, LaneInput, Routine, RoutineDeadline, RoutineKeeper, RoutineLane, RoutineResult, UpdateRoutineInput, Weekday } from "./types";

/*
 * Lanes and keepers (contracts/routines.md, "Lanes", "Keeper", "Results" and "Combining copies")
 * as plain state: the form's lanes and keeper, what they send, why they can't be saved yet, and
 * how a lane's results read on the routine's page. Tested on its own (__tests__/lanes.test.ts).
 */

export const LANE_LIMITS = {
  lanes: 50,
  name: 60,
  inputs: 10,
  inputName: 40,
  inputValue: 2_000,
  maxLanesAtOnce: 10,
  defaultLanesAtOnce: 3,
} as const;

/** The task a routine with lanes makes in each lane's folder, unless the person wrote another title. */
export const LANE_TASK_TITLE = "{{routine}}: {{lane}}, {{date}}";

export const WEEKDAYS: readonly Weekday[] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const WEEKDAY_NAMES: Record<Weekday, string> = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

// Form drafts ----------------------------------------------------------------------------------

export interface LaneInputDraft {
  key: string;
  name: string;
  value: string;
}

export interface LaneDraft {
  key: string;
  /** The saved lane's id, kept when it is sent back; null for a new lane. */
  id: string | null;
  name: string;
  teamId: string | null;
  /** Its own keeper; null: the routine's. */
  keeperId: string | null;
  inputs: LaneInputDraft[];
}

export interface KeeperDraft {
  /** Null: nobody keeps it, results go to the owner. */
  userId: string | null;
  backupId: string | null;
  /** `HH:MM`, or empty for no deadline. */
  time: string;
  day: Weekday | null;
  timeZone: string;
}

let keys = 0;
const nextKey = (prefix: string) => `${prefix}-${++keys}`;

/** A new lane in the form, for a team folder when one is given (its name becomes the lane's). */
export function newLane(team?: { id: string; name: string }): LaneDraft {
  return { key: nextKey("lane"), id: null, name: team?.name ?? "", teamId: team?.id ?? null, keeperId: null, inputs: [] };
}

export function newLaneInput(): LaneInputDraft {
  return { key: nextKey("input"), name: "", value: "" };
}

/** A saved lane in the form. */
export function laneDraft(lane: RoutineLane): LaneDraft {
  return {
    key: nextKey("lane"),
    id: lane.id,
    name: lane.name,
    teamId: lane.folder?.teamId ?? null,
    keeperId: lane.keeper?.userId ?? null,
    inputs: lane.inputs.map((input) => ({ key: nextKey("input"), name: input.name, value: input.value })),
  };
}

export function emptyKeeper(timeZone: string): KeeperDraft {
  return { userId: null, backupId: null, time: "", day: null, timeZone };
}

/** A saved keeper in the form; a routine without one keeps the deadline's time zone ready. */
export function keeperDraft(keeper: RoutineKeeper | null, timeZone: string): KeeperDraft {
  if (!keeper) return emptyKeeper(timeZone);
  return {
    userId: keeper.userId,
    backupId: keeper.backup?.userId ?? null,
    time: keeper.deadline?.time ?? "",
    day: keeper.deadline?.day ?? null,
    timeZone: keeper.deadline?.timeZone ?? timeZone,
  };
}

const ONE_LINE = /^[^\r\n]*$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const same = (a: string, b: string) => a.trim().toLocaleLowerCase("en-US") === b.trim().toLocaleLowerCase("en-US");

/** Why the lanes and keeper can't be saved yet. */
export function laneProblems(draft: Pick<RoutineDraft, "lanes" | "keeper" | "action" | "triggers" | "maxRunsPerDay">): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const lanes = draft.lanes;
  if (lanes.length) {
    if (lanes.length > LANE_LIMITS.lanes) problems.push({ field: "lanes", message: `A routine has at most ${LANE_LIMITS.lanes} lanes.` });
    lanes.forEach((lane, index) => {
      const name = lane.name.trim();
      const problem = (message: string) => problems.push({ field: "lanes", laneKey: lane.key, message });
      if (!lane.teamId) problem("Pick the lane's folder.");
      else if (lanes.findIndex((other) => other.teamId === lane.teamId) !== index) problem("Two lanes can't share a folder.");
      if (!name) problem("Give the lane a name.");
      else if (name.length > LANE_LIMITS.name || !ONE_LINE.test(name)) problem(`A lane's name is one line of at most ${LANE_LIMITS.name} characters.`);
      else if (lanes.findIndex((other) => same(other.name, name)) !== index) problem(`Two lanes are called ${name}.`);
      if (lane.inputs.length > LANE_LIMITS.inputs) problem(`A lane has at most ${LANE_LIMITS.inputs} inputs.`);
      lane.inputs.forEach((input, at) => {
        if (!input.name.trim() && !input.value.trim()) return;
        if (!input.name.trim() || !input.value.trim()) problem("Each input has a name and a value.");
        else if (input.name.trim().length > LANE_LIMITS.inputName) problem(`An input's name is at most ${LANE_LIMITS.inputName} characters.`);
        else if (input.value.length > LANE_LIMITS.inputValue) problem(`An input is at most ${LANE_LIMITS.inputValue.toLocaleString("en-US")} characters.`);
        else if (lane.inputs.findIndex((other) => same(other.name, input.name)) !== at) problem(`Two inputs are called ${input.name.trim()}.`);
      });
    });
    if (draft.action !== "task") problems.push({ field: "lanes", message: "A routine with lanes makes a task in each lane's folder. Pick a task under Each run." });
    if (draft.triggers.some((trigger) => trigger.kind !== "schedule" && trigger.kind !== "webhook")) {
      problems.push({ field: "lanes", message: "A routine with lanes starts on a schedule, a webhook or Run now." });
    }
    if (draft.maxRunsPerDay < lanes.length) problems.push({ field: "maxRunsPerDay", message: `It has ${lanes.length} lanes, so it needs at least ${lanes.length} runs a day.` });
  }
  const keeper = draft.keeper;
  if (keeper.userId) {
    if (draft.action !== "task") problems.push({ field: "keeper", message: "A keeper reviews the tasks a routine makes. Pick a task under Each run." });
    if (keeper.backupId && keeper.backupId === keeper.userId) problems.push({ field: "keeper", message: "The backup is someone other than the keeper." });
    if (keeper.time && !TIME.test(keeper.time)) problems.push({ field: "keeper", message: "A deadline is a time of day, such as 11:30." });
  }
  return problems;
}

/** The lanes as a create or a change sends them. */
export function lanesInput(lanes: readonly LaneDraft[]): LaneInput[] {
  return lanes.map((lane) => {
    const inputs = lane.inputs.filter((input) => input.name.trim() && input.value.trim()).map((input) => ({ name: input.name.trim(), value: input.value.trim() }));
    return {
      ...(lane.id ? { id: lane.id } : {}),
      name: lane.name.trim(),
      folder: { teamId: lane.teamId! },
      keeperId: lane.keeperId,
      inputs,
    };
  });
}

/** The keeper as a create or a change sends it; null for nobody. */
export function keeperInput(keeper: KeeperDraft): KeeperInput | null {
  if (!keeper.userId) return null;
  return {
    userId: keeper.userId,
    backupUserId: keeper.backupId,
    deadline: keeper.time ? { time: keeper.time, day: keeper.day, timeZone: keeper.timeZone } : null,
  };
}

/** What a saved routine would send back, to compare with the form. */
function savedLanes(routine: Pick<Routine, "lanes">): LaneInput[] {
  return lanesInput(routine.lanes.map(laneDraft));
}

function savedKeeper(routine: Pick<Routine, "keeper">): KeeperInput | null {
  return keeperInput(keeperDraft(routine.keeper, routine.keeper?.deadline?.timeZone ?? "UTC"));
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The lane fields of a change: only what changed. */
export function laneChanges(draft: Pick<RoutineDraft, "lanes" | "keeper" | "maxLanesAtOnce">, routine: Routine): Pick<UpdateRoutineInput, "lanes" | "keeper"> & { maxLanesAtOnce?: number } {
  const changes: Pick<UpdateRoutineInput, "lanes" | "keeper"> & { maxLanesAtOnce?: number } = {};
  const lanes = lanesInput(draft.lanes);
  if (!sameJson(lanes, savedLanes(routine))) changes.lanes = lanes;
  const keeper = keeperInput(draft.keeper);
  if (!sameJson(keeper, savedKeeper(routine))) changes.keeper = keeper;
  if (draft.maxLanesAtOnce !== routine.limits.maxLanesAtOnce) changes.maxLanesAtOnce = draft.maxLanesAtOnce;
  return changes;
}

// Reading results ------------------------------------------------------------------------------

/** "by 11:30", "by Monday 17:00". */
export function deadlineText(deadline: RoutineDeadline): string {
  return `by ${deadline.day ? `${WEEKDAY_NAMES[deadline.day]} ` : ""}${deadline.time}`;
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** W141b's "Alex keeps it by 11:30, else Sam does"; null without a keeper. */
export function keeperLine(keeper: RoutineKeeper | null, viewerId: string): string | null {
  if (!keeper) return null;
  const who = keeper.userId === viewerId ? "You keep" : `${first(keeper.name)} keeps`;
  const by = keeper.deadline ? ` ${deadlineText(keeper.deadline)}` : "";
  const backup = keeper.backup ? `, else ${keeper.backup.userId === viewerId ? "you" : first(keeper.backup.name)}` : "";
  return `${who} it${by}${backup}`;
}

/** A time of day in the reader's clock: "11:30". */
function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/**
 * What a result is, as a mark: its icon and its health bar. `running` is an agent working (the
 * halftone sea); `waiting` waits for its holder's review; `late` passed its deadline unhandled
 * (amber, with the warning triangle).
 */
export type ResultMark = "queued" | "running" | "waiting" | "late" | "kept" | "rewound" | "failed" | "skipped";

export function resultMark(result: Pick<RoutineResult, "state" | "late" | "review">): ResultMark {
  switch (result.state) {
    case "queued":
      return result.late ? "late" : "queued";
    case "running":
      return "running";
    case "review":
      return result.late ? "late" : "waiting";
    case "done": {
      const review = result.review;
      return review && review.files > 0 && review.rewound === review.files ? "rewound" : "kept";
    }
    case "failed":
      return "failed";
    case "skipped":
      return "skipped";
  }
}

/** A result's words: "Running", "Waiting for Alex · by 11:30", "Late · with Sam", "Kept by Alex", "Failed". */
export function resultLabel(result: Pick<RoutineResult, "state" | "late" | "holder" | "dueAt" | "reason" | "error" | "review" | "run">, viewerId: string): string {
  const holder = result.holder ? (result.holder.userId === viewerId ? "you" : first(result.holder.name)) : null;
  switch (result.state) {
    case "queued":
      return result.late ? "Late · waiting to start" : "Waiting to start";
    case "running":
      return result.late ? "Running · late" : "Running";
    case "review":
      if (result.late) return holder ? `Late · with ${holder}` : "Late";
      return `Waiting for ${holder ?? "review"}${result.dueAt ? ` · by ${clock(result.dueAt)}` : ""}`;
    case "done": {
      const by = holder ? ` by ${holder}` : "";
      return `${resultMark(result) === "rewound" ? "Rewound" : "Kept"}${by}${result.late ? " · late" : ""}`;
    }
    case "failed":
      return result.run ? "Failed" : result.error ? `Failed to start · ${result.error}` : "Failed to start";
    case "skipped":
      return result.reason === "still_running" ? "Skipped · still running" : result.error ? `Skipped · ${result.error}` : "Skipped";
  }
}

/** A lane on the routine's page: its last result and its last few, newest first. */
export interface LaneRow {
  lane: RoutineLane;
  last: RoutineResult | null;
  recent: RoutineResult[];
}

/** The lanes as rows, from the firings (newest first) the page has. A lane's results follow its id. */
export function laneRows(lanes: readonly RoutineLane[], firings: readonly Pick<Firing, "results">[], recent = 8): LaneRow[] {
  return lanes.map((lane) => {
    const results = firings.flatMap((firing) => (firing.results ?? []).filter((result) => result.lane?.id === lane.id));
    return { lane, last: results[0] ?? null, recent: results.slice(0, recent) };
  });
}

/** A firing's lanes in a few words, when there are too many for a chip each: "3 done · 1 waiting · 1 late". */
export function laneCounts(results: readonly Pick<RoutineResult, "state" | "late">[]): string {
  const tally = new Map<string, number>();
  for (const result of results) {
    const word =
      result.state === "done" || result.state === "failed" || result.state === "skipped"
        ? result.state
        : result.late
          ? "late"
          : result.state === "review"
            ? "waiting"
            : "running";
    tally.set(word, (tally.get(word) ?? 0) + 1);
  }
  return ["done", "running", "waiting", "late", "failed", "skipped"]
    .filter((word) => tally.get(word))
    .map((word) => `${tally.get(word)} ${word}`)
    .join(" · ");
}

// Combining copies -----------------------------------------------------------------------------

/** "3 routines differ only by their folder". */
export function copyGroupLine(group: Pick<CopyGroup, "routineIds">): string {
  return `${group.routineIds.length} routines differ only by their folder`;
}

/**
 * Where a combined routine lives by default: the first team folder of the person's that isn't one of
 * the lanes (W141b's /Studio), else the first one they have.
 */
export function homeFolderFor<T extends { id: string; isGeneral?: boolean }>(group: Pick<CopyGroup, "lanes">, teams: readonly T[]): T | null {
  const lanes = new Set(group.lanes.map((lane) => lane.folder.teamId));
  return teams.find((team) => !lanes.has(team.id) && !team.isGeneral) ?? teams.find((team) => !lanes.has(team.id)) ?? teams[0] ?? null;
}

/**
 * What setting the lanes does to the rest of the form: lanes run as tasks, so the first lane turns
 * a chat routine into one that makes a task in each lane's folder (with the lanes' title, unless
 * the person wrote one), and a day has a run for each lane at least.
 */
export function lanesPatch(draft: Pick<RoutineDraft, "lanes" | "action" | "taskTitle" | "maxRunsPerDay">, lanes: LaneDraft[]): Partial<RoutineDraft> {
  const patch: Partial<RoutineDraft> = { lanes };
  if (lanes.length && !draft.lanes.length && draft.action === "chat") {
    patch.action = "task";
    if (!draft.taskTitle.trim() || draft.taskTitle === "{{routine}} {{date}}") patch.taskTitle = LANE_TASK_TITLE;
  }
  if (lanes.length > draft.maxRunsPerDay) patch.maxRunsPerDay = Math.min(288, lanes.length);
  return patch;
}
