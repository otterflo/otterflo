// Where an agent's tool call works, from its tool and its input (contracts/chat-sharing.md,
// "Hidden parts"). The API records the share roots each chat step uses, so a reader who can't
// open one gets the step hidden, and the agent's later messages with it. Framework-free.
//
// It fails closed: a tool on a server other than Otterflo's, a tool this table doesn't know, a
// step without `input`, an input cut short, or one without the location its tool needs, counts
// as every folder the run's person can open. Partial input never narrows the roots.

/** The MCP server's name for the built-in tools in step events (`tool.server`). */
export const OTTERFLO_SERVER = 'otterflo';

/** How a tool's input says where it works. */
export type LocationRule =
  /** It works across every folder (a search). */
  | { kind: 'everywhere' }
  /** A workspace path: its team folder. Without one, or at "/", every folder. */
  | { kind: 'path'; arg: string }
  /** A team, by name, key or id. Without one, every folder. */
  | { kind: 'team'; arg: string }
  /** A task ID: the folder of the file that owns it. Without one, every folder. */
  | { kind: 'task'; arg: string };

export interface ToolLocations {
  rule: LocationRule;
  /** Arguments that name a place inside the one `rule` finds (a project in a team): they never widen it. */
  within: readonly string[];
  /** The tool's other arguments, which name no place. */
  other: readonly string[];
}

/**
 * The Otterflo MCP server's tools (src/mcp/lib/mcp-server.ts) and which of their arguments say
 * where they work. A unit test lists the server's tools and fails when a tool, or an argument
 * of one, isn't here: a new location argument must be read before it can be relied on.
 */
export const OTTERFLO_TOOL_LOCATIONS: Readonly<Record<string, ToolLocations>> = {
  list_files: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['depth'] },
  read_file: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['version'] },
  write_file: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['content', 'baseVersion'] },
  search_files: { rule: { kind: 'everywhere' }, within: [], other: ['query'] },
  list_versions: { rule: { kind: 'path', arg: 'path' }, within: [], other: [] },
  restore_version: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['version'] },
  list_tasks: { rule: { kind: 'team', arg: 'team' }, within: ['project'], other: ['status', 'assignee', 'query', 'limit'] },
  get_task: { rule: { kind: 'task', arg: 'id' }, within: [], other: [] },
  create_task: {
    rule: { kind: 'team', arg: 'team' },
    within: ['project'],
    other: ['title', 'description', 'status', 'priority', 'assignee', 'labels', 'due'],
  },
  update_task: {
    rule: { kind: 'task', arg: 'id' },
    within: [],
    other: ['status', 'assignee', 'priority', 'title', 'description', 'labels', 'due', 'comment', 'baseVersion'],
  },
  next_task: { rule: { kind: 'team', arg: 'team' }, within: ['project'], other: [] },
};

/** Where a step works: every folder its person can open, or the places its input names. */
export type StepPlaces =
  | { everywhere: true }
  | { everywhere: false; paths: string[]; teams: string[]; taskIds: string[] };

export const EVERYWHERE: StepPlaces = { everywhere: true };

/** The team folder a workspace path starts with ("/Finance/q4.md" → "Finance"), or null for "/" or a path that isn't one. */
export function teamFolderOf(path: string): string | null {
  const segments = path.trim().split('/').filter((segment) => segment.length > 0);
  const first = segments[0];
  if (!first || first === '.' || first === '..' || first.includes('\u0000')) return null;
  return first;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Where a tool call works. `input` is what the worker sent on `step.started` (its string
 * arguments) or an approval card's input; anything this can't read counts as every folder.
 */
export function stepPlaces(tool: { name: string; server: string }, input: unknown): StepPlaces {
  if (tool.server !== OTTERFLO_SERVER) return EVERYWHERE;
  const locations = Object.hasOwn(OTTERFLO_TOOL_LOCATIONS, tool.name) ? OTTERFLO_TOOL_LOCATIONS[tool.name] : undefined;
  if (!locations) return EVERYWHERE;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return EVERYWHERE;
  const args = input as Record<string, unknown>;
  // An approval card's input that was cut may have lost what says where the call works.
  if (args.inputTruncated === true) return EVERYWHERE;
  const { rule } = locations;
  if (rule.kind === 'everywhere') return EVERYWHERE;
  const value = text(args[rule.arg]);
  if (!value) return EVERYWHERE;
  if (rule.kind === 'path') {
    return teamFolderOf(value) ? { everywhere: false, paths: [value], teams: [], taskIds: [] } : EVERYWHERE;
  }
  if (rule.kind === 'team') return { everywhere: false, paths: [], teams: [value], taskIds: [] };
  return { everywhere: false, paths: [], teams: [], taskIds: [value] };
}
