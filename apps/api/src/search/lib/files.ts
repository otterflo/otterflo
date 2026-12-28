// Which files search reads, and how a file becomes an index row (contracts/search.md, "Index").
// Framework-free.
import { parseTaskFile, parseTaskId } from '../../tasks/lib/task-file.js';
import { basename, isTaskPath, MAX_TASK_FILE_BYTES } from '../../tasks/lib/task-paths.js';

/** File content is read up to this size; larger files are found by name and path only. */
export const MAX_CONTENT_BYTES = 1024 * 1024;

/** A storage change event (contracts/change-events.md), as the index reads it. */
export interface ChangeEventRef {
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  /** On a move into another share root, the root the node left; null on every other event. */
  fromRootId?: string | null;
  kind: 'create' | 'update' | 'rename' | 'move' | 'delete' | 'restore';
  nodeKind: 'folder' | 'file';
  path: string;
}

/** Media types that are never text, whatever their bytes look like. SVG is text. */
export function isBinaryMediaType(mediaType: string | null | undefined): boolean {
  const essence = (mediaType ?? '').split(';')[0]!.trim().toLowerCase();
  if (!essence || essence === 'image/svg+xml') return false;
  if (['image/', 'audio/', 'video/', 'font/'].some((prefix) => essence.startsWith(prefix))) return true;
  return [
    'application/zip',
    'application/gzip',
    'application/x-gzip',
    'application/x-tar',
    'application/x-bzip2',
    'application/x-xz',
    'application/x-7z-compressed',
    'application/vnd.rar',
    'application/zstd',
    'application/pdf',
    'application/wasm',
  ].includes(essence);
}

/** Whether the index reads a file's content: small enough, and of a type that can be text. */
export function readsContent(file: { size?: number | null; mediaType?: string | null }): boolean {
  return (file.size ?? 0) <= MAX_CONTENT_BYTES && !isBinaryMediaType(file.mediaType);
}

/** A file as the index stores it: a task file (by path) as a task, anything else as a file. */
export interface IndexedFile {
  kind: 'file' | 'task';
  title: string;
  taskId: string | null;
  body: string;
}

/**
 * `text` is the file's content, or null when it wasn't read (binary, too large, unreadable). A
 * task file over the tasks index's limit is found by its name only, as the board lists it.
 */
export function indexedFile(path: string, text: string | null): IndexedFile {
  const name = basename(path);
  if (!isTaskPath(path)) return { kind: 'file', title: name, taskId: null, body: text ?? '' };
  if (text !== null && text.length > MAX_TASK_FILE_BYTES) text = null;
  const parsed = parseTaskFile(text ?? '', name);
  const id = parsed.id ? parseTaskId(parsed.id) : null;
  return { kind: 'task', title: parsed.title, taskId: id?.id ?? null, body: text === null ? '' : parsed.description };
}

export { isTaskPath };
