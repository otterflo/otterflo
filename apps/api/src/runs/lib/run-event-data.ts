// Checks and trims what the worker sends in events, before the API stores or acts on it.
import { isUuid } from '../../common/lib/ids.js';
import type { RunUsage } from './run-types.js';

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : null;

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
  const paths = value.filter((path): path is string => typeof path === 'string' && path.startsWith('/') && path.length <= 4096);
  return [...new Set(paths)].slice(0, 500);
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
}

const MAX_INPUT_BYTES = 64 * 1024;

export function cleanApproval(value: unknown): RequestedApproval | null {
  const approval = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const tool = text(approval.tool, 100);
  if (!isUuid(approval.id) || !tool) return null;
  let input = approval.input && typeof approval.input === 'object' && !Array.isArray(approval.input) ? (approval.input as Record<string, unknown>) : {};
  if (JSON.stringify(input).length > MAX_INPUT_BYTES) input = { note: 'The input was too large to show.' };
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
  };
}
