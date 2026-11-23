import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { isSandboxError } from '../errors.js';
import type { Sandbox, SandboxFile } from '../types.js';
import { isTransientStorageError, StorageError, type StorageClient, type StorageNode } from '../storage/client.js';
import {
  isInside,
  isValidName,
  joinWorkspacePath,
  mediaTypeFor,
  normalizeWorkspacePath,
  relativeTo,
  samePath,
} from './paths.js';

/** Folder and file names never saved back from a sandbox. */
export const DEFAULT_EXCLUDE = ['.git', 'node_modules', '.venv', '__pycache__', '.DS_Store'];

export interface WorkspaceLimits {
  /** Most files copied into a sandbox. Default 10,000. */
  maxFiles?: number;
  /** Most bytes copied into a sandbox. Default 500 MiB. */
  maxBytes?: number;
  /** Largest file saved back. Default 100 MiB. */
  maxFileBytes?: number;
  /** Most files saved back, changed and new together. The rest are reported as not saved. Default 10,000. */
  maxSaveFiles?: number;
  /** Most bytes saved back. Files past it are reported as not saved. Default 500 MiB. */
  maxSaveBytes?: number;
}

const DEFAULTS: Required<WorkspaceLimits> = {
  maxFiles: 10_000,
  maxBytes: 500 * 1024 * 1024,
  maxFileBytes: 100 * 1024 * 1024,
  maxSaveFiles: 10_000,
  maxSaveBytes: 500 * 1024 * 1024,
};

export interface SnapshotFile {
  nodeId: string;
  /** The version that was copied in: the base version for saving it back. */
  version: number;
  sha256: string;
  mediaType: string | null;
}

/** What was copied into a sandbox, to tell what changed at the end. */
export interface WorkspaceSnapshot {
  /** The workspace folder, normalized. */
  folder: string;
  /** Where it was copied to in the sandbox. */
  workdir: string;
  /** By path relative to the folder. */
  files: Map<string, SnapshotFile>;
  /** Folder node ids by path relative to the folder ("" is the folder itself). */
  folders: Map<string, string>;
}

export interface SaveResult {
  /** Workspace paths saved as new versions of existing files (or renamed in case only). */
  saved: string[];
  /** Workspace paths of files the agent created. */
  created: string[];
  /** Workspace paths of files the agent deleted. Removed from storage only with `applyDeletes`. */
  deleted: string[];
  /** Files someone else changed or created during the run. The agent's version was not saved. */
  conflicts: { path: string; reason: string }[];
  /** Files that could not be saved, with the reason. */
  skipped: { path: string; reason: string }[];
}

export class WorkspaceError extends Error {
  override name = 'WorkspaceError';
}

/** Save-back stopped part way: the storage service or Docker could not be reached. `partial` is what it did first. */
export class SaveBackError extends WorkspaceError {
  override name = 'SaveBackError';
  readonly partial: SaveResult;

  constructor(message: string, partial: SaveResult) {
    super(message);
    this.partial = partial;
  }
}

export interface CopyInOptions {
  storage: StorageClient;
  sandbox: Sandbox;
  folder: string;
  /** Folder in the sandbox. Default: the sandbox's workdir. */
  workdir?: string;
  limits?: WorkspaceLimits;
  /** File and folder names left out anywhere in the tree, such as an agent's own settings. Default none. */
  exclude?: string[];
}

