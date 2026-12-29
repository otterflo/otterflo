// A custom plugin's tools (contracts: custom plugins, "Tools"): what one is as the API keeps it,
// its fingerprint, the rule it starts with, what kind of change it is, and how a listing from a
// connection changes what is kept. Framework-free.
import { createHash } from 'node:crypto';
import { looserRule } from '../../auth/lib/looser.js';
import { applyPolicy, policyOf, type PolicyTools, type ToolPolicy } from '../../plugin-policy/lib/policy.js';
import { isPluginRule, type PluginRule } from '../../plugins/lib/abilities.js';
import { type RuleChange, ruleMoved, type RuleThen } from '../../plugins/lib/rule-log.js';
import { checkTool } from './poisoning.js';

export const TOOL_STATES = ['active', 'pending_new', 'pending_changed', 'suspicious'] as const;
export type ToolState = (typeof TOOL_STATES)[number];

export const SEEN_BY = ['all', 'some'] as const;
export type SeenBy = (typeof SEEN_BY)[number];

/** A tool as a server lists it (MCP's `tools/list`), cut to what the API keeps. */
export interface ListedTool {
  name: string;
  title: string | null;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** A tool as the API keeps it (`mcp_server_tools`). */
export interface KeptTool extends ListedTool {
  hash: string;
  state: ToolState;
  seenBy: SeenBy;
  /** A rule someone set; null: its starting rule. */
  rule: PluginRule | null;
}

/** What kind of change a call of the tool is: the words on its row ("Reads", "Changes", "Deletes"). */
export type ToolKind = 'read' | 'change' | 'delete';

const MAX_NAME = 128;
const MAX_DESCRIPTION = 8_000;
const MAX_SCHEMA_BYTES = 64 * 1024;
/** Tools one server may list; past it the rest are left out. */
export const MAX_TOOLS = 300;

/** A tool's name as MCP allows it: 1 to 128 letters, digits, `_`, `-`, `.` and `/`. */
export const TOOL_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$/;

/**
 * Names that no rule can be set for, "constructor" and "toString" among them: a request gives its
 * rules by tool name, and these keys are taken out of every request before anything reads it. The
 * save would be answered as done, with the tool as open as before.
 */
const takesNoRule = (name: string): boolean => name === 'prototype' || name in {};

/** JSON with its keys sorted at every level, so the same tool hashes the same however a server orders it. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** A tool's fingerprint: its name, description, input schema and annotations. A change to any of them is a change to review. */
export function toolHash(tool: Pick<ListedTool, 'name' | 'description' | 'inputSchema' | 'annotations'>): string {
  return createHash('sha256')
    .update(canonicalJson({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations }))
    .digest('hex');
}

const bool = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);

/** A listed tool, checked and cut to size; null for one without a usable name, or with one nobody could turn off. */
export function listedTool(raw: unknown): ListedTool | null {
  if (!raw || typeof raw !== 'object') return null;
  const tool = raw as Record<string, unknown>;
  const name = typeof tool.name === 'string' ? tool.name : '';
  if (!TOOL_NAME.test(name) || name.length > MAX_NAME || takesNoRule(name)) return null;
  const rawAnnotations = (tool.annotations && typeof tool.annotations === 'object' ? tool.annotations : {}) as Record<string, unknown>;
  const annotations: ToolAnnotations = {};
  if (typeof rawAnnotations.title === 'string') annotations.title = rawAnnotations.title.slice(0, 200);
  for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
    const value = bool(rawAnnotations[key]);
    if (value !== undefined) annotations[key] = value;
  }
  let inputSchema = (tool.inputSchema && typeof tool.inputSchema === 'object' && !Array.isArray(tool.inputSchema) ? tool.inputSchema : { type: 'object' }) as Record<string, unknown>;
  if (JSON.stringify(inputSchema).length > MAX_SCHEMA_BYTES) inputSchema = { type: 'object', description: 'This tool’s input schema is too large to keep.' };
  const title = typeof tool.title === 'string' && tool.title.trim() ? tool.title.trim().slice(0, 200) : (annotations.title?.trim() || null);
  return {
    name,
    title,
    description: typeof tool.description === 'string' ? tool.description.slice(0, MAX_DESCRIPTION) : '',
    inputSchema,
    annotations,
  };
}

/** A whole listing: usable tools, each name once (the first), at most MAX_TOOLS. */
export function listedTools(raw: readonly unknown[]): ListedTool[] {
  const out = new Map<string, ListedTool>();
  for (const one of raw) {
    const tool = listedTool(one);
    if (tool && !out.has(tool.name)) out.set(tool.name, tool);
    if (out.size >= MAX_TOOLS) break;
  }
  return [...out.values()];
}

