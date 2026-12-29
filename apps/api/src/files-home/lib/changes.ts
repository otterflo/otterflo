// What a person sees of the workspace's change events on Files Home (contracts/product-api.md,
// "Files Home", "Who sees what"): changes in folders they can open now, without files that moved
// out of their view since, and "since you were here" after the previous visit. Framework-free.
import { isUuid } from '../../common/lib/ids.js';
import { FIRST_VISIT_WINDOW_MS, type VisitMark } from './visits.js';

export const CHANGE_KINDS = ['create', 'update', 'rename', 'move', 'delete', 'restore'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface ChangeAuthor {
  userId: string;
  name: string;
  /** Null when the person acted directly. */
  agent: { id: string; name: string } | null;
  runId: string | null;
  device: string | null;
}

/** A change event as the activity log holds it (contracts/change-events.md). */
export interface ChangeEvent {
  seq: number;
  nodeId: string;
  rootId: string;
  fromRootId: string | null;
  parentId: string | null;
  kind: ChangeKind;
  nodeKind: 'folder' | 'file';
  name: string;
  path: string;
  version: number | null;
  size: number | null;
  mediaType: string | null;
  by: ChangeAuthor;
  at: string;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) ? value : null);

/**
 * A stored event as Home uses it, or null when it lacks what Home needs. Older events leave out
 * `fromRootId`, `size`, `mediaType`, `runId` and `device`; a move out of view has no name or path
 * (contracts/change-events.md) and is left out, as its folder is no longer the reader's.
 */
export function parseChangeEvent(value: unknown, seq: number): ChangeEvent | null {
  if (!value || typeof value !== 'object') return null;
  const event = value as Record<string, unknown>;
  const by = event.by && typeof event.by === 'object' ? (event.by as Record<string, unknown>) : null;
  const agent = by?.agent && typeof by.agent === 'object' ? (by.agent as Record<string, unknown>) : null;
  const nodeId = text(event.nodeId);
  const rootId = text(event.rootId);
  const kind = CHANGE_KINDS.find((each) => each === event.kind);
  const nodeKind = event.nodeKind === 'file' || event.nodeKind === 'folder' ? event.nodeKind : null;
  const name = text(event.name);
  const path = text(event.path);
  const at = text(event.at);
  const userId = text(by?.userId);
  if (!nodeId || !isUuid(nodeId) || !rootId || !isUuid(rootId) || !kind || !nodeKind || !name || !path || !at || !userId || Number.isNaN(Date.parse(at))) {
    return null;
  }
  const runId = text(by?.runId);
  return {
    seq,
    nodeId,
    rootId,
    fromRootId: text(event.fromRootId),
    parentId: text(event.parentId),
    kind,
    nodeKind,
    name,
    path,
    version: count(event.version),
    size: count(event.size),
    mediaType: text(event.mediaType),
    by: {
      userId,
      name: text(by?.name) ?? '',
      agent: agent && text(agent.id) ? { id: text(agent.id)!, name: text(agent.name) ?? text(agent.id)! } : null,
      runId: runId && isUuid(runId) ? runId : null,
      device: text(by?.device),
    },
    at,
  };
}

/** Who reads Home: the person, and the share roots they can open now. */
export interface Reader {
  userId: string;
  roots: ReadonlySet<string>;
}

/**
 * The events the reader may see, newest first as given: those in folders they can open, without
 * every event of a node whose newest change put it where they can't follow (it moved into a
 * folder they can't open). The node's newest change is the newest among `events`.
 */
export function visibleEvents(events: readonly ChangeEvent[], reader: Reader): ChangeEvent[] {
  const newest = new Map<string, ChangeEvent>();
  for (const event of events) if (!newest.has(event.nodeId)) newest.set(event.nodeId, event);
  return events.filter((event) => reader.roots.has(event.rootId) && reader.roots.has(newest.get(event.nodeId)!.rootId));
}