/** Copies a workspace folder into the sandbox and remembers each file's version. */
export async function copyIn(options: CopyInOptions): Promise<WorkspaceSnapshot> {
  const limits = { ...DEFAULTS, ...options.limits };
  const requested = normalizeWorkspacePath(options.folder);
  const workdir = options.workdir ?? options.sandbox.workdir;
  const exclude = options.exclude ?? [];
  const nodes = await options.storage.tree();

  // Names compare without case, so use the folder's path as storage spells it.
  let folder = requested;
  const folders = new Map<string, string>();
  if (requested !== '/') {
    const root = nodes.find((node) => samePath(node.path, requested));
    if (!root) throw new WorkspaceError(`Nothing at ${requested} in the workspace, or the run can't see it.`);
    if (root.kind !== 'folder') throw new WorkspaceError(`${requested} is a file. A run works on a folder.`);
    folder = root.path;
    folders.set('', root.id);
  }
  const snapshot: WorkspaceSnapshot = { folder, workdir, files: new Map(), folders };

  const left = (node: StorageNode) => relativeTo(node.path, folder).split('/').some((segment) => exclude.includes(segment));
  const inside = nodes.filter((node) => isInside(node.path, folder) && !left(node)).sort((a, b) => a.path.length - b.path.length);
  const files = inside.filter((node) => node.kind === 'file');
  if (files.length > limits.maxFiles) {
    throw new WorkspaceError(`${folder} has ${files.length} files; a run can copy at most ${limits.maxFiles}.`);
  }
  const bytes = files.reduce((sum, node) => sum + (node.size ?? 0), 0);
  if (bytes > limits.maxBytes) {
    throw new WorkspaceError(`${folder} holds ${formatBytes(bytes)}; a run can copy at most ${formatBytes(limits.maxBytes)}.`);
  }

  for (const node of inside) {
    if (node.kind === 'folder') snapshot.folders.set(relativeTo(node.path, folder), node.id);
  }
  const emptyFolders = [...snapshot.folders.keys()].filter(
    (relative) => relative && !files.some((file) => relativeTo(file.path, folder).startsWith(`${relative}/`)),
  );
  if (emptyFolders.length > 0) {
    await options.sandbox.exec(['mkdir', '-p', '--', ...emptyFolders.map((relative) => posix.join(workdir, relative))], { cwd: '/' });
  }

  let batch: SandboxFile[] = [];
  let batchBytes = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    const pending = batch;
    batch = [];
    batchBytes = 0;
    await options.sandbox.writeFiles(pending);
  };
  await forEachLimit(files, 8, async (node) => {
    const relative = relativeTo(node.path, folder);
    const content = await options.storage.read(node.id);
    snapshot.files.set(relative, {
      nodeId: node.id,
      version: content.version ?? node.version ?? 1,
      sha256: sha256(content.bytes),
      mediaType: node.mediaType ?? content.mediaType,
    });
    batch.push({ path: posix.join(workdir, relative), content: content.bytes });
    batchBytes += content.bytes.length;
    if (batchBytes >= 32 * 1024 * 1024) await flush();
  });
  await flush();
  return snapshot;
}

export interface SaveBackOptions {
  storage: StorageClient;
  sandbox: Sandbox;
  snapshot: WorkspaceSnapshot;
  /** Names skipped anywhere in the tree. Default `DEFAULT_EXCLUDE`. */
  exclude?: string[];
  /** Delete files in storage that the agent deleted. Default false: they are only reported. */
  applyDeletes?: boolean;
  limits?: WorkspaceLimits;
  /**
   * How often a storage call is tried when the service (or the API, for a token) is down, and
   * the first wait, which doubles. Default 5 tries from 1 second.
   */
  retry?: { attempts: number; delayMs: number };
}

interface Change {
  /** The path in the sandbox, as the agent spells it. */
  relative: string;
  /** The snapshot's path for the same file: the same, or another case when the agent renamed it only in case. */
  key: string;
  size: number;
  /** The content changed (not only the name's case). */
  content: boolean;
}

/**
 * Saves what changed in the sandbox back to storage. Each changed file is saved with the
 * version it was copied in at, so a file someone else saved meanwhile comes back as a
 * conflict instead of being overwritten.
 *
 * It first stops the sandbox user's processes, so nothing the agent left running changes files
 * while they are read. A file that can't be read or saved is reported in `skipped` with the
 * reason, and the others are still saved; so are files past the run's limits. When the storage
 * service or Docker stays out of reach, it throws `SaveBackError` with what it did so far.
 */
