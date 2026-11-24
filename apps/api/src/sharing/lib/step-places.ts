// Where an agent's tool call works, from its tool and its input (contracts/chat-sharing.md,
// "Hidden parts"). The API records the share roots each chat step uses, so a reader who can't
// open one gets the step hidden, and the agent's later messages with it. Framework-free.
//
// It fails closed: a tool this file doesn't know, a server other than Otterflo's or the sandbox's,
// a step without `input`, an input cut short, or a location it can't read, counts as every folder
// the run's person can open, and is `unplaced`: its hidden marker names no folder, since it may
// have touched none of them. Partial input never narrows the roots.

/** The MCP server's name for the built-in tools in step events (`tool.server`). */
export const OTTERFLO_SERVER = 'otterflo';
/** The server of a coding agent's own tools, in its sandbox (`tool.server`). */
export const SANDBOX_SERVER = 'sandbox';

/**
 * A coding agent's own file tools, by the names harnesses report, in any case: the runner's
 * (read, edit, write, patch, glob, grep) and Claude Code's and OpenCode's own (Read, MultiEdit,
 * NotebookEdit, LS, …). Shell, web fetch and search, skills and anything else count as every
 * folder: the run's token is in the sandbox, so a command can reach the MCP server.
 */
export const SANDBOX_FILE_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'view',
  'notebookread',
  'edit',
  'multiedit',
  'notebookedit',
  'str_replace',
  'write',
  'create',
  'patch',
  'apply_patch',
  'glob',
  'ls',
  'list',
  'grep',
]);

/**
 * The arguments of a sandbox file tool that name a file or folder: ACP `locations`, the paths
 * agents' file tools take, and others that name a second place (a move's destination). Each one
 * present must be a workspace path in a team folder, or the step counts as every folder.
 */
export const SANDBOX_PATH_ARGS: readonly string[] = [
  'locations',
  'path',
  'filePath',
  'file_path',
  'filepath',
  'notebook_path',
  'paths',
  'files',
  'filePaths',
  'file_paths',
  'dir',
  'directory',
  'cwd',
  'source',
  'from',
  'to',
  'destination',
  'dest',
  'target',
  'old_path',
  'oldPath',
  'new_path',
  'newPath',
];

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
  // contracts/search.md. `search` finds chats and tasks too, so a team never narrows it.
  search: { rule: { kind: 'everywhere' }, within: [], other: ['query', 'kind', 'team', 'limit', 'cursor'] },
  grep_files: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['pattern', 'ignoreCase', 'maxMatches'] },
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

/**
 * post_message (contracts/agent-runs.md, "Posts and the session"), which the MCP server lists only
 * for runs with posts, so it isn't in OTTERFLO_TOOL_LOCATIONS: it writes only to the run's own
 * chat or task, and reads the files it attaches. A unit test keeps its arguments in step.
 */
export const POST_TOOL_LOCATIONS = { tool: 'post_message', paths: 'attachments', other: ['text'] } as const;

/**
 * Where a step works: every folder its person can open, or the places its input names. Every
 * folder is either where the step works (a search, a listing of "/", a call that names no place
 * and so works from the top), or `unplaced`: where it works couldn't be told, so it counts as
 * every folder without having been in any of them.
 */
export type StepPlaces =
  | { everywhere: true; unplaced: boolean }
  | { everywhere: false; paths: string[]; teams: string[]; taskIds: string[] };

/** It works across every folder. */
export const EVERYWHERE: StepPlaces = { everywhere: true, unplaced: false };
/** Where it works couldn't be told: every folder, fail closed, and no folder named for it. */
export const UNPLACED: StepPlaces = { everywhere: true, unplaced: true };

/**
 * The team folder a workspace path starts with ("/Finance/q4.md" → "Finance"), or null for "/"
 * and for a path that isn't plain: one with "." or ".." in it could end up anywhere.
 */
