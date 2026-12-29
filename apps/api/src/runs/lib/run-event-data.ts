// Checks and trims what the runner sends in events, before the API stores or acts on it. Text is
// cut by characters, never in the middle of one, and loses NUL: Postgres refuses NUL and half
// an emoji, and one such event used to stop event storage for every run.
import { MAX_INPUT_BYTES, redactInput } from '@otterflo/policy';
import type { ApprovalCard } from '../../approvals/entities/approval.entity.js';
import { clipText, safeJson, safeText } from '../../common/lib/safe-text.js';
import { isUuid } from '../../common/lib/ids.js';
import { keptCard } from '../../plugins/lib/card-size.js';
import { distinctUses, parseUseKey, type SourceUse } from '../../sharing/lib/source-uses.js';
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

/** At most this many branches in a moved run's `pushed` or `unpushed`. */
export const MAX_MOVED_BRANCHES = 50;

/** A branch a moved run pushed before it stopped (contracts/github.md, "Moving keeps the code"). */
export interface MovedPush {
  mountId: string;
  branch: string;
  sha: string;
}

/** A branch a moved run couldn't push: its changes stay where the run was. */
export interface MovedUnpushed {
  mountId: string;
  branch: string;
  reason: string;
}

const BRANCH = (value: unknown): string | null => (typeof value === 'string' && value.trim() && value.length <= 255 && !/[\0\s]/.test(value) ? value : null);

/**
 * `run.finished`'s `pushed: [{ mountId, branch, sha }]` after a move's stop: what the place pushed
 * of its conversation's branches. Entries that aren't well formed are left out; null when there is
 * no list.
 */
export function cleanPushed(value: unknown): MovedPush[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((item): MovedPush[] => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const branch = BRANCH(entry.branch);
      const sha = typeof entry.sha === 'string' && /^[0-9a-f]{40}$/i.test(entry.sha) ? entry.sha.toLowerCase() : null;
      return isUuid(entry.mountId) && branch && sha ? [{ mountId: (entry.mountId as string).toLowerCase(), branch, sha }] : [];
    })
    .slice(0, MAX_MOVED_BRANCHES);
}

/** `run.finished`'s `unpushed: [{ mountId, branch, reason }]` after a move's stop: what stayed where the run was. */
export function cleanUnpushed(value: unknown): MovedUnpushed[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((item): MovedUnpushed[] => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const branch = BRANCH(entry.branch);
      const reason = text(entry.reason, 300)?.trim() || 'It was not pushed.';
      return isUuid(entry.mountId) && branch ? [{ mountId: (entry.mountId as string).toLowerCase(), branch, reason }] : [];
    })
    .slice(0, MAX_MOVED_BRANCHES);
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

/** At most this many accounts in one `plugin.used`, and chats or looks at data sources in one `recall.used`. */
export const MAX_USED_AT_ONCE = 50;

/**
 * `recall.used`'s `sources` (contracts/agent-runs.md, "Events"): distinct looks at data sources, as
 * `run_roots.sources` keeps them, each with its levels, at most MAX_USED_AT_ONCE. They only ever hide more.
 */
export function cleanUsedSources(value: unknown): SourceUse[] {
  if (!Array.isArray(value)) return [];
  const uses = value.map((key) => (typeof key === 'string' ? parseUseKey(key) : null));
  return distinctUses(uses.filter((use): use is SourceUse => !!use && isUuid(use.sourceId) && /^[0-9a-f]{32}$/.test(use.levelsId))).slice(0, MAX_USED_AT_ONCE);
}

const inParts = <T>(list: readonly T[], most: number): T[][] => Array.from({ length: Math.ceil(list.length / most) }, (_, part) => list.slice(part * most, (part + 1) * most));

/**
 * The events that count what a message tells a run of as used (RunsService.tellOf). None holds more
 * than is kept of one, so nothing it tells of goes uncounted.
 */