export async function saveBack(options: SaveBackOptions): Promise<SaveResult> {
  const limits = { ...DEFAULTS, ...options.limits };
  const { snapshot, storage, sandbox } = options;
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  const retry = options.retry ?? { attempts: 5, delayMs: 1_000 };
  const call = <T>(work: () => Promise<T>) => withRetries(work, retry);
  const result: SaveResult = { saved: [], created: [], deleted: [], conflicts: [], skipped: [] };
  const pathOf = (relative: string) => joinWorkspacePath(snapshot.folder, relative);
  const skip = (relative: string, reason: string) => result.skipped.push({ path: pathOf(relative), reason });
  const excluded = (relative: string) => relative.split('/').some((segment) => exclude.includes(segment));

  await freezeSandbox(sandbox);
  const current = await listSandboxFiles(sandbox, snapshot.workdir, exclude);
  const present = new Set<string>();
  for (const relative of current.keys()) {
    const segments = relative.split('/');
    for (let depth = 1; depth < segments.length; depth++) present.add(segments.slice(0, depth).join('/'));
  }

  // Which snapshot file each sandbox file is: by its path, or by its path in another case when
  // the agent renamed it only in case (the workspace compares names without case).
  const snapshotByLower = new Map<string, string>();
  for (const relative of snapshot.files.keys()) snapshotByLower.set(relative.toLowerCase(), relative);
  const matched = new Set<string>();
  const changed: Change[] = [];
  const added: { relative: string; size: number }[] = [];
  const addedLower = new Set<string>();
  for (const [relative, file] of [...current].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let key: string | undefined = snapshot.files.has(relative) ? relative : undefined;
    if (key === undefined) {
      const other = snapshotByLower.get(relative.toLowerCase());
      if (other !== undefined && !current.has(other) && !matched.has(other)) key = other;
    }
    if (key !== undefined) matched.add(key);
    const before = key === undefined ? undefined : snapshot.files.get(key);
    if (file.sha256 === null) {
      skip(relative, 'It could not be read in the sandbox.');
      continue;
    }
    if (file.size > limits.maxFileBytes) {
      if (!before || before.sha256 !== file.sha256) skip(relative, `Larger than ${formatBytes(limits.maxFileBytes)}.`);
      continue;
    }
    if (before && key !== undefined) {
      if (before.sha256 !== file.sha256 || key !== relative) changed.push({ relative, key, size: file.size, content: before.sha256 !== file.sha256 });
      continue;
    }
    const lower = relative.toLowerCase();
    if (snapshotByLower.has(lower) || addedLower.has(lower)) {
      skip(relative, 'Another file has the same name in a different case, and the workspace treats them as one name.');
      continue;
    }
    addedLower.add(lower);
    added.push({ relative, size: file.size });
  }
  const removed = [...snapshot.files.keys()].filter((relative) => !matched.has(relative) && !current.has(relative) && !excluded(relative));

  // The run's limits: changed files first, then new ones, each in path order.
  let count = 0;
  let bytes = 0;
  const fits = (relative: string, size: number) => {
    if (count >= limits.maxSaveFiles) {
      skip(relative, `Over the run's limit of ${limits.maxSaveFiles.toLocaleString('en-US')} files saved back.`);
      return false;
    }
    if (bytes + size > limits.maxSaveBytes) {
      skip(relative, `Over the run's limit of ${formatBytes(limits.maxSaveBytes)} saved back.`);
      return false;
    }
    count++;
    bytes += size;
    return true;
  };
  const toChange = changed.filter((item) => fits(item.relative, item.content ? item.size : 0));
  const toAdd = added.filter((item) => fits(item.relative, item.size));

  let fatal: unknown = null;
  const read = (relative: string) => sandbox.readFile(posix.join(snapshot.workdir, relative), { maxBytes: limits.maxFileBytes });
  const renamed = new Map<string, Promise<void>>();
  /** Renames the file, and its folders whose old spelling is gone from the sandbox, to the agent's case. */
  const renameCase = async (relative: string, key: string, nodeId: string) => {
    const now = relative.split('/');
    const was = key.split('/');
    for (let depth = 1; depth < now.length; depth++) {
      const before = was.slice(0, depth).join('/');
      const id = snapshot.folders.get(before);
      if (before === now.slice(0, depth).join('/') || !id || present.has(before)) continue;
      let pending = renamed.get(before);
      if (!pending) {
        pending = call(() => storage.rename(id, now[depth - 1] as string)).then(() => undefined);
        renamed.set(before, pending);
      }
      await pending;
    }
    if (now.at(-1) !== was.at(-1)) await call(() => storage.rename(nodeId, now.at(-1) as string));
  };

  await forEachLimit(toChange, 4, async ({ relative, key, content }) => {
    if (fatal) return;
    const path = pathOf(relative);
    const before = snapshot.files.get(key);
    if (!before) return;
    try {
      if (content) {
        const data = await read(relative);
        await call(() => storage.save(before.nodeId, data, { baseVersion: before.version, mediaType: before.mediaType }));
      }
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        const version = error.current?.version;
        result.conflicts.push({ path, reason: version ? `Someone saved version ${version} during the run.` : 'Someone saved it during the run.' });
      } else if (error instanceof StorageError && error.status === 404) {
        result.conflicts.push({ path, reason: 'It was moved or deleted during the run.' });
      } else if (isFatal(error)) {
        fatal ??= error;
      } else {
        skip(relative, describe(error));
      }
      return;
    }
    try {
      if (key !== relative) await renameCase(relative, key, before.nodeId);
    } catch (error) {
      if (isFatal(error)) fatal ??= error;
      else skip(relative, `${content ? 'Saved' : 'Kept'} as ${pathOf(key)}, but not renamed: ${describe(error)}`);
    }
    result.saved.push(path);
  });

  // New files go one at a time, so parent folders are created once.
  for (const { relative } of toAdd) {
    if (fatal) break;
    const path = pathOf(relative);
    const name = posix.basename(relative);
    if (relative.split('/').some((segment) => !isValidName(segment))) {
      skip(relative, 'The name is not allowed in the workspace.');
      continue;
    }
    try {
      const parentId = await ensureFolder(storage, snapshot, posix.dirname(relative) === '.' ? '' : posix.dirname(relative), call);
      const data = await read(relative);
      await call(() => storage.createFile(parentId, name, data, mediaTypeFor(name, data)));
      result.created.push(path);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        result.conflicts.push({ path, reason: 'Someone created a file with this name during the run.' });
      } else if (isFatal(error)) {
        fatal = error;
      } else {
        skip(relative, describe(error));
      }
    }
  }

  for (const relative of removed.sort()) {
    if (fatal) break;
    const path = pathOf(relative);
    const before = snapshot.files.get(relative);
    if (!options.applyDeletes || !before) {
      result.deleted.push(path);
      continue;
    }
    try {
      const node = await call(() => storage.resolve(path));
      if (node && node.id === before.nodeId && node.version !== before.version) {
        result.conflicts.push({ path, reason: 'Someone saved it during the run, so it was not deleted.' });
        continue;
      }
      if (node && node.id === before.nodeId) await call(() => storage.remove(node.id));
      result.deleted.push(path);
    } catch (error) {
      if (isFatal(error)) fatal = error;
      else skip(relative, describe(error));
    }
  }

  for (const list of [result.saved, result.created, result.deleted]) list.sort();
  if (fatal) throw new SaveBackError(describe(fatal), result);
  return result;
}

