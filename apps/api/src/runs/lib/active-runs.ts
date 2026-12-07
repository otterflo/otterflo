// The runs at work that a person can open, as the web app's "Running" list shows them
// (contracts/agent-runs.md, "Active runs"): who may open and stop each, and how each reads in
// one row. Framework-free: the service gathers the facts, these decide.
import { stepLine } from '@otterflo/agent-registry/step-names';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { RunKind, RunStatus } from './run-types.js';

/** What a row is: a chat, a task, a fix, or a routine's run (a routine's chat or task run). */
export type ActiveRunKind = RunKind | 'routine';
export const ACTIVE_RUN_KINDS: readonly ActiveRunKind[] = ['chat', 'task', 'fix', 'routine'];

/** A person's access to a chat: its creator owns it; members view it or also reply. */
export type ChatReadAccess = 'owner' | 'reply' | 'view';

export interface RunViewer {
  userId: string;
  role: WorkspaceRole;
}

/** What decides who opens and stops a run. */
export interface RunAccessShape {
  kind: RunKind;
  taskId: string | null;
  startedBy: string;
}

/** What the service looked up about the viewer and the run. */
export interface RunAccessFacts {
  /** The viewer's access to the run's chat, or null (no chat, or not shared with them). */
  chatAccess: ChatReadAccess | null;
  /** Whether the viewer reaches the task's team (`TasksService.canSeeRuns`). Only asked for members. */
  reachesTask: boolean;
}

const isTaskRun = (run: Pick<RunAccessShape, 'kind' | 'taskId'>) => run.kind === 'task' && !!run.taskId;

/**
 * Whether the viewer may open the run, as `RunsService.findForActor(…, 'see')` decides with its
 * content shown: the person it works for; a chat run's readers (a fix run has no chat, so only its
 * person); a task run's owners, admins and anyone who reaches its team. An owner or admin sees
 * that someone else's chat run exists, but can't open it: it isn't theirs to list.
 */
export function opensRun(run: RunAccessShape, viewer: RunViewer, facts: RunAccessFacts): boolean {
  if (run.startedBy === viewer.userId) return true;
  if (!isTaskRun(run)) return facts.chatAccess !== null;
  return viewer.role !== 'member' || facts.reachesTask;
}

/**
 * Whether the viewer may stop the run, as `findForActor(…, 'stop')` decides: the person it works
 * for; for a chat run, the chat's creator, owners and admins; for a task run, owners and admins.
 */
export function stopsRun(run: RunAccessShape, viewer: RunViewer, facts: RunAccessFacts): boolean {
  if (run.startedBy === viewer.userId) return true;
  if (viewer.role !== 'member') return true;
  return !isTaskRun(run) && facts.chatAccess === 'owner';
}

/** The last part of a path: `/Marketing/plan.md` → "plan.md". */
export function baseName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** The first line of some text with words in it, cut to `max` characters with an ellipsis. */
export function firstLine(text: string | null | undefined, max = 80): string | null {
  const line = (text ?? '')
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part !== '');
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * A step's line from its `step.started` event, named as the web app's run view names it
 * (`@otterflo/agent-registry/step-names`): from its tool, its title and the paths it acts on, in the
 * present tense, "Reading brief.md". A tool the names don't know keeps the agent's own title.
 */
export function stepTitle(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const tool = (data.tool && typeof data.tool === 'object' ? data.tool : {}) as Record<string, unknown>;
  const name = typeof tool.name === 'string' ? tool.name.trim() : '';
  if (!title && !name) return null;
  const server = typeof tool.server === 'string' ? tool.server : 'otterflo';
  const paths = Array.isArray(data.paths) ? data.paths.filter((path): path is string => typeof path === 'string') : undefined;
  return stepLine({ tool: { name: name || title, server }, title: title || name, paths }, 'live').trim() || title || name;
}

/** The run as the list reads it. */
export interface ActiveRunInput {
  id: string;
  kind: RunKind;
  status: RunStatus;
  chatId: string | null;
  taskId: string | null;
  routineId: string | null;
  writeScope: { path: string; file?: boolean } | null;
  instruction: string;
  agent: { id: string; name: string };
  startedBy: string;
  usage: { costCents: number | null } | null;
  startedAt: Date | null;
  createdAt: Date;
}

/** Everything the service looked up for one run. */
export interface ActiveRunLookups {
  viewerId: string;
  startedByName: string;
  chatTitle: string | null;
  taskTitle: string | null;
  routineName: string | null;
  /** The title of the newest card on the run that waits for the viewer's answer. */
  approvalForViewer: string | null;
  /** The run waits for an away place (`run_placements.waiting`). */
  waitsForPlace: boolean;
  /** Where it is placed, or null for a run with no placement and no sandbox. */
  location: { kind: string; name: string } | null;
  /** The newest `step.started` event's data. */
  step: Record<string, unknown> | null;
  /** Whether the viewer may read the run's steps here (its person, or a task run nothing hides from them). */
  showsSteps: boolean;
  canStop: boolean;
  /** For a run that started agents (contracts/agent-swarms.md): how many are going, and in all. Null for any other run. */
  helpers?: ActiveRunHelpers | null;
}

/** A lead's agents in the Running list: how many are going (waiting for a place, starting, working or needing their person), of how many. */
export interface ActiveRunHelpers {
  going: number;
  total: number;
}

