import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { base64MediaType, MAX_BASE64_BYTES, sizeWords } from '../../mcp/lib/file-bytes.js';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import type { WorkspaceFiles } from '../../mcp/lib/workspace-files.js';
import type { GrepToolInput } from '../../search/lib/mcp-tools.js';
import type { RepoTreeDto } from '../dto/repo-reads.dto.js';
import { type MountEntry, readMountEntries } from '../lib/mount-entries.js';
import { lineMatcher, matchLines, REPO_GREP, type RepoGrepMatch, RepoGrepPatternError } from '../lib/repo-grep.js';
import { RepoReadsService } from './repo-reads.service.js';

/** A path at or inside a mount: the mount, and the path inside the repo (`""` at its top). */
export interface RepoPath {
  mount: MountEntry;
  inner: string;
  path: string;
}

/** Who reads, for one MCP request: the person, and what a run reaches. */
export interface RepoToolContext {
  actor: Actor;
  workspaceId: string;
  /** The request's run, for a task's branch; null for an API key. */
  run: () => Promise<{ kind: string; taskId: string | null } | null>;
  /** A task run's team folder (its share root): the only one it reaches; null otherwise. */
  teamRootId: () => Promise<string | null>;
}

/** Entries a listing returns, as for any folder. */
const MAX_ENTRIES = 500;
/** Folders a listing reads at most. */
const MAX_FOLDERS = 40;
/** A file larger than this is shown in its first part only (Reads reads at most 1 MiB). */
const READ_NOTE = 'Only the first 1 MiB is shown: the file is longer.';

/** How long a workspace's mounts are kept for these tools: every file tool call asks whether its path is in a repo. */
const MOUNTS_KEPT_MS = 10_000;

const fold = (path: string) => path.toLowerCase();
const isAtOrInside = (path: string, folder: string) => fold(path) === fold(folder) || fold(path).startsWith(`${fold(folder)}/`);

/**
 * The MCP file tools inside a repo folder (contracts/github.md, "Agents' file tools in a repo
 * folder"): storage holds nothing there (git owns the files), so `list_files`, `read_file` and
 * `grep_files` read the repo through "Reads" (a runner's mirror, else GitHub's REST), read only, with
 * the Files screen's check that the person reads the mount's team folder. A task run reads its
 * task's branch once it is on GitHub, and reaches its team's folder only.
 */