/**
 * Stops every process of the sandbox's user (SIGSTOP), so nothing the agent left running, such
 * as a server or a loop writing files, changes them while they are listed and read. The
 * sandbox's first process (PID 1) is left alone, so the sandbox stays up. Best effort.
 */
export async function freezeSandbox(sandbox: Sandbox): Promise<void> {
  // No timeout: `timeout` would be one of the user's processes, and stopped with the rest.
  await sandbox.exec(['sh', '-c', 'kill -STOP -1 2>/dev/null; exit 0'], { cwd: '/' }).catch(() => undefined);
}

/**
 * Regular files under `workdir`, by relative path, with their size and SHA-256: null for a file
 * the sandbox could not read. Symlinks are skipped. Throws when the listing fails or was cut
 * short, since a file missing from it would be taken as deleted.
 */
export async function listSandboxFiles(
  sandbox: Sandbox,
  workdir: string,
  exclude: string[],
): Promise<Map<string, { size: number; sha256: string | null }>> {
  const prune = exclude.length === 0 ? ['-false'] : exclude.flatMap((name, i) => (i === 0 ? ['-name', name] : ['-o', '-name', name]));
  const listed = await sandbox.exec(['find', '.', '(', ...prune, ')', '-prune', '-o', '-type', 'f', '-printf', '%s %P\\0'], {
    cwd: workdir,
    timeoutMs: 120_000,
  });
  if (listed.exitCode !== 0) throw new WorkspaceError(`Could not list the files in the sandbox: ${listed.stderr.trim()}`);
  if (listed.truncated) throw new WorkspaceError('The sandbox holds more files than Otterflo can list at once.');

  const files = new Map<string, { size: number; sha256: string | null }>();
  for (const record of listed.stdout.split('\0')) {
    if (!record) continue;
    const space = record.indexOf(' ');
    files.set(record.slice(space + 1), { size: Number(record.slice(0, space)), sha256: null });
  }
  if (files.size === 0) return files;

  const hashed = await sandbox.exec(['xargs', '-0', '-r', 'sha256sum', '-z', '--'], {
    cwd: workdir,
    stdin: [...files.keys()].join('\0') + '\0',
    timeoutMs: 600_000,
  });
  if (hashed.truncated) throw new WorkspaceError('The sandbox holds more files than Otterflo can read at once.');
  // sha256sum leaves out a file it can't read, and xargs then exits 123. Anything else is a failure.
  if (hashed.exitCode !== 0 && hashed.exitCode !== 123) {
    throw new WorkspaceError(`Could not read the files in the sandbox: ${hashed.stderr.trim() || `exit code ${hashed.exitCode}`}`);
  }
  for (const record of hashed.stdout.split('\0')) {
    const match = /^([0-9a-f]{64}) [ *](.*)$/s.exec(record);
    if (!match) continue;
    const [, sha = '', path = ''] = match;
    const file = files.get(path);
    if (file) file.sha256 = sha;
  }
  return files;
}