export function teamFolderOf(path: string): string | null {
  const segments = path.trim().split('/').filter((segment) => segment.length > 0);
  const first = segments[0];
  if (!first || first.includes('\u0000') || segments.some((segment) => segment === '.' || segment === '..')) return null;
  return first;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** A path that is the top of the workspace ("/"), where a listing or a search covers every folder. */
const isTop = (path: string): boolean => path.split('/').every((segment) => segment.trim() === '');

/**
 * Where a tool call works. `input` is what the runner sent on `step.started` (its string
 * arguments) or an approval card's input; anything this can't read counts as every folder,
 * `unplaced`.
 */
export function stepPlaces(tool: { name: string; server: string }, input: unknown): StepPlaces {
  if (tool.server === SANDBOX_SERVER) return sandboxPlaces(tool.name, input);
  if (tool.server !== OTTERFLO_SERVER) return UNPLACED;
  if (tool.name === POST_TOOL_LOCATIONS.tool) return postPlaces(input);
  const locations = Object.hasOwn(OTTERFLO_TOOL_LOCATIONS, tool.name) ? OTTERFLO_TOOL_LOCATIONS[tool.name] : undefined;
  if (!locations) return UNPLACED;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return UNPLACED;
  const args = input as Record<string, unknown>;
  // An approval card's input that was cut may have lost what says where the call works.
  if (args.inputTruncated === true) return UNPLACED;
  const { rule } = locations;
  if (rule.kind === 'everywhere') return EVERYWHERE;
  const given = args[rule.arg];
  // No place named: the tool works from the top, across every folder.
  if (given === undefined || given === null || (typeof given === 'string' && !given.trim())) return EVERYWHERE;
  const value = text(given);
  if (!value) return UNPLACED;
  if (rule.kind === 'path') {
    if (teamFolderOf(value)) return { everywhere: false, paths: [value], teams: [], taskIds: [] };
    // "/" is every folder; a path with "." or ".." could end up anywhere.
    return isTop(value) ? EVERYWHERE : UNPLACED;
  }
  if (rule.kind === 'team') return { everywhere: false, paths: [], teams: [value], taskIds: [] };
  return { everywhere: false, paths: [], teams: [], taskIds: [value] };
}

/**
 * Where a post works: the folders of the files it attaches, each a workspace path in a team
 * folder; none when it attaches nothing (it writes only to its own chat or task). Anything this
 * can't read counts as every folder.
 */
function postPlaces(input: unknown): StepPlaces {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return UNPLACED;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return UNPLACED;
  if (!(POST_TOOL_LOCATIONS.paths in args)) return { everywhere: false, paths: [], teams: [], taskIds: [] };
  const paths = stringsOf(args[POST_TOOL_LOCATIONS.paths]);
  if (!paths) return UNPLACED;
  for (const path of paths) if (!teamFolderOf(path)) return UNPLACED;
  return { everywhere: false, paths: [...new Set(paths.map((path) => path.trim()))], teams: [], taskIds: [] };
}

/** Strings of an argument: a string, or a list of them. Anything else is none. */
const stringsOf = (value: unknown): string[] | null => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as string[];
  return null;
};

/**
 * Where a coding agent's own tool works: for a file tool, every path its arguments name (ACP
 * `locations` included), each a workspace path (from "/") in a team folder. The runner turns
 * the sandbox's paths under its workdir into the run folder's; anything else (a relative path, a
 * path in the sandbox, one with "..") is no workspace path, so the step counts as every folder.
 * So does a file tool with no path at all (a search from the working folder), and every other
 * tool: a shell command can read any folder through the MCP server, whatever it names.
 */
function sandboxPlaces(name: string, input: unknown): StepPlaces {
  if (!SANDBOX_FILE_TOOLS.has(name.toLowerCase())) return UNPLACED;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return UNPLACED;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return UNPLACED;
  const paths: string[] = [];
  for (const key of SANDBOX_PATH_ARGS) {
    if (!(key in args)) continue;
    const values = stringsOf(args[key]);
    // A place given in a shape this can't read (an object, a number) might be anywhere.
    if (!values) return UNPLACED;
    paths.push(...values);
  }
  if (!paths.length) return UNPLACED;
  for (const path of paths) {
    if (!path.trim().startsWith('/') || !teamFolderOf(path)) return UNPLACED;
  }
  return { everywhere: false, paths: [...new Set(paths.map((path) => path.trim()))], teams: [], taskIds: [] };
}