@Injectable()
export class RepoFileToolsService {
  private readonly kept = new Map<string, { at: number; mounts: Promise<MountEntry[]> }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly reads: RepoReadsService,
  ) {}

  /** The mount a workspace path is at or inside, or null. */
  async at(workspaceId: string, path: string): Promise<RepoPath | null> {
    const mounts = await this.mounts(workspaceId);
    const mount = mounts.find((candidate) => isAtOrInside(path, candidate.path));
    if (!mount) return null;
    return { mount, inner: path.length > mount.path.length ? path.slice(mount.path.length + 1) : '', path };
  }

  /**
   * `at` for who asks: null where they can't read the mount's folder, or it is outside a task run's.
   * The call then goes on as for any other path there, so nothing in its answer says a repo is there.
   */
  async reached(context: RepoToolContext, path: string): Promise<RepoPath | null> {
    const at = await this.at(context.workspaceId, path);
    if (!at) return null;
    const root = await context.teamRootId();
    if (root && at.mount.rootId !== root) return null;
    return (await this.reads.canRead(context.actor, at.mount.id)) ? at : null;
  }

  /** The mounts strictly inside a folder (`/` for every one) that the context may read. */
  async under(context: RepoToolContext, folder: string): Promise<MountEntry[]> {
    const mounts = (await this.mounts(context.workspaceId)).filter((mount) => folder === '/' || (isAtOrInside(mount.path, folder) && fold(mount.path) !== fold(folder)));
    const root = await context.teamRootId();
    const reachable: MountEntry[] = [];
    for (const mount of mounts) {
      if (root && mount.rootId !== root) continue;
      if (await this.reads.canRead(context.actor, mount.id)) reachable.push(mount);
    }
    return reachable;
  }

  /** A listing of a folder that holds repo folders: each one's entry says it is a repo. */
  async markRepos<T extends { entries: Array<{ path: string; kind: string }> }>(context: RepoToolContext, listed: T): Promise<T> {
    const mounts = await this.mounts(context.workspaceId);
    if (!mounts.length) return listed;
    const byPath = new Map(mounts.map((mount) => [fold(mount.path), mount]));
    return {
      ...listed,
      entries: listed.entries.map((entry) => {
        const mount = entry.kind === 'folder' ? byPath.get(fold(entry.path)) : undefined;
        return mount ? { ...entry, repo: mount.repo, note: `The GitHub repo ${mount.repo}: list_files on ${mount.path} lists its files (read only).` } : entry;
      }),
    };
  }

  // --- list_files ---------------------------------------------------------------------------------

  async list(context: RepoToolContext, at: RepoPath, depthAsked?: number) {
    const depth = Math.min(Math.max(depthAsked ?? 2, 1), 5);
    const { ref } = await this.open(context, at);
    let top: RepoTreeDto;
    try {
      top = await this.reads.tree(context.actor, at.mount.id, { ref, path: at.inner, limit: '1000' });
    } catch (error) {
      // A file's path lists that file, as for any file.
      if (at.inner && error instanceof AppError && error.getStatus() === 404) {
        const file = await this.reads.file(context.actor, at.mount.id, { ref, path: at.inner }).catch((again: unknown) => this.explain(again, at.path));
        return { path: at.path, repo: { repo: at.mount.repo, ref }, entries: [{ path: at.path, kind: 'file' as const, size: file.size }], truncated: false };
      }
      return this.explain(error, at.path);
    }
    const entries: Array<{ path: string; kind: 'folder' | 'file'; size: number | null }> = [];
    let truncated = false;
    let read = 1;
    const queue: Array<{ tree: RepoTreeDto; level: number }> = [{ tree: top, level: 1 }];
    while (queue.length) {
      const { tree, level } = queue.shift()!;
      if (tree.nextCursor) truncated = true;
      for (const entry of tree.entries) {
        if (entries.length >= MAX_ENTRIES) {
          truncated = true;
          break;
        }
        entries.push({ path: `${at.mount.path}/${entry.path}`, kind: entry.kind, size: entry.size });
        if (entry.kind !== 'folder' || level >= depth) continue;
        if (read >= MAX_FOLDERS) {
          truncated = true;
          continue;
        }
        read++;
        queue.push({ tree: await this.reads.tree(context.actor, at.mount.id, { ref, path: entry.path, limit: '1000' }).catch((error: unknown) => this.explain(error, at.path)), level: level + 1 });
      }
    }
    entries.sort((a, b) => a.path.split('/').join('\u0000').localeCompare(b.path.split('/').join('\u0000'), 'en', { sensitivity: 'base' }));
    return { path: at.path, depth, repo: { repo: at.mount.repo, ref }, entries, truncated };
  }

  // --- read_file ----------------------------------------------------------------------------------

  async read(context: RepoToolContext, at: RepoPath, version?: number) {
    if (!at.inner) throw new ToolError(`${at.path} is the folder of the GitHub repo ${at.mount.repo}. Use list_files to see its files.`);
    const { ref } = await this.open(context, at);
    if (version !== undefined) throw new ToolError(`Files in the GitHub repo ${at.mount.repo} have no Otterflo versions. Leave out version to read it at ${ref}.`);
    const file = await this.reads.file(context.actor, at.mount.id, { ref, path: at.inner }).catch((error: unknown) => this.explain(error, at.path));
    const meta = { path: at.path, repo: at.mount.repo, ref, sha: file.sha, size: file.size };
    if (file.binary) return { meta, text: null, note: 'Binary file: only its details are shown.' };
    return { meta, text: file.text, note: file.truncated ? READ_NOTE : null };
  }

  /**
   * read_file with `as: "base64"` inside a repo folder (fetch_file, contracts/github.md): the file at
   * the repo's ref, whole, up to MAX_BASE64_BYTES, from GitHub (a runner's mirror keeps text only).
   */
  async readBase64(context: RepoToolContext, at: RepoPath) {
    if (!at.inner) throw new ToolError(`${at.path} is the folder of the GitHub repo ${at.mount.repo}. Use list_files to see its files.`);
    const { ref } = await this.open(context, at);
    const file = await this.reads.fileBytes(context.actor, at.mount.id, { ref, path: at.inner }, MAX_BASE64_BYTES).catch((error: unknown) => this.explain(error, at.path));
    if (file.truncated) throw new ToolError(`${at.path} is ${sizeWords(file.size)}; read_file gives files as base64 up to ${sizeWords(MAX_BASE64_BYTES)}.`);
    const bytes = file.bytes;
    return {
      path: at.path,
      repo: at.mount.repo,
      ref,
      sha: file.sha,
      size: bytes.length,
      mediaType: base64MediaType(at.path.split('/').pop() ?? '', bytes),
      contentBase64: bytes.toString('base64'),
    };
  }

  // --- grep_files ---------------------------------------------------------------------------------

  async grep(context: RepoToolContext, at: RepoPath, input: { pattern: string; ignoreCase?: boolean; maxMatches?: number }) {
    let match: (line: string) => number | null;
    try {
      match = lineMatcher(input.pattern, input.ignoreCase ?? false);
    } catch (error) {
      if (error instanceof RepoGrepPatternError) throw new ToolError(error.message);
      throw error;
    }
    const { ref } = await this.open(context, at);
    const maxMatches = Math.min(Math.max(input.maxMatches ?? 50, 1), 200);

    // The files under the path, in tree order, at most 1,000 (a file's path is that file).
    const files: Array<{ path: string; size: number | null }> = [];
    let listedAll = true;
    const top = await this.reads.tree(context.actor, at.mount.id, { ref, path: at.inner, limit: '1000' }).catch(async (error: unknown) => {
      if (at.inner && error instanceof AppError && error.getStatus() === 404) {
        files.push({ path: at.inner, size: null });
        return null;
      }
      return this.explain(error, at.path);
    });
    if (top) {
      let read = 1;
      const queue: RepoTreeDto[] = [top];
      while (queue.length) {
        const tree = queue.shift()!;
        if (tree.nextCursor) listedAll = false;
        for (const entry of tree.entries) {
          if (entry.kind === 'file') {
            if (files.length >= REPO_GREP.listed) {
              listedAll = false;
              break;
            }
            files.push({ path: entry.path, size: entry.size });
          } else if (read < REPO_GREP.folders) {
            read++;
            queue.push(await this.reads.tree(context.actor, at.mount.id, { ref, path: entry.path, limit: '1000' }).catch((error: unknown) => this.explain(error, at.path)));
          } else {
            listedAll = false;
          }
        }
      }
    }

    // Read in tree order: by path, as a tree lists it.
    files.sort((a, b) => a.path.split('/').join('\u0000').localeCompare(b.path.split('/').join('\u0000'), 'en', { sensitivity: 'base' }));
    const matches: RepoGrepMatch[] = [];
    let searched = 0;
    let skipped = 0;
    let bytes = 0;
    let stoppedBy: 'max_matches' | 'files' | 'bytes' | null = null;
    for (const file of files) {
      if (matches.length >= maxMatches) {
        stoppedBy = 'max_matches';
        break;
      }
      if (searched >= REPO_GREP.files) {
        stoppedBy = 'files';
        break;
      }
      if (file.size !== null && file.size > REPO_GREP.fileBytes) {
        skipped++;
        continue;
      }
      if (bytes + (file.size ?? 0) > REPO_GREP.bytes) {
        stoppedBy = 'bytes';
        break;
      }
      const read = await this.reads.file(context.actor, at.mount.id, { ref, path: file.path }).catch(() => null);
      if (!read || read.binary || read.text === null) {
        skipped++;
        continue;
      }
      searched++;
      bytes += read.size;
      matches.push(...matchLines(`${at.mount.path}/${file.path}`, read.text, match, maxMatches - matches.length));
    }
    const truncated = stoppedBy !== null || !listedAll;
    return {
      matches,
      filesSearched: searched,
      filesSkipped: skipped,
      filesListed: files.length,
      truncated,
      stoppedBy: stoppedBy ?? (listedAll ? null : 'files'),
      index: 'repo' as const,
      repo: { repo: at.mount.repo, ref },
      ...(truncated && stoppedBy !== 'max_matches'
        ? { note: `Searched ${searched} of ${listedAll ? files.length : `${files.length}+`} files under ${at.path}: narrow the path for more.` }
        : {}),
    };
  }

  // --- where and as whom ---------------------------------------------------------------------------

  /** A workspace's mounts, kept 10 seconds (a mount made or removed shows within that). */
  private mounts(workspaceId: string): Promise<MountEntry[]> {
    const kept = this.kept.get(workspaceId);
    if (kept && Date.now() - kept.at < MOUNTS_KEPT_MS) return kept.mounts;
    const mounts = readMountEntries(this.dataSource, workspaceId);
    mounts.catch(() => this.kept.delete(workspaceId));
    if (this.kept.size > 1000) this.kept.clear();
    this.kept.set(workspaceId, { at: Date.now(), mounts });
    return mounts;
  }

  /** The ref to read, once the context may reach the mount at all. */
  private async open(context: RepoToolContext, at: RepoPath): Promise<{ ref: string }> {
    const root = await context.teamRootId();
    if (root && at.mount.rootId !== root) throw new ToolError(`Nothing at ${at.path}.`);
    return { ref: await this.refFor(context, at.mount) };
  }

  /** A task run's branch on the repo once it is on GitHub, else the default branch. */
  private async refFor(context: RepoToolContext, mount: MountEntry): Promise<string> {
    const run = await context.run();
    if (run?.kind !== 'task' || !run.taskId) return mount.defaultBranch;
    const rows: Array<{ branch: string }> = await this.dataSource.query(
      `SELECT "branch" FROM "github_task_branches" WHERE "mount_id" = $1 AND "task_id" = $2 AND "pushed_sha" IS NOT NULL ORDER BY "updated_at" DESC LIMIT 1`,
      [mount.id, run.taskId],
    );
    return rows[0]?.branch ?? mount.defaultBranch;
  }

  /** A read's refusal in a tool's words: a repo the person can't read is nothing at all. */
  private explain(error: unknown, path: string): never {
    if (error instanceof AppError) {
      if (error.getStatus() === 404 && error.message === 'Repo not found.') throw new ToolError(`Nothing at ${path}.`);
      throw new ToolError(error.message);
    }
    throw error;
  }
}



