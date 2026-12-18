// Files in and out of the sandbox (contracts/builtin-agent.md, "Files in and out"): fetch_file
// copies a workspace file into the sandbox through read_file with `as: "base64"`, and save_file
// saves a file from the sandbox to the workspace through write_file with `contentBase64`, so the
// MCP server applies read_file's and write_file's rules and approvals to them. Both run in the
// agent's process: a file's bytes never pass through the model, which sees where the file is, its
// size and its version.
import { constants } from 'node:fs';
import { type FileHandle, lstat, mkdir, open, readlink, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { RunSandbox } from './run-file.js';
import { errorSummary } from './titles.js';

export const FETCH_TOOL = 'fetch_file';
export const SAVE_TOOL = 'save_file';
/** The agent's tools that copy files between the workspace and the sandbox. */
export const COPY_TOOLS: readonly string[] = [FETCH_TOOL, SAVE_TOOL];

/**
 * What a codemode script gets from each (`tools.fetch_file(…)`): the answer as an object, as the
 * model reads it as JSON.
 */
export const FETCH_OUTPUT = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Where the file is in your sandbox.' },
    size: { type: 'number' },
    version: { type: ['number', 'null'] },
    mediaType: { type: 'string' },
  },
  required: ['path', 'size', 'version'],
};
export const SAVE_OUTPUT = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'The workspace path.' },
    size: { type: 'number' },
    version: { type: ['number', 'null'] },
    created: { type: 'boolean' },
    url: { type: 'string' },
  },
  required: ['path', 'size', 'version', 'created'],
};