export function toldEvents(roots: readonly string[], sources: readonly string[], accounts: readonly string[], chats: readonly string[] = []): Array<{ type: 'recall.used' | 'plugin.used'; data: Record<string, unknown> }> {
  return [
    ...inParts(roots, MAX_VIEW_ROOTS).map((part) => ({ type: 'recall.used' as const, data: { roots: part, chats: [] } })),
    ...inParts(sources, MAX_USED_AT_ONCE).map((part) => ({ type: 'recall.used' as const, data: { roots: [], sources: part, chats: [] } })),
    ...inParts(chats, MAX_USED_AT_ONCE).map((part) => ({ type: 'recall.used' as const, data: { roots: [], chats: part } })),
    ...inParts(accounts, MAX_USED_AT_ONCE).map((part) => ({ type: 'plugin.used' as const, data: { accounts: part } })),
  ];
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

/** At most this many items in a `plan.updated`. */
export const MAX_PLAN_ENTRIES = 100;
/** The longest plan item kept, in characters. */
export const MAX_PLAN_ENTRY_CHARS = 2000;

export type PlanEntryStatus = 'pending' | 'in_progress' | 'completed';

/** One item of the agent's plan (`plan.updated`). */
export interface PlanEntry {
  content: string;
  status: PlanEntryStatus;
}

/**
 * `plan.updated`'s `entries`, the agent's whole plan (contracts/agent-runs.md, "Events"): each
 * `{ content, status }`, without empty ones; a status other than `in_progress` or `completed`
 * counts as `pending`. At most MAX_PLAN_ENTRIES. Null when it isn't a list; an empty list is a
 * plan with nothing on it.
 */
export function cleanPlanEntries(value: unknown): PlanEntry[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((item): PlanEntry[] => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const content = text(entry.content, MAX_PLAN_ENTRY_CHARS)?.trim();
      if (!content) return [];
      const status: PlanEntryStatus = entry.status === 'in_progress' || entry.status === 'completed' ? entry.status : 'pending';
      return [{ content, status }];
    })
    .slice(0, MAX_PLAN_ENTRIES);
}

/** A `model.routed` event's data (contracts/model-routing.md, "In the run view"). */
export interface RoutedModel {
  model: { provider: string; id: string };
  thinking: string | null;
}

const MODEL_PART = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;
const THINKING = /^[a-z]{1,16}$/;

/**
 * A `model.routed` event's data: the model a run on Auto calls now, and its thinking level. Null
 * when the model isn't there or isn't a provider and model id; an odd level reads as none.
 */
export function cleanRouted(value: Record<string, unknown>): RoutedModel | null {
  const model = (value.model && typeof value.model === 'object' ? value.model : {}) as Record<string, unknown>;
  const provider = typeof model.provider === 'string' ? model.provider : '';
  const id = typeof model.id === 'string' ? model.id : '';
  if (!MODEL_PART.test(provider) || !MODEL_PART.test(id)) return null;
  const thinking = typeof value.thinking === 'string' && THINKING.test(value.thinking) ? value.thinking : null;
  return { model: { provider, id }, thinking };
}

/** At most this many paths on a step. */
export const MAX_STEP_PATHS = 64;
const MAX_PATH_CHARS = 4096;

/**
 * A step's `paths`: the workspace paths it acts on, for the run view to open. Each absolute,
 * without `.` or `..` parts, at most 4096 characters; distinct; at most MAX_STEP_PATHS. Others
 * are left out. Null when the runner sent no list (a runner from before them).
 */
export function cleanStepPaths(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const paths = value.filter(
    (path): path is string =>
      typeof path === 'string' &&
      path.startsWith('/') &&
      Array.from(path).length <= MAX_PATH_CHARS &&
      !/[\0\n\r]/.test(path) &&
      !path.split('/').some((part) => part === '.' || part === '..'),
  );
  return [...new Set(paths.map((path) => safeText(path)))].slice(0, MAX_STEP_PATHS);
}

/** A person named in an event (`by`): `{ userId, name }`, or null. */
export function cleanPerson(value: unknown): PersonRef | null {
  const person = (value && typeof value === 'object' ? value : null) as Record<string, unknown> | null;
  const userId = text(person?.userId, 200);
  if (!userId) return null;
  return { userId, name: text(person?.name, 200) ?? '' };
}

/**
 * The runner's `message.delivered` (contracts/agent-runs.md, "Messages while a run works"): the
 * agent got a person's message sent while it worked, `via` the ACP `_otterflo/steer` request it
 * answered `taken: true` (`steer`) or as its next prompt (`prompt`). Null when it isn't one.
 */