/**
 * The same files, with `list_files` and `read_file` reading the repo inside a repo folder, and a
 * listing that holds repo folders saying which they are. Everything else (and every write, which
 * guardRepoFolders refuses there) goes on as it was.
 */
export function withRepoReads<T extends WorkspaceFiles>(files: T, tools: RepoFileToolsService, context: RepoToolContext): T {
  const list = files.listFiles.bind(files);
  const read = files.readFile.bind(files);
  const readBase64 = files.readBase64.bind(files);
  files.listFiles = (async (input: { path?: string; depth?: number }) => {
    const at = await tools.reached(context, normalizePath(input.path));
    if (at) return tools.list(context, at, input.depth);
    return tools.markRepos(context, await list(input));
  }) as T['listFiles'];
  files.readFile = (async (input: { path: string; version?: number }) => {
    // Before anything else read_file does: a repo's file isn't storage's (contracts/github.md).
    const at = await tools.reached(context, normalizePath(input.path));
    if (at) return tools.read(context, at, input.version);
    return read(input);
  }) as T['readFile'];
  // read_file as base64 too, so fetch_file works wherever read_file does.
  files.readBase64 = (async (input: { path: string; version?: number }) => {
    const at = await tools.reached(context, normalizePath(input.path));
    if (!at) return readBase64(input);
    if (input.version !== undefined) throw new ToolError(`Files in the GitHub repo ${at.mount.repo} have no Otterflo versions. Leave out version to read it.`);
    return tools.readBase64(context, at);
  }) as T['readBase64'];
  return files;
}

/** grep_files inside a repo folder scans the repo; on a folder that holds repo folders, the answer names them. */
export function withRepoGrep<T extends { grep(input: GrepToolInput): Promise<unknown> }>(toolset: T, tools: RepoFileToolsService, context: RepoToolContext): T {
  const grep = toolset.grep.bind(toolset);
  toolset.grep = async (input: GrepToolInput) => {
    const path = normalizePath(input.path);
    const at = await tools.reached(context, path);
    if (at) return tools.grep(context, at, input);
    const answer = await grep(input);
    const repos = await tools.under(context, path);
    if (!repos.length || !answer || typeof answer !== 'object') return answer;
    return {
      ...(answer as Record<string, unknown>),
      reposNotSearched: repos.map((mount) => ({ path: mount.path, repo: mount.repo })),
      reposNote: 'Repo folders hold GitHub repos, not Otterflo files: grep_files on a repo folder’s path searches its files.',
    };
  };
  return toolset;
}