/** The largest file either way: the MCP server's limit for files as base64 (packages/agent-registry/tools.json, `limits`, checked by a test). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const MIB = 1024 * 1024;

/** "3.0 MB", "12 KB": a file's size as the MCP server words it. */
export function sizeWords(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(bytes >= 10 * MIB ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** An MCP `tools/call` result, `_meta` included. */
export interface ToolResult {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** Calls one of the Otterflo MCP server's tools for the agent itself. Throws when the call can't be made. */
export type CallTool = (tool: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<ToolResult>;

/** What a copy did: the text the model reads (and the value a codemode script gets), and what its step says. */
export interface CopyResult {
  text: string;
  /** The answer as an object, for a codemode script: the text is its JSON. None for a failure. */
  value?: Record<string, unknown>;
  isError: boolean;
  details: {
    /** The workspace file's path. */
    workspacePath?: string;
    /** Where the file is in the sandbox. */
    sandboxPath?: string;
    version?: number;
    size?: number;
    /** save_file made the file. */
    created?: boolean;
    /** Why the MCP server did not run the call: `denied`, `expired` or `canceled`. */
    approval?: string;
  };
}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const APPROVALS = new Set(['denied', 'expired', 'canceled']);

const failed = (message: string, details: CopyResult['details'] = {}): CopyResult => ({ text: message, isError: true, details });

/** The text of an MCP result, and its JSON when it is one. */
function answerOf(result: ToolResult): { text: string; json: Record<string, unknown> | null } {
  const said = result.content?.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text ?? '';
  try {
    return { text: said, json: object(JSON.parse(said)) };
  } catch {
    return { text: said, json: null };
  }
}

/** Whether `path` is `folder` or inside it. */
const inside = (path: string, folder: string) => {
  const rel = relative(folder, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

/**
 * Where a path to write to really is: the real path of the nearest folder of it that is there,
 * links followed, and the rest as given. Its last part is never followed: a link there is refused.
 */
async function realPathOf(path: string): Promise<string> {
  const rest = [basename(path)];
  let folder = dirname(path);
  for (;;) {
    const real = await realpath(folder).catch(() => null);
    if (real) return join(real, ...rest);
    const parent = dirname(folder);
    if (parent === folder) return path;
    rest.unshift(basename(folder));
    folder = parent;
  }
}

/** Copies the agent runs at once; more wait their turn (the API takes two a run at a time). */
export const MAX_COPIES = 2;

/**
 * A file to save, read once from one open handle: opened without following a link at its name
 * (nor blocking on a pipe), checked on that handle, and read up to the limit and a byte, so a
 * file that grows past it, or is swapped after the check, is never read whole.
 */
async function readWhole(path: string, limit: number): Promise<{ bytes: Buffer } | { problem: 'missing' | 'link' | 'not-file' | 'too-large'; size?: number }> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { problem: code === 'ELOOP' || code === 'EMLINK' ? 'link' : 'missing' };
  }
  try {
    const found = await handle.stat();
    if (!found.isFile()) return { problem: 'not-file' };
    if (found.size > limit) return { problem: 'too-large', size: found.size };
    // To its end, never past the limit and a byte, however it changes meanwhile.
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, limit + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, total);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
      if (total > limit) return { problem: 'too-large', size: total };
    }
    return { bytes: Buffer.concat(chunks, total) };
  } finally {
    await handle.close();
  }
}

/** Where an open file really is, where the system says (Linux's /proc): null elsewhere. */
async function openedPath(path: string): Promise<string | null> {
  let handle: FileHandle | null = null;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    return await readlink(`/proc/self/fd/${handle.fd}`);
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

export class FileCopies {
  /** Copies under way, and the ones waiting for a turn. */
  #running = 0;
  readonly #waiting: Array<() => void> = [];

  constructor(
    private readonly sandbox: RunSandbox,
    private readonly call: CallTool,
    /** Whether the server offers a tool to this run: one turned off isn't there. */
    private readonly offered: (tool: string) => boolean,
  ) {}

  /** Runs a copy when one of MAX_COPIES is free: a script that copies many waits, never refused for it. */
  async #turn<T>(work: () => Promise<T>): Promise<T> {
    if (this.#running >= MAX_COPIES) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    this.#running++;
    try {
      return await work();
    } finally {
      this.#running--;
      this.#waiting.shift()?.();
    }
  }

  /** Where a sandbox path the model gave is: relative ones from the working folder, as Pi's tools have them. */
  #sandboxPath(path: string): string {
    return resolve(this.sandbox.workspace, path);
  }

  /** The folders a copy may read from or write to: the working folder, scratch, the agent's home and /tmp. */
  async #roots(): Promise<string[]> {
    const roots = [this.sandbox.workspace, this.sandbox.scratch, homedir(), tmpdir(), '/tmp'];
    return Promise.all(roots.map((root) => realpath(root).catch(() => resolve(root))));
  }

  /** Whether a real path is in one of the run's repo checkouts (`sandbox.repos`). */
  async #inCheckout(real: string): Promise<boolean> {
    const checkouts = await Promise.all(this.sandbox.repos.map((repo) => realpath(repo.path).catch(() => resolve(repo.path))));
    return checkouts.some((checkout) => inside(real, checkout));
  }

  /**
   * fetch_file: `from`, a workspace path; `to`, where in the sandbox (a folder, or a file), by
   * default the scratch folder under the file's own name.
   */
  async fetch(params: unknown, signal?: AbortSignal): Promise<CopyResult> {
    return this.#turn(() => this.#fetch(params, signal));
  }

  async #fetch(params: unknown, signal?: AbortSignal): Promise<CopyResult> {
    const input = object(params) ?? {};
    const from = text(input.from);
    if (!from) return failed('fetch_file needs from: a workspace path, such as /General/data/sales.csv.');
    if (!this.offered('read_file')) return failed('fetch_file reads through read_file, which is off for this run.');
    const name = basename(from);
    const asked = text(input.to);
    let to = asked ? this.#sandboxPath(asked) : join(this.sandbox.scratch, name);
    if (asked?.endsWith('/') || (await stat(to).then((found) => found.isDirectory(), () => false))) to = join(to, name);
    const real = await realPathOf(to);
    if ((await lstat(real).then((found) => found.isSymbolicLink(), () => false)) === true) return failed(`${to} is a link: fetch the file to a path of its own.`);
    const roots = await this.#roots();
    if (!roots.some((root) => inside(real, root))) return failed(`fetch_file copies into ${this.sandbox.scratch}, your working folder, your home or /tmp, not ${to}.`);
    // A working folder that is saved is the workspace: copying a file there would change the workspace without write_file.
    // A repo checkout in it is git's, never saved as versions, so a file may go there.
    if (this.sandbox.saved === 'folder' && inside(real, roots[0]!) && !(await this.#inCheckout(real))) {
      return failed(`${this.sandbox.workspace} is saved to the workspace: fetch the file into ${this.sandbox.scratch}, and save a file there with save_file.`);
    }
    let result: ToolResult;
    try {
      result = await this.call('read_file', { path: from, as: 'base64' }, signal);
    } catch (error) {
      return failed(`fetch_file could not read ${from}: ${errorSummary(error)}`);
    }
    const answer = answerOf(result);
    const approval = approvalOf(result);
    if (result.isError) return failed(answer.text || `fetch_file could not read ${from}.`, approval ? { approval } : {});
    const data = typeof answer.json?.contentBase64 === 'string' ? answer.json.contentBase64 : null;
    if (data === null) return failed(`read_file sent no file for ${from}.`);
    const bytes = Buffer.from(data, 'base64');
    try {
      await mkdir(dirname(real), { recursive: true });
      await writeFile(real, bytes);
    } catch (error) {
      return failed(`fetch_file could not write ${to}: ${errorSummary(error)}`);
    }
    const workspacePath = text(answer.json?.path) ?? from;
    const version = typeof answer.json?.version === 'number' ? answer.json.version : undefined;
    const mediaType = text(answer.json?.mediaType);
    const value = { path: to, size: bytes.length, version: version ?? null, ...(mediaType ? { mediaType } : {}) };
    return {
      text: JSON.stringify(value),
      value,
      isError: false,
      details: { workspacePath, sandboxPath: to, size: bytes.length, ...(version !== undefined ? { version } : {}) },
    };
  }

  /** save_file: `from`, a file in the sandbox; `to`, a workspace path; `baseVersion`, the version it replaces. */
  async save(params: unknown, signal?: AbortSignal): Promise<CopyResult> {
    return this.#turn(() => this.#save(params, signal));
  }

  async #save(params: unknown, signal?: AbortSignal): Promise<CopyResult> {
    const input = object(params) ?? {};
    const asked = text(input.from);
    const to = text(input.to);
    if (!asked || !to) return failed('save_file needs from, a file in your sandbox, and to, a workspace path such as /General/reports/chart.png.');
    if (!this.offered('write_file')) return failed('save_file saves through write_file, which is off for this run.', { workspacePath: to });
    const from = this.#sandboxPath(asked);
    // Its folder's real path (links there followed), and the file itself opened once, never through a link.
    const real = await realPathOf(from);
    const roots = await this.#roots();
    const outside = () => failed(`save_file saves files from your working folder, ${this.sandbox.scratch}, your home or /tmp, not ${from}.`, { workspacePath: to });
    if (!roots.some((root) => inside(real, root))) return outside();
    // Where the system says it opened (Linux): still inside, after any swap since the check.
    const opened = await openedPath(real);
    if (opened && !roots.some((root) => inside(opened, root))) return outside();
    const read = await readWhole(real, MAX_FILE_BYTES);
    if ('problem' in read) {
      if (read.problem === 'missing') return failed(`There is no file at ${from} in your sandbox.`, { workspacePath: to });
      if (read.problem === 'link') return failed(`${from} is a link: save the file it points to by its own path.`, { workspacePath: to });
      if (read.problem === 'not-file') return failed(`${from} is not a file.`, { workspacePath: to });
      return failed(`${from} is ${sizeWords(read.size ?? MAX_FILE_BYTES + 1)}; save_file saves files up to ${sizeWords(MAX_FILE_BYTES)}.`, { workspacePath: to });
    }
    const found = { size: read.bytes.length };
    const baseVersion = typeof input.baseVersion === 'number' && Number.isInteger(input.baseVersion) ? input.baseVersion : undefined;
    let result: ToolResult;
    try {
      result = await this.call('write_file', { path: to, contentBase64: read.bytes.toString('base64'), ...(baseVersion !== undefined ? { baseVersion } : {}) }, signal);
    } catch (error) {
      return failed(`save_file could not save ${to}: ${errorSummary(error)}`, { workspacePath: to });
    }
    const answer = answerOf(result);
    const approval = approvalOf(result);
    if (result.isError) return failed(answer.text || `save_file could not save ${to}.`, { workspacePath: to, ...(approval ? { approval } : {}) });
    const workspacePath = text(answer.json?.path) ?? to;
    const version = typeof answer.json?.version === 'number' ? answer.json.version : undefined;
    const size = typeof answer.json?.size === 'number' ? answer.json.size : found.size;
    const created = answer.json?.created === true;
    const url = text(answer.json?.url);
    const value = { path: workspacePath, size, version: version ?? null, created, ...(url ? { url } : {}) };
    return {
      text: JSON.stringify(value),
      value,
      isError: false,
      details: { workspacePath, sandboxPath: from, size, created, ...(version !== undefined ? { version } : {}) },
    };
  }
}

/** Why the MCP server did not run a call, from its `_meta.otterflo.approval`. */
function approvalOf(result: ToolResult): string | null {
  const approval = object(object(result._meta)?.otterflo)?.approval;
  return typeof approval === 'string' && APPROVALS.has(approval) ? approval : null;
}