export function cleanMessageDelivered(data: Record<string, unknown>): { messageId: string; delivery: 'steer' | 'follow_up'; via: 'steer' | 'prompt' } | null {
  const messageId = typeof data.messageId === 'string' && isUuid(data.messageId) ? data.messageId.toLowerCase() : null;
  const delivery = data.delivery === 'steer' || data.delivery === 'follow_up' ? data.delivery : null;
  const via = data.via === 'steer' || data.via === 'prompt' ? data.via : null;
  return messageId && delivery && via ? { messageId, delivery, via } : null;
}

export interface StepStarted {
  stepId: string;
  tool: { name: string; server: string };
  title: string;
  /** The workspace paths it acts on (`cleanStepPaths`); left out when the runner sent none. */
  paths?: string[];
  /** The step it runs inside, such as a script's call (contracts/agent-runs.md, "Step events"); left out when none. */
  parentStepId?: string;
}

/** `{ paths }` when the event has a list of them, else nothing. */
const withPaths = (data: Record<string, unknown>): { paths?: string[] } => {
  const paths = cleanStepPaths(data.paths);
  return paths ? { paths } : {};
};

export function cleanStepStarted(data: Record<string, unknown>): StepStarted | null {
  const stepId = text(data.stepId, 200);
  const tool = (data.tool && typeof data.tool === 'object' ? data.tool : {}) as Record<string, unknown>;
  const name = text(tool.name, 100);
  if (!stepId || !name) return null;
  const parentStepId = text(data.parentStepId, 200);
  return {
    stepId,
    tool: { name, server: text(tool.server, 100) ?? 'otterflo' },
    title: text(data.title, 200) ?? name,
    ...withPaths(data),
    ...(parentStepId ? { parentStepId } : {}),
  };
}

export interface StepFinished {
  stepId: string;
  status: 'ok' | 'error' | 'denied';
  summary: string;
  /** The workspace paths it acted on, as known when it ended; left out when the runner sent none. */
  paths?: string[];
}

export function cleanStepFinished(data: Record<string, unknown>): StepFinished | null {
  const stepId = text(data.stepId, 200);
  const status = data.status === 'error' || data.status === 'denied' ? data.status : data.status === 'ok' ? 'ok' : null;
  if (!stepId || !status) return null;
  return { stepId, status, summary: text(data.summary, 500) ?? '', ...withPaths(data) };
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
  /**
   * What the card carries beside its input: a start card's `start`, a decision card's key
   * (contracts/agent-swarms.md, "Approvals", "Asking the person"). The MCP server's cards only.
   */
  card: ApprovalCard | null;
}

export function cleanApproval(value: unknown): RequestedApproval | null {
  const approval = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const tool = text(approval.tool, 100);
  if (!isUuid(approval.id) || !tool) return null;
  // Redacted again on its way in, whatever sent it (a runner, the Mac app, a person's own runner,
  // the MCP server): secret-named keys' values removed, at most 64 KiB, flagged when cut, as every
  // card's input is (packages/policy). What already follows the rule comes through unchanged.
  const input = redactInput(approval.input);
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
    // The API writes it; a runner's card (`worker`) never carries one.
    card: source === 'mcp' ? cleanCard(approval.card) : null,
  };
}

const CARD_KINDS = ['start', 'ask_person', 'ask_to_merge', 'plan', 'routine'];

/** A card's data: an object with a known `kind`, as JSON, at most 128 KiB. */
function cleanCard(value: unknown): ApprovalCard | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const card = safeJson(value as Record<string, unknown>);
  if (!CARD_KINDS.includes(String(card.kind))) return null;
  return JSON.stringify(card).length > 2 * MAX_INPUT_BYTES ? null : (card as unknown as ApprovalCard);
}

/** A plugin card's data: an object, as JSON, no bigger than a card may be (plugins/lib/card-size.ts). */
function cleanPlugin(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return keptCard(safeJson(value as Record<string, unknown>));
}

/**
 * An event's data as `run_event_failures` keeps it when the event couldn't be stored, with the
 * tool input it carries (an approval's, a step's) redacted as a card's is. Null when it carries
 * none, so the entry is kept as it came.
 */
export function redactedEventData(type: string, data: Record<string, unknown>): Record<string, unknown> | null {
  const approval = data.approval;
  if (type === 'approval.requested' && approval && typeof approval === 'object' && !Array.isArray(approval)) {
    return { ...data, approval: { ...(approval as Record<string, unknown>), input: redactInput((approval as Record<string, unknown>).input) } };
  }
  if (type === 'step.started' && Object.hasOwn(data, 'input')) return { ...data, input: redactInput(data.input) };
  return null;
}
