// The run file the runner writes before the agent starts (contracts/builtin-agent.md, "Run file").
import { readFile } from 'node:fs/promises';

export const DEFAULT_RUN_FILE = '/etc/otterflo/run/run.json';
/** The most model calls one prompt makes, when the run file doesn't say. */
export const DEFAULT_MAX_STEPS = 50;

export interface RunModel {
  provider: string;
  id: string;
  /** The wire format: Anthropic Messages, or OpenAI Chat Completions. */
  api: 'anthropic' | 'openai';
  /** The model proxy's root plus /v1. */
  baseUrl: string;
  /** The run's proxy token. */
  apiKey: string;
  /** The model sees images (contracts/builtin-agent.md, "Run file"). False when the file doesn't say. */
  images: boolean;
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  name: string;
}

/** The paths a helper may change, as workspace paths (contracts/agent-swarms.md, "Scope"). */
export interface HelperScope {
  write: string[];
  /** Files several helpers change, only through write_file with baseVersion. */
  shared: string[];
}

/**
 * The run's part in runs that start runs (contracts/agent-swarms.md, "Runner protocol"): a lead (a
 * run that may start helpers, or did), or a helper, with who leads it and what it may change.
 */
export interface SwarmPart {
  role: 'lead' | 'helper';
  depth: number;
  /** The run has the helper tools: start_helpers and the rest. */
  canStartHelpers: boolean;
  helper: { leadAgent: string; scope: HelperScope } | null;
}

/**
 * `fix`: repairing one file that reads as broken, for the person who asked (contracts/agent-runs.md,
 * "Fix with agent"). It has no chat and no task.
 */
export type RunKind = 'chat' | 'task' | 'fix';
const RUN_KINDS: readonly string[] = ['chat', 'task', 'fix'];

export interface RunFile {
  version: 1;
  /**
   * `posts`: the run talks to people with post_message, and its own text is its session
   * (contracts/agent-runs.md, "Posts and the session"). False when the run file doesn't say.
   */
  run: { id: string; kind: RunKind; taskId: string | null; agent: { name: string }; posts: boolean };
  history: HistoryMessage[];
  person: { name: string };
  workspace: { name: string };
  model: RunModel;
  mcpToolTimeoutMs: number;
  maxSteps: number;
  /**
   * The workspace's guide for this run: the instruction sections of the run's AGENTS.md (the
   * workspace's, its teams', its person's own), as the API compiled them at the run's start, or
   * null (contracts/builtin-agent.md, "Run file").
   */
  guide: string | null;
  /** The inline workspace map for the run's person (contracts/workspace-map.md), or null. */
  workspaceMap: string | null;
  /** A lead's or a helper's part, or null: a run that neither leads nor helps. */
  swarm: SwarmPart | null;
  /** How hard the model works, or null when the run file doesn't say (an API from before effort). */
  effort: Effort | null;
  /**
   * Auto's routing table, as the API sent it, or null: the run uses `model` (contracts/builtin-agent.md,
   * "Run file"). The router (./routing) reads it; this file only keeps it.
   */
  routing: Record<string, unknown> | null;
  /** The run's sandbox, or null: a runner from before it, and the agent has only the workspace's tools. */
  sandbox: RunSandbox | null;
}

/** How hard the run's model works (contracts/builtin-agent.md, "Run file"). */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/**
 * The run's sandbox, as the runner made it (contracts/builtin-agent.md, "Run file"): the agent's
 * working folder, what it holds and whether it is saved, and a scratch folder of its own for
 * throwaway scripts and data.
 */
