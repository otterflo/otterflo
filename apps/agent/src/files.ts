// Files in and out of the sandbox (contracts/builtin-agent.md, "Files in and out"): fetch_file
// copies a workspace file into the sandbox through read_file with `as: "base64"`, and save_file
// saves a file from the sandbox to the workspace through write_file with `contentBase64`, so the
// MCP server applies read_file's and write_file's rules and approvals to them. Both run in the
// agent's process: a file's bytes never pass through the model, which sees where the file is, its
// size and its version.
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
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

/** The largest file either way: the MCP server's limit for files as base64. */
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

export class FileCopies {
  constructor(
    private readonly sandbox: RunSandbox,
    private readonly call: CallTool,
    /** Whether the server offers a tool to this run: one turned off isn't there. */
    private readonly offered: (tool: string) => boolean,
  ) {}

  /** Where a sandbox path the model gave is: relative ones from the working folder, as Pi's tools have them. */
  #sandboxPath(path: string): string {
    return resolve(this.sandbox.workspace, path);
  }

  /** The folders a copy may read from or write to: the working folder, scratch, the agent's home and /tmp. */
  async #roots(): Promise<string[]> {
    const roots = [this.sandbox.workspace, this.sandbox.scratch, homedir(), tmpdir(), '/tmp'];
    return Promise.all(roots.map((root) => realpath(root).catch(() => resolve(root))));
  }

  /**
   * fetch_file: `from`, a workspace path; `to`, where in the sandbox (a folder, or a file), by
   * default the scratch folder under the file's own name.
   */
  async fetch(params: unknown, signal?: AbortSignal): Promise<CopyResult> {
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
    if (this.sandbox.saved === 'folder' && inside(real, roots[0]!)) {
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
    const input = object(params) ?? {};
    const asked = text(input.from);
    const to = text(input.to);
    if (!asked || !to) return failed('save_file needs from, a file in your sandbox, and to, a workspace path such as /General/reports/chart.png.');
    if (!this.offered('write_file')) return failed('save_file saves through write_file, which is off for this run.', { workspacePath: to });
    const from = this.#sandboxPath(asked);
    const real = await realpath(from).catch(() => null);
    if (!real) return failed(`There is no file at ${from} in your sandbox.`, { workspacePath: to });
    if (!(await this.#roots()).some((root) => inside(real, root))) {
      return failed(`save_file saves files from your working folder, ${this.sandbox.scratch}, your home or /tmp, not ${from}.`, { workspacePath: to });
    }
    const found = await stat(real);
    if (!found.isFile()) return failed(`${from} is not a file.`, { workspacePath: to });
    if (found.size > MAX_FILE_BYTES) return failed(`${from} is ${sizeWords(found.size)}; save_file saves files up to ${sizeWords(MAX_FILE_BYTES)}.`, { workspacePath: to });
    const baseVersion = typeof input.baseVersion === 'number' && Number.isInteger(input.baseVersion) ? input.baseVersion : undefined;
    let result: ToolResult;
    try {
      const bytes = await readFile(real);
      result = await this.call('write_file', { path: to, contentBase64: bytes.toString('base64'), ...(baseVersion !== undefined ? { baseVersion } : {}) }, signal);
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