export type ActivePlaceKind = 'cloud' | 'mac' | 'server' | 'runner' | 'machine';
const PLACE_KINDS: readonly ActivePlaceKind[] = ['cloud', 'mac', 'server', 'runner', 'machine'];

export interface ActiveRun {
  id: string;
  kind: ActiveRunKind;
  title: string;
  target: { chatId?: string; taskId?: string; path?: string; routineId?: string };
  /** `waiting_helpers`: a lead waiting for the agents it started, which isn't at work (no place, no step, its clock stopped). */
  status: 'queued' | 'running' | 'waiting_approval' | 'waiting_helpers';
  waiting: { kind: 'approval' | 'place'; label: string } | null;
  currentStep: string | null;
  place: { kind: ActivePlaceKind; name: string };
  startedAt: Date;
  costUsd: number | null;
  agent: { id: string; name: string };
  startedBy: { userId: string; name: string };
  canStop: boolean;
  helpers: ActiveRunHelpers | null;
}

/** What the person does about a run that waits for an away place (the Inbox's `run_place` card). */
export const PLACE_WAITING_LABEL = 'Choose where it runs';

/** The fix run's file, when the run is a fix run limited to one file. */
export function fixPathOf(run: Pick<ActiveRunInput, 'kind' | 'writeScope'>): string | null {
  return run.kind === 'fix' && run.writeScope?.path ? run.writeScope.path : null;
}

/** "What it is": the chat's title, the task's, "Fixing plan.md" or the routine's name. */
export function activeRunTitle(run: ActiveRunInput, lookups: Pick<ActiveRunLookups, 'chatTitle' | 'taskTitle' | 'routineName'>): string {
  if (run.routineId) return lookups.routineName?.trim() || 'Routine';
  const path = fixPathOf(run);
  if (path) return `Fixing ${baseName(path)}`;
  if (run.kind === 'fix') return 'Fixing a file';
  if (run.kind === 'task' && run.taskId) return lookups.taskTitle?.trim() || run.taskId;
  return lookups.chatTitle?.trim() || firstLine(run.instruction) || 'Chat';
}

/** What the run waits for from the viewer: their answer to a card, or their choice of place. */
export function waitingFor(
  run: Pick<ActiveRunInput, 'startedBy'>,
  lookups: Pick<ActiveRunLookups, 'viewerId' | 'approvalForViewer' | 'waitsForPlace'>,
): ActiveRun['waiting'] {
  if (lookups.approvalForViewer !== null) return { kind: 'approval', label: lookups.approvalForViewer.trim() || 'Answer a request' };
  if (lookups.waitsForPlace && run.startedBy === lookups.viewerId) return { kind: 'place', label: PLACE_WAITING_LABEL };
  return null;
}

/** Where the run is: its placement, else Otterflo cloud (`cloudName`). */
export function placeOf(location: ActiveRunLookups['location'], cloudName: string): ActiveRun['place'] {
  const kind = PLACE_KINDS.find((each) => each === location?.kind);
  if (!location || !kind) return { kind: 'cloud', name: cloudName };
  return { kind, name: location.name || cloudName };
}

/** Its cost in dollars; null when its model has no price. */
export function costUsdOf(usage: ActiveRunInput['usage']): number | null {
  const cents = usage?.costCents;
  return typeof cents === 'number' && Number.isFinite(cents) ? Math.round(cents) / 100 : null;
}

/** A row of the list, for a run the viewer may open. */
export function toActiveRun(run: ActiveRunInput, lookups: ActiveRunLookups, cloudName: string): ActiveRun {
  const path = fixPathOf(run);
  const target: ActiveRun['target'] = {
    ...(run.chatId ? { chatId: run.chatId } : {}),
    ...(run.taskId ? { taskId: run.taskId } : {}),
    ...(path ? { path } : {}),
    ...(run.routineId ? { routineId: run.routineId } : {}),
  };
  return {
    id: run.id,
    kind: run.routineId ? 'routine' : run.kind,
    title: activeRunTitle(run, lookups),
    target,
    status: run.status === 'queued' || run.status === 'waiting_approval' || run.status === 'waiting_helpers' ? run.status : 'running',
    waiting: waitingFor(run, lookups),
    // A lead waiting for its agents ended its turn: its last step isn't what it does now.
    currentStep: lookups.showsSteps && run.status !== 'waiting_helpers' ? stepTitle(lookups.step) : null,
    place: placeOf(lookups.location, cloudName),
    startedAt: run.startedAt ?? run.createdAt,
    costUsd: costUsdOf(run.usage),
    agent: { id: run.agent.id, name: run.agent.name },
    startedBy: { userId: run.startedBy, name: lookups.startedByName },
    canStop: lookups.canStop,
    helpers: lookups.helpers ? { going: lookups.helpers.going, total: lookups.helpers.total } : null,
  };
}

/**
 * Each lead's agents from one row per helper state count: going (every state but an ended one)
 * and in all, by the lead's run. Runs that started none are left out.
 */
export function helperCounts(rows: ReadonlyArray<{ run_id: string; total: number | string; going: number | string }>): Map<string, ActiveRunHelpers> {
  return new Map(rows.map((row) => [row.run_id, { going: Number(row.going) || 0, total: Number(row.total) || 0 }]));
}
