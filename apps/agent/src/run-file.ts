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
  /** The inline workspace map for the run's person (contracts/workspace-map.md), or null. */
  workspaceMap: string | null;
}

/** A run file that can't be used; its message says why, plainly. */
export class RunFileError extends Error {}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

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
    workspaceMap: text(file.workspaceMap),
  };
}