/** The node id of a folder below the snapshot's folder, creating missing folders. */
async function ensureFolder(
  storage: StorageClient,
  snapshot: WorkspaceSnapshot,
  relative: string,
  call: <T>(work: () => Promise<T>) => Promise<T>,
): Promise<string> {
  const known = snapshot.folders.get(relative);
  if (known) return known;
  if (!relative) throw new WorkspaceError('Files go inside a team folder.');
  const parentRelative = posix.dirname(relative) === '.' ? '' : posix.dirname(relative);
  const name = posix.basename(relative);
  if (!parentRelative && snapshot.folder === '/') throw new WorkspaceError('A run can not create new team folders.');
  const parentId = await ensureFolder(storage, snapshot, parentRelative, call);
  let id: string;
  try {
    id = (await call(() => storage.createFolder(parentId, name))).id;
  } catch (error) {
    if (!(error instanceof StorageError && error.status === 409)) throw error;
    const existing: StorageNode | null = await call(() => storage.resolve(joinWorkspacePath(snapshot.folder, relative)));
    if (!existing || existing.kind !== 'folder') throw new WorkspaceError(`${joinWorkspacePath(snapshot.folder, relative)} is a file, not a folder.`);
    id = existing.id;
  }
  snapshot.folders.set(relative, id);
  return id;
}

/** A failure no single file causes: the storage service (after retries) or Docker can't be reached. */
function isFatal(error: unknown): boolean {
  if (isTransientStorageError(error)) return true;
  return isSandboxError(error) && (error.code === 'docker_unavailable' || (error.code === 'docker_error' && error.status === undefined));
}

async function withRetries<T>(work: () => Promise<T>, retry: { attempts: number; delayMs: number }): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (!isTransientStorageError(error) || attempt >= retry.attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, retry.delayMs * 2 ** (attempt - 1)));
    }
  }
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function forEachLimit<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await work(item);
    }
  });
  await Promise.all(workers);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GiB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MiB`;
  return `${Math.round(bytes / 1024)} KiB`;
}
