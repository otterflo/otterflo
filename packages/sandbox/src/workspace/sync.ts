import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { Sandbox, SandboxFile } from '../types.js';
import { StorageError, type StorageClient, type StorageNode } from '../storage/client.js';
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
}

const DEFAULTS: Required<WorkspaceLimits> = {
  maxFiles: 10_000,
  maxBytes: 500 * 1024 * 1024,
  maxFileBytes: 100 * 1024 * 1024,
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
  /** Workspace paths saved as new versions of existing files. */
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

export interface CopyInOptions {
  storage: StorageClient;
  sandbox: Sandbox;
  folder: string;
  /** Folder in the sandbox. Default: the sandbox's workdir. */
  workdir?: string;
  limits?: WorkspaceLimits;
}

/** Copies a workspace folder into the sandbox and remembers each file's version. */
export async function copyIn(options: CopyInOptions): Promise<WorkspaceSnapshot> {
  const limits = { ...DEFAULTS, ...options.limits };
  const requested = normalizeWorkspacePath(options.folder);
  const workdir = options.workdir ?? options.sandbox.workdir;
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

  const inside = nodes.filter((node) => isInside(node.path, folder)).sort((a, b) => a.path.length - b.path.length);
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
}

/**
 * Saves what changed in the sandbox back to storage. Each changed file is saved with the
 * version it was copied in at, so a file someone else saved meanwhile comes back as a
 * conflict instead of being overwritten.
 */
export async function saveBack(options: SaveBackOptions): Promise<SaveResult> {
  const limits = { ...DEFAULTS, ...options.limits };
  const { snapshot, storage, sandbox } = options;
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  const result: SaveResult = { saved: [], created: [], deleted: [], conflicts: [], skipped: [] };
  const current = await listSandboxFiles(sandbox, snapshot.workdir, exclude);

  const excluded = (relative: string) => relative.split('/').some((segment) => exclude.includes(segment));
  const changed: string[] = [];
  const added: string[] = [];
  for (const [relative, file] of current) {
    const before = snapshot.files.get(relative);
    if (file.size > limits.maxFileBytes) {
      if (!before || before.sha256 !== file.sha256) {
        result.skipped.push({ path: joinWorkspacePath(snapshot.folder, relative), reason: `Larger than ${formatBytes(limits.maxFileBytes)}.` });
      }
      continue;
    }
    if (!before) added.push(relative);
    else if (before.sha256 !== file.sha256) changed.push(relative);
  }
  const removed = [...snapshot.files.keys()].filter((relative) => !current.has(relative) && !excluded(relative));

  await forEachLimit(changed, 4, async (relative) => {
    const path = joinWorkspacePath(snapshot.folder, relative);
    const before = snapshot.files.get(relative);
    if (!before) return;
    const bytes = await sandbox.readFile(posix.join(snapshot.workdir, relative));
    try {
      await storage.save(before.nodeId, bytes, { baseVersion: before.version, mediaType: before.mediaType });
      result.saved.push(path);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        const version = error.current?.version;
        result.conflicts.push({ path, reason: version ? `Someone saved version ${version} during the run.` : 'Someone saved it during the run.' });
      } else if (error instanceof StorageError && error.status === 404) {
        result.conflicts.push({ path, reason: 'It was moved or deleted during the run.' });
      } else {
        result.skipped.push({ path, reason: describe(error) });
      }
    }
  });

  // New files go one at a time, so parent folders are created once.
  for (const relative of added.sort()) {
    const path = joinWorkspacePath(snapshot.folder, relative);
    const name = posix.basename(relative);
    if (!isValidName(name) || relative.split('/').some((segment) => !isValidName(segment))) {
      result.skipped.push({ path, reason: 'The name is not allowed in the workspace.' });
      continue;
    }
    try {
      const parentId = await ensureFolder(storage, snapshot, posix.dirname(relative) === '.' ? '' : posix.dirname(relative));
      const bytes = await sandbox.readFile(posix.join(snapshot.workdir, relative));
      await storage.createFile(parentId, name, bytes, mediaTypeFor(name, bytes));
      result.created.push(path);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        result.conflicts.push({ path, reason: 'Someone created a file with this name during the run.' });
      } else {
        result.skipped.push({ path, reason: describe(error) });
      }
    }
  }

  for (const relative of removed.sort()) {
    const path = joinWorkspacePath(snapshot.folder, relative);
    const before = snapshot.files.get(relative);
    if (!options.applyDeletes || !before) {
      result.deleted.push(path);
      continue;
    }
    try {
      const node = await storage.resolve(path);
      if (node && node.id === before.nodeId && node.version !== before.version) {
        result.conflicts.push({ path, reason: 'Someone saved it during the run, so it was not deleted.' });
        continue;
      }
      if (node && node.id === before.nodeId) await storage.remove(node.id);
      result.deleted.push(path);
    } catch (error) {
      result.skipped.push({ path, reason: describe(error) });
    }
  }

  for (const list of [result.saved, result.created, result.deleted]) list.sort();
  return result;
}