/** What a call of the tool is: a read when it says it only reads, a delete when it says it destroys, else a change. */
export function toolKind(annotations: ToolAnnotations | null | undefined): ToolKind {
  if (annotations?.readOnlyHint === true) return 'read';
  if (annotations?.destructiveHint === true) return 'delete';
  return 'change';
}

/**
 * The rule a tool starts with, with none set: a read runs, a tool that says it destroys asks
 * first, any other change runs (auto by default). MCP's own default for `destructiveHint` (true)
 * isn't applied: only a tool that says so asks.
 */
export function startingRule(annotations: ToolAnnotations | null | undefined): PluginRule {
  return toolKind(annotations) === 'delete' ? 'ask' : 'allowed';
}

/** The rule a call meets, before the workspace's policy and the caller's mode: Off while the tool waits for a review. */
export function toolRule(tool: Pick<KeptTool, 'state' | 'rule' | 'annotations'>): PluginRule {
  if (tool.state !== 'active') return 'off';
  return tool.rule && isPluginRule(tool.rule) ? tool.rule : startingRule(tool.annotations);
}

/**
 * The rule a call meets under the workspace's lock or floor. Off while the tool waits for a review,
 * whatever a lock says: that one is for the tool someone has read.
 */
export const ruleUnder = (tool: { state: ToolState; rule: PluginRule }, policy: ToolPolicy | null): PluginRule => (tool.state === 'active' ? applyPolicy(tool.rule, policy) : 'off');

type Ruled = Parameters<typeof toolRule>[0];

/** Whether a change lets agents do more with a tool: by the rule a call meets, and by the rule waiting behind a review. */
export const looserTool = (before: Ruled, after: Ruled): boolean =>
  looserRule(toolRule(before), toolRule(after)) || looserRule(toolRule({ ...before, state: 'active' }), toolRule({ ...after, state: 'active' }));

type NamedTool = Ruled & Pick<KeptTool, 'name' | 'title'>;

/**
 * What changed for agents in a plugin's tools (contracts/plugins.md, "What changed"), in the tools'
 * order, under the workspace's locks and floors before and after. A tool that waits for a review is
 * Off whatever they say. One that came or went is no change of a rule.
 */
export function toolRuleChanges(before: readonly NamedTool[], after: readonly NamedTool[], policy: { before: PolicyTools; after: PolicyTools }): RuleChange[] {
  const then = (tool: NamedTool, tools: PolicyTools): RuleThen => {
    const own = toolRule(tool);
    return { own, held: ruleUnder({ state: tool.state, rule: own }, policyOf(tools, tool.name)) };
  };
  const had = new Map(before.map((tool) => [tool.name, tool]));
  return after.flatMap((tool) => {
    const was = had.get(tool.name);
    const moved = was ? ruleMoved(then(was, policy.before), then(tool, policy.after)) : null;
    return moved ? [{ ability: null, api: tool.name, label: tool.title || tool.name, ...moved }] : [];
  });
}

/** Whether a tool is held for a review: new, changed or suspicious. */
export const awaitsReview = (state: ToolState): boolean => state !== 'active';

export interface ToolChange {
  name: string;
  tool: ListedTool;
  hash: string;
  /** Insert: a tool not kept before. Update: a kept one whose definition changed. Same: nothing changed. */
  change: 'insert' | 'update' | 'same';
  state: ToolState;
  warning: string | null;
}

/**
 * What one listing does to the kept tools. `trusted`: the listing the person adding the server
 * saw, or one before any tool was kept: new tools start active. Otherwise a tool seen for the
 * first time is `pending_new` and one whose fingerprint changed `pending_changed`. A tool whose
 * description reads like instructions is `suspicious` either way, unless it is unchanged since a
 * person reviewed it. Unchanged tools keep their state.
 */
export function planListing(kept: ReadonlyMap<string, Pick<KeptTool, 'hash' | 'state'>>, listed: readonly ListedTool[], trusted: boolean): ToolChange[] {
  return listed.map((tool) => {
    const hash = toolHash(tool);
    const verdict = checkTool(tool);
    const before = kept.get(tool.name);
    if (before && before.hash === hash) return { name: tool.name, tool, hash, change: 'same', state: before.state, warning: verdict.warning };
    const state: ToolState = verdict.suspicious ? 'suspicious' : before ? 'pending_changed' : trusted ? 'active' : 'pending_new';
    return { name: tool.name, tool, hash, change: before ? 'update' : 'insert', state, warning: verdict.warning };
  });
}