export interface RunSandbox {
  /** The working folder. */
  workspace: string;
  scratch: string;
  /**
   * What the working folder holds: `full`, the workspace view, every file the run can open at its
   * workspace path under the view's top; `folder`, a copy of the run's folder; `none`, no
   * workspace files. `none` when the run file doesn't say.
   */
  view: 'full' | 'folder' | 'none';
  /**
   * `folder`: what the agent writes in its working folder is saved to the workspace (through the
   * view as it writes; from a copy when the run ends). `none`: nothing there is saved, and a file
   * for people is saved with save_file. `none` when the run file doesn't say.
   */
  saved: 'folder' | 'none';
  /** The working folder's workspace path (`folder`), or null: a chat's, or one the run file doesn't name. */
  folder: string | null;
  /** The run's repo checkouts in the sandbox, as a coding agent gets them; empty without any. */
  repos: RunRepo[];
}

/** What the run's `git_push` rule lets the agent's pushes do (contracts/builtin-agent.md, "Run file"). */
export type PushRule = 'allowed' | 'ask' | 'off';

/**
 * One repo checkout of the run (contracts/builtin-agent.md, "Run file", `sandbox.repos`): where it
 * is in the sandbox, the conversation's branch its work goes on and the base it starts from, and
 * how pushes go. Git owns the files there.
 */
export interface RunRepo {
  /** The checkout's folder in the sandbox, absolute. */
  path: string;
  /** owner/name. */
  repo: string;
  branch: string;
  base: string;
  /** False: the checkout starts detached at `base`, and the branch is made at the first edit or commit. */
  branchMade: boolean;
  /** Only the top-level files are checked out (a huge repo). */
  sparse: boolean;
  pushRule: PushRule;
}

/** A run file that can't be used; its message says why, plainly. */
export class RunFileError extends Error {}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

/** An absolute sandbox path without `..`, or null. */
const sandboxPath = (value: unknown): string | null => {
  const path = text(value);
  if (!path || !path.startsWith('/') || /[\0\n\r]/.test(path) || path.split('/').includes('..')) return null;
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
};

/** A workspace folder's path, `/Team/Project`, without a trailing `/`, or null. */
const folderPath = (value: unknown): string | null => {
  const path = text(value)?.trim();
  if (!path || /[\0\n\r]/.test(path) || path.split('/').includes('..')) return null;
  const trimmed = path.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}` : null;
};

const PUSH_RULES: readonly string[] = ['allowed', 'ask', 'off'];

/** A repo name, branch or base as git and GitHub spell them: one line, no spaces. */
const gitName = (value: unknown): string | null => {
  const name = text(value)?.trim();
  return name && !/[\s\0]/.test(name) ? name : null;
};

/** The sandbox's `repos`: each entry with a usable path, repo and branch; the rest are left out. */
function reposOf(value: unknown): RunRepo[] {
  if (!Array.isArray(value)) return [];
  const repos: RunRepo[] = [];
  for (const item of value) {
    const entry = object(item);
    const path = sandboxPath(entry?.path);
    const repo = gitName(entry?.repo);
    const branch = gitName(entry?.branch);
    if (!entry || !path || !repo || !branch) continue;
    repos.push({
      path,
      repo,
      branch,
      base: gitName(entry.base) ?? 'main',
      branchMade: entry.branchMade !== false,
      sparse: entry.sparse === true,
      pushRule: PUSH_RULES.includes(entry.pushRule as string) ? (entry.pushRule as PushRule) : 'allowed',
    });
  }
  return repos;
}

/** The run file's `sandbox`, or null when it has none it can use. `folder` is the run file's own. */
function sandboxOf(value: unknown, folder: unknown): RunSandbox | null {
  const sandbox = object(value);
  const workspace = sandboxPath(sandbox?.workspace);
  const scratch = sandboxPath(sandbox?.scratch);
  if (!workspace || !scratch) return null;
  const view = sandbox?.view === 'full' || sandbox?.view === 'folder' ? sandbox.view : 'none';
  // Saved only when the runner says so: otherwise files for people go through save_file.
  const saved = sandbox?.saved === 'folder' && view !== 'none' ? 'folder' : 'none';
  return { workspace, scratch, view, saved, folder: folderPath(folder), repos: reposOf(sandbox?.repos) };
}

const paths = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string' && path.startsWith('/')) : [];

/** The run file's `swarm`, or null when it has none it can use. */
function swarmOf(value: unknown): SwarmPart | null {
  const swarm = object(value);
  if (!swarm || (swarm.role !== 'lead' && swarm.role !== 'helper')) return null;
  const helper = object(swarm.helper);
  const scope = object(helper?.scope);
  const depth = Number(swarm.depth);
  return {
    role: swarm.role,
    depth: Number.isInteger(depth) && depth >= 0 ? depth : 0,
    canStartHelpers: swarm.canStartHelpers === true,
    helper:
      swarm.role === 'helper' && helper
        ? { leadAgent: text(helper.leadAgent) ?? 'your lead', scope: { write: paths(scope?.write), shared: paths(scope?.shared) } }
        : null,
  };
}

/** Reads and checks the run file. Throws RunFileError. Never puts the file's contents in a message. */
export async function readRunFile(path: string): Promise<RunFile> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new RunFileError(code === 'ENOENT' ? `there is no ${path}.` : `${path} can't be read (${code ?? 'unknown error'}).`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RunFileError(`${path} is not JSON.`);
  }
  return parseRunFile(parsed);
}

