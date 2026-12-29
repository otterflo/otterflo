import { firstName } from "@/features/chats/format";
import { clock } from "./cron";
import { called } from "./display";
import type { DraftProblem, RoutineDraft } from "./form";
import type { CopyGroup, KeeperInput, LaneInput, Routine, RoutineDeadline, RoutineKeeper, RoutineLane, UpdateRoutineInput, Weekday } from "./types";

/*
 * Lanes, and who checks what a routine makes (contracts/routines.md, "Lanes", "Keeper" and "Combining
 * copies"), as plain state: the form's lanes and checker, what they send, why they can't be saved yet, and
 * how they read. How their results do is in ./results.ts. Tested on its own (__tests__/lanes.test.ts).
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
  /** Null: nobody checks it, what it makes just lands. */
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
    if (draft.action !== "task") problems.push({ field: "keeper", message: "Only the tasks a routine makes can be checked. Pick a task under Each run." });
    if (keeper.backupId && keeper.backupId === keeper.userId) problems.push({ field: "keeper", message: "Somebody else steps in, not the same person." });
    if (keeper.time && !TIME.test(keeper.time)) problems.push({ field: "keeper", message: "Enter a time, such as 11:30 AM." });
  }
  return problems;
}

/** A lane as a create or a change sends it. */
export function laneInput(lane: LaneDraft): LaneInput {
  const inputs = lane.inputs.filter((input) => input.name.trim() && input.value.trim()).map((input) => ({ name: input.name.trim(), value: input.value.trim() }));
  return {
    ...(lane.id ? { id: lane.id } : {}),
    name: lane.name.trim(),
    folder: { teamId: lane.teamId! },
    keeperId: lane.keeperId,
    inputs,
  };
}

export const lanesInput = (lanes: readonly LaneDraft[]): LaneInput[] => lanes.map(laneInput);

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

// In words -------------------------------------------------------------------------------------

/** "by 11:30 AM", "by Monday 5:00 PM". */
export function deadlineText({ day, time }: Pick<RoutineDeadline, "day" | "time">): string {
  const [hour, minute] = time.split(":").map(Number);
  return `by ${day ? `${WEEKDAY_NAMES[day]} ` : ""}${clock(hour ?? 0, minute ?? 0)}`;
}

/** "Alex checks it by 11:30 AM, else Sam"; null when nobody does. */
export function checkerLine(keeper: RoutineKeeper | null, readerId: string): string | null {
  if (!keeper) return null;
  const who = called(keeper, readerId);
  const by = keeper.deadline ? ` ${deadlineText(keeper.deadline)}` : "";
  const backup = keeper.backup ? `, else ${called(keeper.backup, readerId)}` : "";
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} ${who === "you" ? "check" : "checks"} it${by}${backup}`;
}

/** What naming somebody does, under the choice of who checks it. Only a result somebody was named for waits in an Inbox. */
export function checkerHint({ userId, backupId, time }: Pick<KeeperDraft, "userId" | "backupId" | "time">, { lanes, readerId, backupName }: { lanes: readonly Pick<LaneDraft, "keeperId">[]; readerId: string; backupName: string }): string {
  const what = lanes.length ? "each lane’s task" : "each task";
  if (!userId) {
    return lanes.some(({ keeperId }) => keeperId)
      ? "Only a lane that has somebody of its own waits in their Inbox. The others wait for nobody."
      : `Then nothing waits for anybody. Name somebody, and ${what} waits in their Inbox until they say it looks good.`;
  }
  const [their, they, say] = userId === readerId ? ["your", "you", "you say"] : ["their", "they", "they say"];
  const first = `When the work is done, ${what} waits in ${their} Inbox until ${say} it looks good.`;
  if (backupId) return `${first} ${backupId === readerId ? "You get" : `${firstName(backupName)} gets`} it if ${they} can’t open its folder${time ? ", or haven’t checked it by then" : ""}.`;
  return time ? `${first} After that time it is late.` : first;
}

// Combining copies -----------------------------------------------------------------------------

/** "3 routines differ only by their folder". */
export function copyGroupLine(group: Pick<CopyGroup, "routineIds">): string {
  return `${group.routineIds.length} routines differ only by their folder`;
}

/**
 * Where a combined routine lives by default: the first team folder of the person's that isn't one of
 * the lanes, else the first one they have.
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
