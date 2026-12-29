// A local session on the MCP server (contracts/agents-anywhere.md, "A local session is the
// person's"): an agent signed in with OAuth, or a client with a workspace API key, outside any run.
// Its calls follow the person's rules; an Ask makes a card, held for as long as the client waits.
import { createHash } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { apiBase } from '../../agent-connections/lib/mcp-resources.js';

/** How long a local session's card waits before it expires, in seconds. */
export const LOCAL_CARD_SECONDS = 600;
/** After two cards of one session expire in a row, its asks answer at once for this long. */
export const NOBODY_ANSWERING_SECONDS = 900;
/** A held call sends progress this often when the client sent a `progressToken`. */
export const PROGRESS_EVERY_MS = 15_000;
/** How long a key's or an unknown client's call is held: Codex and Zed give up after 60 seconds by default. */
export const UNKNOWN_CLIENT_HOLD_SECONDS = 50;

/**
 * Each agent's tool timeout as Otterflo's pointer file sets it ("The pointer files"), in seconds.
 * An agent not listed keeps its own default, unknown here, so it is held as an unknown client.
 */
export const AGENT_TOOL_TIMEOUT_SECONDS: Readonly<Record<string, number>> = {
  'claude-code': 600,
  codex: 600,
  'gemini-cli': 600,
  opencode: 600,
  antigravity: 600,
  'grok-build': 6000,
};

/**
 * How long a local session's call is held for its card: the shorter of MCP_APPROVAL_TIMEOUT_SECONDS
 * and the client's tool timeout less 10 seconds; 50 seconds for a key or a client the registry
 * doesn't give a timeout for.
 */
export function localHoldSeconds(agentId: string | null, viaKey: boolean, maxSeconds: number): number {
  const timeout = !viaKey && agentId ? AGENT_TOOL_TIMEOUT_SECONDS[agentId] : undefined;
  const client = timeout ? timeout - 10 : UNKNOWN_CLIENT_HOLD_SECONDS;
  return Math.max(1, Math.min(maxSeconds, client));
}

/** "Claude Code on Alex's Mac", or the agent alone. */
export function agentLabel(agent: { name: string; device: string | null }): string {
  return agent.device ? `${agent.name} on ${agent.device}` : agent.name;
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

/** The answer when the hold ends unanswered: not an error, so the agent waits with check_approval. */
export function waitingResult(input: { approvalId: string; person: string; tool: string; expiresAt: Date; now?: number }): CallToolResult {
  const minutes = Math.max(1, Math.round((input.expiresAt.getTime() - (input.now ?? Date.now())) / 60_000));
  return json({
    status: 'waiting',
    approvalId: input.approvalId,
    message:
      `${input.person} hasn't answered yet. The card waits in their Inbox for ${minutes} minute${minutes === 1 ? '' : 's'}. ` +
      `Call check_approval with this approvalId to wait for the answer; don't call ${input.tool} again.`,
  });
}

const toolError = (text: string, approval?: 'denied' | 'expired'): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text }],
  ...(approval ? { _meta: { otterflo: { approval } } } : {}),
});

export function deniedResult(tool: string, message: string | null): CallToolResult {
  return toolError(
    message
      ? `The person you work for said no to ${tool}: ${message} Don't try it again; carry on without it.`
      : `The person you work for said no to ${tool}. Don't try it again; carry on without it.`,
    'denied',
  );
}

export function expiredResult(tool: string): CallToolResult {
  return toolError(`Nobody answered the approval for ${tool} within ${LOCAL_CARD_SECONDS / 60} minutes, so it did not run.`, 'expired');
}

/** A card another of the session's took the place of (contracts/plugins.md, "Changing a card that waits"). */
export function replacedResult(by: string): CallToolResult {
  return toolError(`Your newer card took this one's place, so it did not go out. Call check_approval with ${by} instead.`);
}

