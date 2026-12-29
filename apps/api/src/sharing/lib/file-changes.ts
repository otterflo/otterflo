// What a run changed, file by file, as it is answered (contracts/agent-runs.md, "Run"): whole for a
// task's run, whose files are all in its task's folder, and for a chat's run only what each reader
// can open. Framework-free.
import type { RunFileChange, RunFileChanges } from '../../runs/lib/run-types.js';
import { type FileNow, filesNow } from '../../search/lib/files-now.js';
import { indexHas } from '../../search/lib/index-progress.js';
import { canOpenPath, type Reader } from './hidden-parts.js';

export interface FileChanges {
  files: RunFileChange[];
  /** Null when no line was counted in any of the files. */
  added: number | null;
  removed: number | null;
  countedAt: string;
}

/** How long after the count a file the search index doesn't have yet goes by its path, at most. */
export const INDEXED_WITHIN_MS = 10 * 60_000;

/** Lines added up over the files whose lines were counted; null when none were. */
export const lineTotal = (counts: ReadonlyArray<number | null>): number | null =>
  counts.reduce<number | null>((sum, count) => (count === null ? sum : (sum ?? 0) + count), null);

/** Every file that was counted. Null until then, and when there is no file to list. */
export function allFileChanges(changes: RunFileChanges | null): FileChanges | null {
  return changes && answered(changes.files, changes.countedAt);
}

/** What a chat's run changed, for one reader of the chat (`fileChangesFor`), by where the search index has its files now. */
export async function readFileChanges(
  query: (sql: string, params: unknown[]) => Promise<unknown>,
  workspaceId: string,
  changes: RunFileChanges | null,
  reader: Reader,
  at = Date.now(),
): Promise<FileChanges | null> {
  if (!changes) return null;
  const { cursor, countedAt, files } = changes;
  // Asked before the files: an index that has the run's saves by now finds each one that is still there.
  const late = cursor !== undefined && at - Date.parse(countedAt) < INDEXED_WITHIN_MS && !(await indexHas(query, workspaceId, cursor));
  return fileChangesFor(changes, reader, await filesNow(query, workspaceId, files.map((file) => file.nodeId)), late);
}

/**
 * The files a reader of the run's chat can open, with the totals of those alone. Where a file is
 * now decides (`now`, by node): it drops out once it was deleted or moved out of their reach, and
 * it stays when its team folder has another name since. Only while the index is `late`, without the
 * run's last saves yet, does a file it doesn't have go by its path. A run with nothing for them
 * answers as one that isn't counted, so nothing tells them that something was left out.
 */
export function fileChangesFor(changes: RunFileChanges, reader: Reader, now: ReadonlyMap<string, FileNow>, late: boolean): FileChanges | null {
  const files = changes.files.flatMap((file) => {
    const named = canOpenPath(file.path, reader);
    const there = now.get(file.nodeId);
    if (!there) return late && named ? [file] : [];
    if (!reader.canOpen(there.rootId)) return [];
    // The path `changedFiles` has, unless it names a folder this reader doesn't have.
    return [named ? file : { ...file, path: there.path }];
  });
  return answered(files, changes.countedAt);
}

function answered(files: readonly RunFileChange[], countedAt: string): FileChanges | null {
  // Each file once: a run can have named it by two paths.
  const each = [...new Map(files.map(({ nodeId, path, version, baseVersion, added, removed }) => [nodeId, { nodeId, path, version, baseVersion, added, removed }])).values()];
  if (!each.length) return null;
  return { files: each, added: lineTotal(each.map((file) => file.added)), removed: lineTotal(each.map((file) => file.removed)), countedAt };
}