/**
 * The nodes among `visible` that may have left the reader's sight with a folder, each with the
 * folder it was in. A folder that goes where they can't follow is one change, of that folder
 * alone: what is in it goes along without a change of its own. So everything last changed before
 * the newest such move is in doubt, until the storage service says whether its folder is still
 * there for the reader. What sits right in a share root isn't: only its own move takes it away.
 */
export function mayHaveGone(visible: readonly ChangeEvent[], scanned: readonly ChangeEvent[], reader: Reader): Map<string, string> {
  const inDoubt = new Map<string, string>();
  const left = scanned.find(
    (event) => event.kind === 'move' && event.nodeKind === 'folder' && event.fromRootId && reader.roots.has(event.fromRootId) && !reader.roots.has(event.rootId),
  );
  if (!left) return inDoubt;
  const seen = new Set<string>();
  for (const event of visible) {
    if (seen.has(event.nodeId)) continue;
    seen.add(event.nodeId);
    if (event.seq < left.seq && event.parentId && event.parentId !== event.rootId) inDoubt.set(event.nodeId, event.parentId);
  }
  return inDoubt;
}

/** A dotfile, or anything in a dot-folder (`/My files/.otterflo-demo`, `/General/.cache/x`): the tree's hidden files. */
export const isHiddenPath = (path: string) => path.split('/').some((segment) => segment.startsWith('.'));

/**
 * The events without those of hidden files: a node whose newest change leaves it at a hidden path
 * (a dotfile, or inside a dot-folder) is left out with every change of it, so a file renamed to a
 * dotfile goes too, and one renamed out of it shows under its new name. Newest first, as given.
 */
export function withoutHidden(events: readonly ChangeEvent[]): ChangeEvent[] {
  const newest = new Map<string, ChangeEvent>();
  for (const event of events) if (!newest.has(event.nodeId)) newest.set(event.nodeId, event);
  return events.filter((event) => !isHiddenPath(newest.get(event.nodeId)!.path));
}

/** Whether a change is the reader's own, made without an agent: Home doesn't tell people what they did. */
export const isOwnChange = (event: ChangeEvent, userId: string) => event.by.userId === userId && !event.by.agent;

/** A share root itself (a team folder, My files) being made or renamed: not a change in the files. */
export const isShareRoot = (event: ChangeEvent) => event.parentId === null && event.nodeId === event.rootId;

/** Whether an event comes after the baseline: by `seq`, or within the first visit's window without one. */
export function afterBaseline(event: ChangeEvent, baseline: VisitMark | null, now: Date): boolean {
  if (baseline) return event.seq > baseline.seq;
  return Date.parse(event.at) >= now.getTime() - FIRST_VISIT_WINDOW_MS;
}

/**
 * "Since you were here": the visible events after the baseline, newest first, at most `limit`,
 * without the reader's own direct changes and share roots. With `own` theirs are in it too, at most
 * `limit` of them, counted apart: an editor saves at every pause, so a morning of writing would push
 * out everything the others did. `more` says older ones were left out: past a limit, or because the
 * scan ended (`complete` false) while still after the baseline.
 */
export function sinceVisit(
  visible: readonly ChangeEvent[],
  input: { userId: string; baseline: VisitMark | null; now: Date; limit: number; scanned: readonly ChangeEvent[]; complete: boolean; own?: boolean },
): { events: ChangeEvent[]; more: boolean } {
  const events: ChangeEvent[] = [];
  const counts = { own: 0, others: 0 };
  let more = false;
  for (const event of visible) {
    if (!afterBaseline(event, input.baseline, input.now)) break;
    if (isShareRoot(event)) continue;
    const whose = isOwnChange(event, input.userId) ? 'own' : 'others';
    if (whose === 'own' && !input.own) continue;
    if (counts[whose] === input.limit) {
      more = true;
      continue;
    }
    counts[whose] += 1;
    events.push(event);
  }
  // The scan stopped at its limit: anything older than its last event may still be after the baseline.
  const oldest = input.scanned[input.scanned.length - 1];
  if (!more && !input.complete && oldest && afterBaseline(oldest, input.baseline, input.now)) more = true;
  return { events, more };
}