export function nobodyAnsweringResult(label: string, tool: string): CallToolResult {
  return toolError(`Nobody is answering approvals for ${label} right now, so ${tool} did not run.`);
}

/** A hash of a call, so an answer lets exactly that call through (`requestState`, a card's call). */
export function callDigest(tool: string, args: Record<string, unknown>): string {
  return createHash('sha256').update(stableJson({ tool, args })).digest('base64url');
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The form a 2026-07-28 client draws for a card it may answer in the terminal ("Asking"). */
export const DECISION_SCHEMA = {
  type: 'object',
  properties: {
    decision: {
      type: 'string',
      title: 'Decision',
      enum: ['allow_once', 'always_allow', 'deny'],
      enumNames: ['Allow once', 'Always allow', 'Deny'],
    },
    note: { type: 'string', title: 'Note', description: 'Why, for a Deny (optional).' },
  },
  required: ['decision'],
} as const;

export type TerminalDecision = 'allow_once' | 'always_allow' | 'deny';

/** A form answer as a card's decision: `decline` and `cancel` deny. Null for an answer that isn't one. */
export function decisionFrom(answer: { action?: unknown; content?: unknown } | null | undefined): { decision: TerminalDecision; note: string | null } | null {
  if (!answer) return null;
  if (answer.action === 'decline' || answer.action === 'cancel') return { decision: 'deny', note: null };
  if (answer.action !== 'accept') return null;
  const content = (answer.content ?? {}) as { decision?: unknown; note?: unknown };
  const decision = content.decision;
  if (decision !== 'allow_once' && decision !== 'always_allow' && decision !== 'deny') return null;
  const note = typeof content.note === 'string' && content.note.trim() ? content.note.trim().slice(0, 2000) : null;
  return { decision, note };
}

/** What a 2026-07-28 request says about its client (`_meta`): who it is and what it can draw. */
export interface ClientMeta {
  info: { name?: string; title?: string; version?: string } | null;
  form: boolean;
  url: boolean;
}

export function clientMetaOf(body: unknown): ClientMeta {
  const meta =
    body && typeof body === 'object' && !Array.isArray(body)
      ? ((body as { params?: { _meta?: Record<string, unknown> } }).params?._meta ?? {})
      : {};
  const rawInfo = meta['io.modelcontextprotocol/clientInfo'];
  const pick = (field: string) => {
    const value = rawInfo && typeof rawInfo === 'object' ? (rawInfo as Record<string, unknown>)[field] : undefined;
    return typeof value === 'string' ? value.slice(0, 200) : undefined;
  };
  const caps = meta['io.modelcontextprotocol/clientCapabilities'];
  const elicitation = caps && typeof caps === 'object' ? (caps as { elicitation?: unknown }).elicitation : undefined;
  const has = (mode: string) => !!elicitation && typeof elicitation === 'object' && mode in (elicitation as object);
  return {
    info: rawInfo && typeof rawInfo === 'object' ? { name: pick('name'), title: pick('title'), version: pick('version') } : null,
    form: has('form'),
    url: has('url'),
  };
}

/** The protected resource metadata for an MCP address (contracts/agents-anywhere.md, "Discovery"). */
export function resourceMetadataUrl(apiPublicUrl: string, workspaceId: string | null): string {
  return `${apiBase(apiPublicUrl)}/.well-known/oauth-protected-resource/mcp${workspaceId ? `/w/${workspaceId.toLowerCase()}` : ''}`;
}

/** The `401`'s challenge: where to find the authorization server, and `invalid_token` for a token that no longer works. */
export function bearerChallenge(resourceMetadata: string, invalidToken: boolean): string {
  return `Bearer realm="otterflo", resource_metadata="${resourceMetadata}", scope="workspace"${invalidToken ? ', error="invalid_token"' : ''}`;
}

export const SIGN_IN_MESSAGE = 'Sign in to Otterflo from your agent, or send a workspace API key: Authorization: Bearer ofk_…';