/** Regular files under `workdir` with their size and SHA-256, by relative path. Symlinks are skipped. */
export async function listSandboxFiles(
  sandbox: Sandbox,
  workdir: string,
  exclude: string[],
): Promise<Map<string, { size: number; sha256: string }>> {
  const prune = exclude.length === 0 ? ['-false'] : exclude.flatMap((name, i) => (i === 0 ? ['-name', name] : ['-o', '-name', name]));
  const listed = await sandbox.exec(['find', '.', '(', ...prune, ')', '-prune', '-o', '-type', 'f', '-printf', '%s %P\\0'], {
    cwd: workdir,
    timeoutMs: 120_000,
  });
  if (listed.exitCode !== 0) throw new WorkspaceError(`Could not list the files in the sandbox: ${listed.stderr.trim()}`);

  const sizes = new Map<string, number>();
  for (const record of listed.stdout.split('\0')) {
    if (!record) continue;
    const space = record.indexOf(' ');
    sizes.set(record.slice(space + 1), Number(record.slice(0, space)));
  }
  const files = new Map<string, { size: number; sha256: string }>();
  if (sizes.size === 0) return files;

  const hashed = await sandbox.exec(['xargs', '-0', '-r', 'sha256sum', '-z', '--'], {
    cwd: workdir,
    stdin: [...sizes.keys()].join('\0') + '\0',
    timeoutMs: 600_000,
  });
  if (hashed.exitCode !== 0) throw new WorkspaceError(`Could not read the files in the sandbox: ${hashed.stderr.trim()}`);
  for (const record of hashed.stdout.split('\0')) {
    const match = /^([0-9a-f]{64}) [ *](.*)$/s.exec(record);
    if (!match) continue;
    const [, sha, path = ''] = match;
    files.set(path, { size: sizes.get(path) ?? 0, sha256: sha ?? '' });
  }
  return files;
}

/** The node id of a folder below the snapshot's folder, creating missing folders. */
async function ensureFolder(storage: StorageClient, snapshot: WorkspaceSnapshot, relative: string): Promise<string> {
  const known = snapshot.folders.get(relative);
  if (known) return known;
  if (!relative) throw new WorkspaceError('Files go inside a team folder.');
  const parentRelative = posix.dirname(relative) === '.' ? '' : posix.dirname(relative);
  const name = posix.basename(relative);
  if (!parentRelative && snapshot.folder === '/') throw new WorkspaceError('A run can not create new team folders.');
  const parentId = await ensureFolder(storage, snapshot, parentRelative);
  let id: string;
  try {
    id = (await storage.createFolder(parentId, name)).id;
  } catch (error) {
    if (!(error instanceof StorageError && error.status === 409)) throw error;
    const existing: StorageNode | null = await storage.resolve(joinWorkspacePath(snapshot.folder, relative));
    if (!existing || existing.kind !== 'folder') throw new WorkspaceError(`${joinWorkspacePath(snapshot.folder, relative)} is a file, not a folder.`);
    id = existing.id;
  }
  snapshot.folders.set(relative, id);
  return id;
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
