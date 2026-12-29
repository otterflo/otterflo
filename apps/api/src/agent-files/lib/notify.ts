// Keeping generated files current (contracts/agents-anywhere.md, "Keeping them current"): who a
// change touches, the generations kept per person and workspace in Redis, and the event that
// tells a person's devices to rebuild. Framework-free.

/** Why a person's files changed, as the `agent-files` event's `reasons` say. */
export const AGENT_FILES_REASONS = [
  'member_role',
  'member_removed',
  'team_created',
  'team_changed',
  'team_member_added',
  'team_member_removed',
  'team_instructions',
  'source_added',
  'source_changed',
  'source_removed',
  'source_rules',
  'plugin_connected',
  'plugin_changed',
  'plugin_disconnected',
  'repo_mounted',
  'repo_unmounted',
  'github_linked',
  'github_removed',
  'secret_added',
  'secret_changed',
  'secret_removed',
  'tool_rules',
  'agent_settings',
  'instructions',
  // A memory file changed (contracts/memory.md, "Changes reach Macs").
  'memory',
  // A skill made, changed, turned on or off, moved or deleted (contracts/skills.md, "On a Mac").
  'skills',
  // Sent only on a reconnect that missed events: rebuild once.
  'missed',
] as const;
export type AgentFilesReason = (typeof AGENT_FILES_REASONS)[number];

/**
 * Whose files a change touches: everyone in the workspace, some people, or who can open some team
 * folders (by team or by share root: General is everyone; another team is its members and the
 * workspace's owners and admins, who open every folder), plus `people` named on top.
 */
export type AgentFilesTarget =
  | 'everyone'
  | readonly string[]
  | { teams?: readonly string[]; roots?: readonly string[]; people?: readonly string[] };

/** A person's generation in a workspace: raised by every change that touches them. */
export const generationKey = (workspaceId: string, userId: string) => `otterflo:agent-files:gen:${workspaceId.toLowerCase()}:${userId.toLowerCase()}`;

/** Where every instance hears the events for people's devices (`GET /v1/me/events`). */
export const ME_EVENTS_CHANNEL = 'otterflo:agent-files';
/** Each person's event counter: the events' `id`, so a reconnect can tell it missed some. */
export const eventSeqKey = (userId: string) => `otterflo:me-events:seq:${userId.toLowerCase()}`;
export const EVENT_SEQ_TTL_SECONDS = 7 * 24 * 3600;

/** Quiet for this long after a change: the event goes out. */
export const QUIET_MS = 2_000;
/** And at most this long after the first change of a burst. */
export const MAX_WAIT_MS = 10_000;

/**
 * Raises a generation: one more than it was, or the time in milliseconds when that is larger, so
 * generations keep growing even when Redis forgets them. KEYS[1] the key, ARGV[1] now.
 */
export const RAISE_GENERATION = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local now = tonumber(ARGV[1])
local nextValue = current + 1
if now > nextValue then nextValue = now end
redis.call('SET', KEYS[1], string.format('%d', nextValue))
return nextValue
`;

/** Reads a generation, starting it at the time in milliseconds when there is none. */
export const READ_GENERATION = `
local current = redis.call('GET', KEYS[1])
if current then return tonumber(current) end
redis.call('SET', KEYS[1], ARGV[1])
return tonumber(ARGV[1])
`;

/** A change event, as far as team notes care. */
export interface NoteChange {
  workspaceId: string;
  rootId?: unknown;
  fromRootId?: unknown;
  nodeKind?: unknown;
  path?: unknown;
}

/** `/Marketing/AGENTS.md`, in any letter case: a team folder's own instructions. */
export function isTeamNote(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const names = path.split('/').filter(Boolean);
  return names.length === 2 && names[1]!.toLowerCase() === 'agents.md';
}

/**
 * The share roots whose top AGENTS.md changed, by workspace: the team folders whose members'
 * files change (their teams' instructions, and the map's notes).
 */
export function teamNoteRoots(events: readonly NoteChange[]): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.nodeKind !== 'file' || !isTeamNote(event.path)) continue;
    const roots = out.get(event.workspaceId) ?? new Set<string>();
    for (const root of [event.rootId, event.fromRootId]) if (typeof root === 'string' && root) roots.add(root);
    out.set(event.workspaceId, roots);
  }
  return new Map([...out].filter(([, roots]) => roots.size).map(([workspaceId, roots]) => [workspaceId, [...roots]]));
}

/** `Last-Event-ID` as a number, or null when there is none (a first connect). */
export function parseLastEventId(value: unknown): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string' || !/^\d{1,15}$/.test(text.trim())) return null;
  return Number(text.trim());
}

/** One server-sent event. Without an id, the client keeps the last one it has. */
export function sseFrame(id: number | null, event: string, data: unknown): string {
  return `${id === null ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
