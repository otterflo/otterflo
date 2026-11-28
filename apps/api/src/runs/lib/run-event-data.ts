// Checks and trims what the runner sends in events, before the API stores or acts on it. Text is
// cut by characters, never in the middle of one, and loses NUL: Postgres refuses NUL and half
// an emoji, and one such event used to stop event storage for every run.
import { clipText, safeJson, safeText } from '../../common/lib/safe-text.js';
import { isUuid } from '../../common/lib/ids.js';
import type { PersonRef, RunUsage } from './run-types.js';

const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? clipText(value, max) : null);

const count = (value: unknown): number => (Number.isFinite(value) && (value as number) >= 0 ? Math.floor(value as number) : 0);

export function cleanUsage(value: unknown): RunUsage {
  const usage = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const cost = usage.costCents;
  return {
    inputTokens: count(usage.inputTokens),
    outputTokens: count(usage.outputTokens),
    costCents: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? Math.round(cost * 10_000) / 10_000 : null,
  };
}

export function cleanChangedFiles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const paths = value
    .filter((path): path is string => typeof path === 'string' && path.startsWith('/') && path.length <= 4096)
    .map((path) => safeText(path));
  return [...new Set(paths)].slice(0, 500);
}

/** At most this many share roots in one `view.roots`. */
export const MAX_VIEW_ROOTS = 500;

/**
 * `view.roots`' share root ids (contracts/agent-runs.md, "Events"): distinct UUIDs, at most
 * MAX_VIEW_ROOTS; null when there are none, or the list isn't one. They only ever hide more.
 */
export function cleanViewRoots(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const roots = [...new Set(value.filter((root): root is string => isUuid(root)).map((root) => root.toLowerCase()))];
  return roots.length ? roots.slice(0, MAX_VIEW_ROOTS) : null;
}

export function cleanSummary(value: unknown): string | null {
  return text(value, 2000)?.trim() || null;
}

export const cleanError = (value: unknown): string =>
  text(typeof value === 'string' ? value : (value as { message?: unknown } | null)?.message, 2000)?.trim() ||
  'The run failed.';

export function cleanDelta(value: unknown): string | null {
  return text(value, 64 * 1024);
}

export function cleanMessageText(value: unknown): string | null {
  return text(value, 200 * 1024);
}

/** A person named in an event (`by`): `{ userId, name }`, or null. */
export function cleanPerson(value: unknown): PersonRef | null {
  const person = (value && typeof value === 'object' ? value : null) as Record<string, unknown> | null;
  const userId = text(person?.userId, 200);
  if (!userId) return null;
  return { userId, name: text(person?.name, 200) ?? '' };
}

export interface StepStarted {
  stepId: string;
  tool: { name: string; server: string };
  title: string;
}

export function cleanStepStarted(data: Record<string, unknown>): StepStarted | null {
  const stepId = text(data.stepId, 200);
  const tool = (data.tool && typeof data.tool === 'object' ? data.tool : {}) as Record<string, unknown>;
  const name = text(tool.name, 100);
  if (!stepId || !name) return null;
  return { stepId, tool: { name, server: text(tool.server, 100) ?? 'otterflo' }, title: text(data.title, 200) ?? name };
}

export interface StepFinished {
  stepId: string;
  status: 'ok' | 'error' | 'denied';
  summary: string;
}

export function cleanStepFinished(data: Record<string, unknown>): StepFinished | null {
  const stepId = text(data.stepId, 200);
  const status = data.status === 'error' || data.status === 'denied' ? data.status : data.status === 'ok' ? 'ok' : null;
  if (!stepId || !status) return null;
  return { stepId, status, summary: text(data.summary, 500) ?? '' };
}

export interface RequestedApproval {
  id: string;
  tool: string;
  title: string;
  details: string;
  input: Record<string, unknown>;
  /** `mcp`: the MCP server holds the agent's tool call until `expiresAt`. */
  source: 'worker' | 'mcp';
  /** When the card expires if nobody answers: calls the MCP server holds, and coding agents' own asks. */
  expiresAt: Date | null;
  /** A write to an app account: its account, API and preview (contracts/plugins.md, "Approval cards for writes"). */
  plugin: Record<string, unknown> | null;
}

const MAX_INPUT_BYTES = 64 * 1024;

export function cleanApproval(value: unknown): RequestedApproval | null {
  const approval = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const tool = text(approval.tool, 100);
  if (!isUuid(approval.id) || !tool) return null;
  let input = safeJson(
    approval.input && typeof approval.input === 'object' && !Array.isArray(approval.input) ? (approval.input as Record<string, unknown>) : {},
  );
  if (JSON.stringify(input).length > MAX_INPUT_BYTES) input = { note: 'The input was too large to show.', inputTruncated: true };
  const source = approval.source === 'mcp' ? 'mcp' : 'worker';
  const expires = typeof approval.expiresAt === 'string' ? new Date(approval.expiresAt) : null;
  return {
    id: approval.id,
    tool,
    title: text(approval.title, 200) || tool,
    details: text(approval.details, 500) || `The agent wants to use ${tool}.`,
    input,
    source,
    expiresAt: expires && !Number.isNaN(expires.getTime()) ? expires : null,
    plugin: cleanPlugin(approval.plugin),
  };
}

/** A plugin card's data: an object, as JSON, at most 128 KiB (its preview holds the text that goes out). */
function cleanPlugin(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const plugin = safeJson(value as Record<string, unknown>);
  return JSON.stringify(plugin).length > 2 * MAX_INPUT_BYTES ? null : plugin;
}