export function parseRunFile(parsed: unknown): RunFile {
  const file = object(parsed);
  if (!file) throw new RunFileError('it is not a JSON object.');
  if (file.version !== 1) throw new RunFileError(`it has version ${JSON.stringify(file.version ?? null)}; this agent reads version 1.`);
  const run = object(file.run);
  const agent = object(run?.agent);
  const model = object(file.model);
  const missing = (what: string): never => {
    throw new RunFileError(`it has no ${what}.`);
  };
  if (!run || !text(run.id)) missing('run');
  if (!RUN_KINDS.includes(run!.kind as string)) missing('run kind');
  if (!model) missing('model');
  const api = model!.api;
  if (api !== 'anthropic' && api !== 'openai') throw new RunFileError(`its model api is ${JSON.stringify(api ?? null)}; it must be "anthropic" or "openai".`);
  for (const key of ['provider', 'id', 'baseUrl', 'apiKey']) if (!text(model![key])) missing(`model ${key}`);
  const history = Array.isArray(file.history) ? file.history : [];
  const timeout = Number(file.mcpToolTimeoutMs);
  const maxSteps = Number(file.maxSteps);
  return {
    version: 1,
    run: {
      id: String(run!.id),
      kind: run!.kind as RunKind,
      taskId: text(run!.taskId),
      agent: { name: text(agent?.name) ?? 'Otterflo' },
      // A fix run has nobody to post to.
      posts: run!.posts === true && run!.kind !== 'fix',
    },
    history: history
      .map((item) => object(item))
      .filter((item): item is Record<string, unknown> => !!item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
      .map((item) => ({ role: item.role as 'user' | 'assistant', content: item.content as string, name: typeof item.name === 'string' ? item.name : '' })),
    person: { name: text(object(file.person)?.name) ?? 'the person who started this run' },
    workspace: { name: text(object(file.workspace)?.name) ?? 'Otterflo' },
    model: {
      provider: String(model!.provider),
      id: String(model!.id),
      api,
      baseUrl: String(model!.baseUrl),
      apiKey: String(model!.apiKey),
      images: model!.images === true,
    },
    mcpToolTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 360_000,
    maxSteps: Number.isInteger(maxSteps) && maxSteps > 0 ? maxSteps : DEFAULT_MAX_STEPS,
    // A runner from before it sends none: the run has no guide, as before.
    guide: text(file.guide),
    workspaceMap: text(file.workspaceMap),
    swarm: swarmOf(file.swarm),
    effort: EFFORTS.includes(file.effort as Effort) ? (file.effort as Effort) : null,
    routing: object(file.routing),
    sandbox: sandboxOf(file.sandbox, file.folder),
  };
}
