// What History tells a reader about a change (contracts/product-api.md, "History", "Who sees
// what"). A line of the log keeps the name and the path a thing had when it was written, and either
// may be somebody else's by now: the thing moved into a folder the reader can't open, its folder
// did, or the folder it came from. So everything told is checked against what the storage service
// gives the reader now. Framework-free.
import { type ChangeAuthor, type ChangeEvent, isHiddenPath, isShareRoot, type Reader } from '../../files-home/lib/changes.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { JoinedLines } from './join-lines.js';

export const HISTORY_WHO = ['everyone', 'people', 'agents'] as const;
export type HistoryWho = (typeof HISTORY_WHO)[number];

/** Whether an agent did it: a person's, or Otterflo itself, which writes under names of its own (`otterflo-projects-mover`). */
export const isAgents = (by: Pick<ChangeAuthor, 'userId' | 'agent'>): boolean => by.agent !== null || by.userId.startsWith('otterflo');

/**
 * Whether a change is one the reader asks for, as far as its own line says: in one of these share
 * roots, by people or by agents, not at a hidden path, not a share root itself. Whether they may
 * read of it is `tell`'s to say.
 */
export function isAskedFor(change: JoinedLines, asked: { roots: ReadonlySet<string>; who: HistoryWho }): boolean {
  const line = change.newest;
  if (!asked.roots.has(line.rootId) || isShareRoot(line) || isHiddenPath(line.path)) return false;
  return asked.who === 'everyone' || isAgents(line.by) === (asked.who === 'agents');
}

/** A change with the lines around it, whoever wrote them and wherever. */
export interface TracedChange extends JoinedLines {
  /** The newest line about the same thing in the whole log: where it is now, or that it was deleted. */
  last: ChangeEvent;
  /** The line before the change about the same thing; null when the log has none. */
  before: ChangeEvent | null;
}

/** What the storage service gave the reader, by id. An id that isn't in it wasn't given. */
export type Given = ReadonlyMap<string, StorageNode>;

export interface Place {
  name: string;
  path: string;
  parentId: string;
}

export interface Told {
  rootId: string;
  name: string;
  path: string;
  /** The folder it was in at the change; null when the reader can't open that one now. */
  parentId: string | null;
  /** A rename's or a move's old place, when the reader can open it now. */
  before: Place | null;
  /** It isn't there now: it was deleted. */
  gone: boolean;
}

const inside = (folder: StorageNode, name: string) => `${folder.path}/${name}`;

/** Whether a change says what a thing was called before, or where. */
const isNewPlace = (change: TracedChange) => change.newest.kind === 'rename' || change.newest.kind === 'move';

/** The folders `tell` needs: the one the thing is in, the one it was in at the change, and the one it came from. */
export function foldersOf(change: TracedChange): string[] {
  const ids = [change.last.parentId, change.newest.parentId, isNewPlace(change) ? change.before?.parentId : null];
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** A thing the storage service gave the reader that is in a share root they can open: not hidden, and not one item somebody shared from elsewhere. */
export function openTo(reader: Reader, given: Given, id: string | null | undefined): StorageNode | null {
  const node = id ? given.get(id) : undefined;
  return node && reader.roots.has(node.rootId) && !isHiddenPath(node.path) ? node : null;
}

/**
 * What the reader is told of a change, or null for nothing: not its name, not that there was one.
 *
 * It was made in a share root they can open now. A thing the storage service gives them is there for
 * them, unless it is one item somebody shared from a folder they can't open (those aren't in
 * History, as they aren't on Files Home). A thing it doesn't give them is told only when it was
 * deleted, and from a folder they can open. Any other reason it isn't there (it moved out of their
 * view, its folder went) tells nothing at all.
 */
export function tell(change: TracedChange, reader: Reader, given: Given): Told | null {
  const { newest: line, last } = change;
  if (!reader.roots.has(line.rootId)) return null;
  const open = (id: string | null) => openTo(reader, given, id);
  const node = open(line.nodeId);
  const deletedFrom = !node && last.kind === 'delete' && reader.roots.has(last.rootId) && !isHiddenPath(last.path) ? open(last.parentId) : null;
  if (!node && !deletedFrom) return null;
  const folder = open(line.parentId);
  // It moved into a folder that is somebody else's now, and is elsewhere since: that place isn't told, and nothing else happened.
  if (line.kind === 'move' && !folder) return null;
  const before = oldPlace(change, reader, open);
  const gone = !node;
  if (folder) return { rootId: folder.rootId, name: line.name, path: inside(folder, line.name), parentId: folder.id, before, gone };
  // The folder it was in then isn't one they can open now: it is told as it is now, or as it was at the end.
  if (node) return { rootId: node.rootId, name: node.name, path: node.path, parentId: null, before, gone };
  return { rootId: deletedFrom!.rootId, name: last.name, path: inside(deletedFrom!, last.name), parentId: null, before, gone };
}

/**
 * Where a renamed or moved thing was before. Told only when the old name was one the reader could
 * read then (the line before it is in a share root of theirs, and so is where it came from) and the
 * folder it was in is one they can open now.
 */
function oldPlace(change: TracedChange, reader: Reader, open: (id: string | null) => StorageNode | null): Place | null {
  const { newest: line, before } = change;
  if (!isNewPlace(change) || !before || !reader.roots.has(before.rootId)) return null;
  if (line.fromRootId !== null && !reader.roots.has(line.fromRootId)) return null;
  const folder = open(before.parentId);
  if (!folder || isHiddenPath(before.path)) return null;
  return { name: before.name, path: inside(folder, before.name), parentId: folder.id };
}
