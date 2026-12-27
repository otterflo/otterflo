// Lanes, keepers, results and copies of a routine (contracts/routines.md, "Lanes", "Keeper",
// "Results" and "Combining copies"): the rules that need no database. Framework-free.
import { randomInt } from 'node:crypto';
import { isTimeZone, nextSlot } from './cron.js';
import {
  type Action,
  type Deadline,
  type Keeper,
  type Lane,
  LIMITS,
  type ResultState,
  type ResultStatus,
  type RoutineAgent,
  type RoutineBudget,
  type Trigger,
  WEEKDAYS,
  type Weekday,
} from './routine-types.js';

/** Why lanes or a keeper can't be saved, in words for a person. */
export class LaneError extends Error {}

/** The task action a routine with lanes gets when none was given. */
export const LANE_TASK_ACTION = { kind: 'task', title: '{{routine}}: {{lane}}, {{date}}', description: '', status: 'todo' } as const;

const ONE_LINE = /^[^\r\n]*$/;
const LANE_ID = /^ln_[A-Za-z0-9]{10}$/;
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** A new lane id: `ln_` and 10 characters, each drawn evenly. */
export function newLaneId(): string {
  return `ln_${Array.from({ length: 10 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('')}`;
}

/** A lane as create and PATCH take it. */
export interface LaneInput {
  id?: string;
  name: string;
  folder: { teamId: string; projectId?: string | null };
  keeperId?: string | null;
  inputs?: Array<{ name: string; value: string }>;
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase('en-US') === b.toLocaleLowerCase('en-US');

/**
 * The lanes as sent, tidied and checked on their own: ids kept for lanes the routine has (a new
 * one for the rest), names and inputs unique, team folders only, one lane per folder. Whether the
 * folders exist and who can open them is the service's to check.
 */
export function normalizeLanes(inputs: readonly LaneInput[], existing: readonly Lane[], newId: () => string = newLaneId): Lane[] {
  if (inputs.length > LIMITS.lanes) throw new LaneError(`A routine has at most ${LIMITS.lanes} lanes.`);
  const known = new Set(existing.map((lane) => lane.id));
  const ids = new Set<string>();
  const lanes: Lane[] = [];
  for (const input of inputs) {
    const name = input.name.trim();
    if (!name || name.length > LIMITS.laneName || !ONE_LINE.test(name)) {
      throw new LaneError(`A lane's name is one line of 1 to ${LIMITS.laneName} characters.`);
    }
    if (lanes.some((lane) => sameName(lane.name, name))) throw new LaneError(`Two lanes are called ${name}. Give each its own name.`);
    if (input.folder.projectId) throw new LaneError("A lane's folder is a team folder, such as /Fernway. Projects can't be lanes yet.");
    const twin = lanes.find((lane) => lane.teamId === input.folder.teamId);
    if (twin) throw new LaneError(`${twin.name} and ${name} work in the same folder. Each lane has a folder of its own.`);
    let id = input.id;
    if (id !== undefined) {
      if (!LANE_ID.test(id) || !known.has(id)) throw new LaneError(`This routine has no lane ${id}. Leave out id to add a lane.`);
      if (ids.has(id)) throw new LaneError(`The lane ${id} is in the list twice.`);
    } else {
      id = newId();
    }
    ids.add(id);
    lanes.push({ id, name, teamId: input.folder.teamId, keeperId: input.keeperId ?? null, inputs: normalizeInputs(name, input.inputs ?? []) });
  }
  return lanes;
}

function normalizeInputs(lane: string, inputs: ReadonlyArray<{ name: string; value: string }>): Lane['inputs'] {
  if (inputs.length > LIMITS.laneInputs) throw new LaneError(`A lane has at most ${LIMITS.laneInputs} inputs; ${lane} has ${inputs.length}.`);
  const out: Lane['inputs'] = [];
  for (const input of inputs) {
    const name = input.name.trim();
    if (!name || name.length > LIMITS.laneInputName || !ONE_LINE.test(name)) {
      throw new LaneError(`An input's name is one line of 1 to ${LIMITS.laneInputName} characters.`);
    }
    if (out.some((other) => sameName(other.name, name))) throw new LaneError(`${lane} has two inputs called ${name}.`);
    const value = input.value.trim();
    if (!value || value.length > LIMITS.laneInputValue) throw new LaneError(`${lane}'s ${name} is 1 to ${LIMITS.laneInputValue} characters.`);
    out.push({ name, value });
  }
  return out;
}

/**
 * What a routine with lanes may be: it makes a task in each lane's folder (a chat holds one run at
 * a time), starts on schedules and webhooks (and Run now), and has a run a day for each lane.
 */
export function checkLanedRoutine(lanes: readonly Lane[], action: Action, triggers: readonly Trigger[], maxRunsPerDay: number): void {
  if (!lanes.length) return;
  if (action.kind !== 'task') {
    throw new LaneError("A routine with lanes makes a task in each lane's folder, so its action is a task. Remove the lanes to post in a chat.");
  }
  if (triggers.some((trigger) => trigger.kind !== 'schedule' && trigger.kind !== 'webhook')) {
    throw new LaneError('A routine with lanes starts on a schedule, a webhook or Run now.');
  }
  if (maxRunsPerDay < lanes.length) {
    throw new LaneError(`This routine has ${lanes.length} lanes, so it needs at least ${lanes.length} runs a day.`);
  }
}

// --- the keeper ------------------------------------------------------------------------------------

/** A keeper as create and PATCH take it. */
export interface KeeperInput {
  userId: string;
  backupUserId?: string | null;
  deadline?: { time: string; day?: Weekday | null; timeZone?: string | null } | null;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The keeper as sent, tidied: the deadline's time zone defaults to `defaultZone`. */
export function normalizeKeeper(input: KeeperInput, defaultZone: string): Keeper {
  const backupUserId = input.backupUserId ?? null;
  if (backupUserId && backupUserId === input.userId) throw new LaneError('The backup is someone other than the keeper.');
  let deadline: Deadline | null = null;
  if (input.deadline) {
    const time = input.deadline.time.trim();
    if (!TIME.test(time)) throw new LaneError('A deadline is a time of day, HH:MM in 24 hours, such as 11:30.');
    const day = input.deadline.day ?? null;
    if (day !== null && !WEEKDAYS.includes(day)) throw new LaneError(`A deadline's day is one of ${WEEKDAYS.join(', ')}, or none for any day.`);
    const timeZone = input.deadline.timeZone?.trim() || defaultZone;
    if (!isTimeZone(timeZone)) throw new LaneError(`${timeZone} is not a time zone. Use an IANA name such as Europe/London, or UTC.`);
    deadline = { time, day, timeZone };
  }
  return { userId: input.userId, backupUserId, deadline };
}

/** The time zone a keeper's deadline takes by default: the routine's first schedule's, else UTC. */
export function defaultDeadlineZone(triggers: readonly Trigger[]): string {
  const schedule = triggers.find((trigger) => trigger.kind === 'schedule');
  return schedule?.kind === 'schedule' ? schedule.timeZone : 'UTC';
}

/** The deadline as a cron expression: every day (or its day) at its time. */
export function deadlineCron(deadline: Deadline): string {
  const [hours, minutes] = deadline.time.split(':').map(Number);
  return `${minutes} ${hours} * * ${deadline.day ? WEEKDAYS.indexOf(deadline.day) : '*'}`;
}

/** A result's deadline: the first moment after its firing that the deadline names; null without one. */
export function dueAt(deadline: Deadline | null, firedAt: Date): Date | null {
  return deadline ? nextSlot(deadlineCron(deadline), deadline.timeZone, firedAt) : null;
}

const DAY_NAMES: Record<Weekday, string> = {
  sunday: 'Sunday',
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
};

/** "by 11:30", "by Monday 17:00". */
export function deadlineText(deadline: Deadline): string {
  return `by ${deadline.day ? `${DAY_NAMES[deadline.day]} ` : ''}${deadline.time}`;
}

/**
 * Who holds a result when it is made: its keeper, else the backup when the keeper can't take it
 * (away), else the owner. `canTake` says whether a person is a member who can open its folder.
 */
export function firstHolder(input: { keeperId: string | null; backupId: string | null; ownerId: string; canTake: (userId: string) => boolean }): {
  holderId: string;
  handed: 'away' | null;
} {
  const { keeperId, backupId, ownerId, canTake } = input;
  if (!keeperId || keeperId === ownerId) return { holderId: ownerId, handed: null };
  if (canTake(keeperId)) return { holderId: keeperId, handed: null };
  if (backupId && canTake(backupId)) return { holderId: backupId, handed: 'away' };
  return { holderId: ownerId, handed: 'away' };
}

// --- a firing with lanes ---------------------------------------------------------------------------

/** What becomes of each lane when a firing fans out: it waits for a slot, or it is skipped while its last run goes. */
export interface LanePlan {
  lane: Lane;
  status: Extract<ResultStatus, 'queued' | 'skipped'>;
}

/**
 * Plans a firing's lanes, in their order. `busy` holds the lanes whose run from an earlier firing
 * is still going, or whose earlier result still waits to start: those are skipped (`still_running`),
 * so one busy lane never holds the others back.
 */
export function planLanes(lanes: readonly Lane[], busy: ReadonlySet<string>): LanePlan[] {
  return lanes.map((lane) => ({ lane, status: busy.has(lane.id) ? 'skipped' : 'queued' }));
}

/** How many queued lanes may start now, with `active` lane runs going and at most `maxAtOnce`. */
export function freeSlots(maxAtOnce: number, active: number): number {
  return Math.max(0, maxAtOnce - active);
}

/** A queued result, as the starts take them: oldest firing first, then the lanes' order. */
export interface QueuedResult {
  id: string;
  firingCreatedAt: Date;
  position: number;
}

/** The queued results to start now, in order. */
export function pickToStart<T extends QueuedResult>(queued: readonly T[], slots: number): T[] {
  return [...queued]
    .sort((a, b) => a.firingCreatedAt.getTime() - b.firingCreatedAt.getTime() || a.position - b.position || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, slots));
}

/** `{{lane}}` (any spacing and letter case) as the lane's name; the rest stays as written. */
export function renderLane(text: string, laneName: string): string {
  return text.replace(/\{\{\s*lane\s*\}\}/gi, () => laneName);
}

/**
 * What a lane's run is told after its task's own instruction: the routine's instruction with the
 * lane's name in it, the lane's inputs (the owner's words, so not fenced), where it works, then
 * what fired it.
 */
export function laneInstruction(input: { routineName: string; instruction: string; lane: Pick<Lane, 'name' | 'inputs'>; folderPath: string; fired: string }): string {
  const parts = [
    `The routine ${JSON.stringify(input.routineName)} made this task for its lane ${JSON.stringify(input.lane.name)}, and asks:`,
    renderLane(input.instruction.trim(), input.lane.name),
  ];
  if (input.lane.inputs.length) {
    parts.push(["This lane's inputs:", ...input.lane.inputs.map((item) => `- ${item.name}: ${item.value.replace(/\s*[\r\n]+\s*/g, ' ')}`)].join('\n'));
  }
  parts.push(`This run works in ${input.folderPath} only: it can't open other folders.`);
  parts.push(input.fired);
  return parts.join('\n\n');
}

// --- results ---------------------------------------------------------------------------------------

/** A result's run as far as its state goes. */
export interface ResultRun {
  status: string;
  finishedAt: Date | null;
}

const ACTIVE = new Set(['queued', 'running', 'waiting_approval']);

/**
 * What people see of a result: from its start, its run, and its holder's review of that run
 * (`handled` once marked done or every file kept or rewound).
 */
export function resultState(status: ResultStatus, run: ResultRun | null, handled: boolean): ResultState {
  if (status === 'queued') return 'queued';
  if (status === 'skipped') return 'skipped';
  if (status === 'failed_to_start') return 'failed';
  if (!run) return status === 'starting' ? 'queued' : 'failed';
  if (ACTIVE.has(run.status)) return 'running';
  if (run.status !== 'finished') return 'failed';
  return handled ? 'done' : 'review';
}

/** Whether a result is late: its deadline passed before it was handled (the sweep stamps `late_at`). */
export function isLate(lateAt: Date | null, dueAtValue: Date | null, state: ResultState, now: Date): boolean {
  if (lateAt) return true;
  return !!dueAtValue && dueAtValue.getTime() <= now.getTime() && (state === 'queued' || state === 'running' || state === 'review');
}

// --- copies ----------------------------------------------------------------------------------------

/** A routine as the copy finder reads it. */
export interface CopyCandidate {
  id: string;
  name: string;
  ownerId: string;
  teamId: string;
  projectId: string | null;
  /** Its team folder's name. */
  folderName: string;
  instruction: string;
  action: Action;
  triggers: readonly Trigger[];
  agent: RoutineAgent;
  mode: string;
  budget: RoutineBudget;
  maxRunsPerDay: number;
  lanes: readonly Lane[];
  combinedIntoId: string | null;
  updatedAt: Date;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with its folder's name read as `{{lane}}` (letter case ignored). */
export function asLaneTemplate(text: string, folderName: string): string {
  if (!folderName.trim()) return text;
  return text.replace(new RegExp(escapeRegExp(folderName), 'gi'), '{{lane}}');
}

/** A copy's name with its folder's name taken out: "Monday client report: Fernway" → "Monday client report". */
export function nameWithoutFolder(name: string, folderName: string): string {
  const cut = asLaneTemplate(name, folderName)
    .replace(/\s*[(\[]\s*\{\{lane\}\}\s*[)\]]\s*/g, ' ')
    .replace(/\s*(?:[:·•|–—-]|\bfor\b)\s*\{\{lane\}\}\s*$/i, '')
    .replace(/^\s*\{\{lane\}\}\s*(?:[:·•|–—-])\s*/i, '')
    .replace(/\{\{lane\}\}/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cut || name;
}

const lower = (text: string) => text.toLocaleLowerCase('en-US');

/** What a copy is, with its folder taken out: copies of one routine have the same. Null for one that can't be combined. */
function copyShape(candidate: CopyCandidate): Record<string, unknown> | null {
  if (candidate.lanes.length || candidate.combinedIntoId || candidate.projectId) return null;
  if (!candidate.triggers.length || candidate.triggers.some((trigger) => trigger.kind !== 'schedule' && trigger.kind !== 'webhook')) return null;
  const folder = candidate.folderName;
  const action =
    candidate.action.kind === 'task'
      ? { kind: 'task', title: lower(asLaneTemplate(candidate.action.title, folder)), description: lower(asLaneTemplate(candidate.action.description, folder)), status: candidate.action.status }
      : { kind: 'chat' };
  return {
    owner: candidate.ownerId,
    name: lower(nameWithoutFolder(candidate.name, folder)),
    instruction: lower(asLaneTemplate(candidate.instruction.trim(), folder)),
    action,
    triggers: candidate.triggers.map((trigger) => (trigger.kind === 'schedule' ? { kind: 'schedule', cron: trigger.cron, timeZone: trigger.timeZone } : { kind: trigger.kind })),
    agent: { id: candidate.agent.id, model: candidate.agent.model, effort: candidate.agent.effort ?? null, where: candidate.agent.where ?? null },
    mode: candidate.mode,
    budget: { maxCostCents: candidate.budget.maxCostCents, maxMinutes: candidate.budget.maxMinutes },
    maxRunsPerDay: candidate.maxRunsPerDay,
  };
}

/** Copies found together. */
export interface CopyGroup {
  name: string;
  instruction: string;
  copies: CopyCandidate[];
}

/**
 * Groups of copies: routines that differ only by their folder (contracts/routines.md, "Combining
 * copies"), each in a team folder of its own, 2 to LIMITS.lanes of them. In name order.
 */
export function groupCopies(candidates: readonly CopyCandidate[]): CopyGroup[] {
  const groups = new Map<string, CopyCandidate[]>();
  for (const candidate of candidates) {
    const shape = copyShape(candidate);
    if (!shape) continue;
    const key = JSON.stringify(shape);
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  const found: CopyGroup[] = [];
  for (const members of groups.values()) {
    // One per folder: two in the same folder aren't lanes of one routine.
    const byFolder = new Map<string, CopyCandidate>();
    for (const member of [...members].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))) {
      if (!byFolder.has(member.teamId)) byFolder.set(member.teamId, member);
    }
    const copies = [...byFolder.values()].slice(0, LIMITS.lanes);
    if (copies.length < 2) continue;
    const first = copies[0]!;
    found.push({ name: nameWithoutFolder(first.name, first.folderName), instruction: asLaneTemplate(first.instruction.trim(), first.folderName), copies });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** The first way two routines differ besides their folder, in words; null when they are copies. */
export function copyDifference(a: CopyCandidate, b: CopyCandidate): string | null {
  const shapeA = copyShape(a);
  const shapeB = copyShape(b);
  if (!shapeA) return whyNotACopy(a);
  if (!shapeB) return whyNotACopy(b);
  if (a.teamId === b.teamId) return `${a.name} and ${b.name} are in the same folder.`;
  const fields: Array<[string, string]> = [
    ['owner', 'are owned by different people'],
    ['name', 'have different names'],
    ['instruction', 'have different instructions'],
    ['action', 'do different things when they run'],
    ['triggers', 'start at different times'],
    ['agent', 'use different agents or models'],
    ['mode', 'run in different modes'],
    ['budget', 'have different budgets'],
    ['maxRunsPerDay', 'have different daily limits'],
  ];
  for (const [field, words] of fields) {
    if (JSON.stringify(shapeA[field]) !== JSON.stringify(shapeB[field])) return `${a.name} and ${b.name} ${words}, besides their folders.`;
  }
  return null;
}

function whyNotACopy(candidate: CopyCandidate): string {
  if (candidate.lanes.length) return `${candidate.name} has lanes already.`;
  if (candidate.combinedIntoId) return `${candidate.name} was combined into another routine already.`;
  if (candidate.projectId) return `${candidate.name} is in a project folder: a lane is a team folder.`;
  return `${candidate.name} starts on something other than a schedule or a webhook.`;
}
