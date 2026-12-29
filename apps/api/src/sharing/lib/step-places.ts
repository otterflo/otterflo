// Where an agent's tool call works, from its tool and its input (contracts/chat-sharing.md,
// "Hidden parts"). The API records the share roots each chat step uses, so a reader who can't
// open one gets the step hidden, and the agent's later messages with it. Framework-free.
//
// It fails closed: a tool this file doesn't know, a server other than Otterflo's or the sandbox's,
// a step without `input`, an input cut short, or a location it can't read, counts as every folder
// the run's person can open, and is `unplaced`: its hidden marker names no folder, since it may
// have touched none of them. Partial input never narrows the roots.

import { TOOL_PATH_ARGS } from '../../tool-rules/lib/tool-names.js';

/** The MCP server's name for the built-in tools in step events (`tool.server`). */
export const OTTERFLO_SERVER = 'otterflo';
/** The server of a coding agent's own tools, in its sandbox (`tool.server`). */
export const SANDBOX_SERVER = 'sandbox';

/**
 * A coding agent's own file tools, by the names harnesses report, in any case: the runner's
 * (read, edit, write, patch, glob, grep) and Claude Code's and OpenCode's own (Read, MultiEdit,
 * NotebookEdit, LS, …). Shell, web fetch and search and anything else count as every folder: the
 * run's token is in the sandbox, so a command can reach the MCP server. A skill step naming a
 * skill the run was given is placed at that skill's folder (skillStepName); any other is unplaced.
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
 * The arguments of a sandbox file tool that name a file or folder: ACP `locations`, and the paths
 * agents' file tools take, others that name a second place (a move's destination) among them
 * (tool-rules/lib/tool-names.ts, which the runner and the Mac app read too). Each one present must
 * be a workspace path in a team folder, or the step counts as every folder.
 */
export const SANDBOX_PATH_ARGS: readonly string[] = ['locations', ...TOOL_PATH_ARGS];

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
  read_file: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['version', 'as'] },
  write_file: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['content', 'contentBase64', 'baseVersion'] },
  search_files: { rule: { kind: 'everywhere' }, within: [], other: ['query'] },
  list_versions: { rule: { kind: 'path', arg: 'path' }, within: [], other: [] },
  restore_version: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['version'] },
  // contracts/search.md. `search` finds chats and tasks too, so a team never narrows it.
  search: { rule: { kind: 'everywhere' }, within: [], other: ['query', 'kind', 'team', 'limit', 'cursor'] },
  grep_files: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['pattern', 'ignoreCase', 'maxMatches'] },
  // contracts/workspace-map.md. Without a path (or at "/"), the map covers every folder.
  workspace_map: { rule: { kind: 'path', arg: 'path' }, within: [], other: ['depth'] },
  describe_folder: { rule: { kind: 'path', arg: 'path' }, within: [], other: [] },
  list_tasks: { rule: { kind: 'team', arg: 'team' }, within: ['project'], other: ['status', 'assignee', 'dueBy', 'query', 'limit'] },
  get_task: { rule: { kind: 'task', arg: 'id' }, within: [], other: [] },
  create_task: {
    rule: { kind: 'team', arg: 'team' },
    within: ['project'],
    // `design` is a path the task records, not a place the call works in.
    other: ['title', 'description', 'status', 'priority', 'assignee', 'labels', 'due', 'reviewer', 'design'],
  },
  update_task: {
    rule: { kind: 'task', arg: 'id' },
    within: [],
    // `linkDesigns` and `unlinkDesigns` are paths the task's links record, like `design` (contracts/icons-and-design-links.md).
    other: ['status', 'assignee', 'priority', 'title', 'description', 'labels', 'due', 'reviewer', 'design', 'linkDesigns', 'unlinkDesigns', 'comment', 'baseVersion'],
  },
  next_task: { rule: { kind: 'team', arg: 'team' }, within: ['project'], other: [] },
};

/**
 * post_message (contracts/agent-runs.md, "Posts and the session"), which the MCP server lists only
 * for runs with posts, so it isn't in OTTERFLO_TOOL_LOCATIONS: it writes only to the run's own
 * chat or task, and reads the files it attaches. A unit test keeps its arguments in step.
 */
export const POST_TOOL_LOCATIONS = { tool: 'post_message', paths: 'attachments', other: ['text'] } as const;

/** Where a design or comment tool works: the workspace paths it names. */
export interface PathToolLocations {
  /** A path the tool always takes (the design's, or the commented file's): without it the call is unplaced. */
  path: string;
  /** Other paths it may take (a file to copy in): each one given is a place too. */
  alsoPaths: readonly string[];
  /** The tool's other arguments, which name no place. */
  other: readonly string[];
}

const designTool = (other: readonly string[], alsoPaths: readonly string[] = []): PathToolLocations => ({ path: 'path', alsoPaths, other });

/**
 * The design tools (src/design/lib/design-tools.ts, src/design-export, contracts/design.md) and
 * the comment tools (src/comments/lib/comment-tools.ts), which the MCP server lists beside the
 * file tools. Each works in the design (or file) its `path` names; `design_add_asset` also reads
 * the file `from` names. `reply_comment` and `resolve_comment` name a comment, not a path, and
 * `design_bind_data` runs a query on a data source, so they aren't here: they count as every
 * folder. A unit test keeps their arguments in step with the server's.
 */
export const PATH_TOOL_LOCATIONS: Readonly<Record<string, PathToolLocations>> = {
  design_create: designTool(['template', 'kind']),
  design_get_info: designTool([]),
  design_get_layers: designTool(['artboard', 'oid', 'depth']),
  design_get_html: designTool(['artboard', 'oid']),
  design_check: designTool(['artboard']),
  design_create_artboard: designTool(['name', 'width', 'height', 'x', 'y', 'preset', 'html']),
  design_write_html: designTool(['artboard', 'html', 'parent', 'index', 'replace']),
  design_update_styles: designTool(['artboard', 'updates']),
  design_set_text: designTool(['artboard', 'oid', 'text']),
  design_rename_nodes: designTool(['artboard', 'names']),
  design_move_nodes: designTool(['artboard', 'oids', 'parent', 'index']),
  design_duplicate_nodes: designTool(['artboard', 'oids']),
  design_delete_nodes: designTool(['artboard', 'oids']),
  design_add_asset: designTool(['name', 'svg', 'base64'], ['from']),
  design_screenshot: designTool(['artboard', 'oid', 'scale']),
  design_unbind: designTool(['artboard', 'oid']),
  list_comments: designTool(['status']),
  add_comment: designTool(['text', 'artboard', 'oid']),
};

/**
 * The document tools (src/documents/lib/document-tools.ts, contracts/documents.md), which the MCP
 * server lists beside the file tools: `read_document` works in the file its `path` names, and
 * `convert_document` reads `path` and writes `outputPath`. Kept apart from PATH_TOOL_LOCATIONS so
 * each table's test lists the tools of its own server. A unit test keeps their arguments in step.
 */
export const DOCUMENT_TOOL_LOCATIONS: Readonly<Record<string, PathToolLocations>> = {
  read_document: { path: 'path', alsoPaths: [], other: ['pages', 'sheet', 'rows', 'offset'] },
  convert_document: { path: 'path', alsoPaths: ['outputPath'], other: ['to', 'pageSize'] },
};

/**
 * The built-in agent's own tools that copy a file between the workspace and its sandbox
 * (contracts/builtin-agent.md, "Files in and out"), reported under Otterflo's server: fetch_file
 * reads the workspace file `from` names (through read_file), save_file writes the one `to` names
 * (through write_file). fetch_file's `to` is in the sandbox, no place. save_file's `from` is too,
 * unless it read the file from the workspace's folders there (the view, a folder's copy): the
 * runner then sends its workspace path, and the step is placed there as well, and leaves it out
 * otherwise.
 */
export const COPY_TOOL_LOCATIONS: Readonly<Record<string, PathToolLocations>> = {
  fetch_file: { path: 'from', alsoPaths: [], other: ['to'] },
  save_file: { path: 'to', alsoPaths: ['from'], other: ['baseVersion'] },
};

/**
 * generate_image (src/images/lib/image-tools.ts, contracts/model-routing.md, "Images") and its
 * arguments: it reads the images `references` names, writes `saveTo` when given (else the run's own
 * folder, or its chat's own files, which every reader of the chat opens), and adds to the design
 * `designId` names by its path; a design named by its id says nowhere, so the call is unplaced.
 * A unit test keeps its arguments in step.
 */
export const IMAGE_TOOL_ARGS = { tool: 'generate_image', paths: ['references', 'saveTo', 'designId'], other: ['prompt', 'size', 'aspect'] } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The plugin tools (src/plugins/lib/plugin-tools.ts, contracts/plugins.md, "Agent tools") and their
 * arguments. They work in no folder, whatever they name: `run_plugin_api`, `get_plugin_result` and
 * `change_plugin_rules` reach an app account, whose own rule hides them (plugin-uses.ts), and the
 * others read nothing from an account. A unit test keeps their arguments in step with the server's.
 */
export const PLUGIN_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  list_plugins: ['kind', 'provider'],
  find_plugin_apis: ['query', 'plugin', 'provider', 'limit'],
  describe_plugin_api: ['api'],
  get_plugin_result: ['requestId', 'fields', 'maxItems'],
  run_plugin_api: ['api', 'plugin', 'input', 'inputs', 'reason', 'replaces', 'fields', 'maxItems'],
  change_plugin_rules: ['plugin', 'changes'],
};

/**
 * The helper tools (contracts/agent-swarms.md, "The MCP tools") and their arguments. They work in
 * no folder: they start, read, message and stop the run's own helpers. Reading what a helper
 * brought back (`get_helper_result`) counts as using what the helper used, which the API records
 * when it stores the step (ShareRootsService.useOfStep, contracts/chat-sharing.md, "Hidden parts").
 */
export const HELPER_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  start_helpers: ['helpers', 'swarm', 'pool'],
  list_helpers: ['state', 'swarm'],
  get_helper: ['helper'],
  get_helper_result: ['helper'],
  wait_for_helpers: ['helpers', 'until', 'swarm'],
  message_helper: ['helper', 'text', 'mode'],
  stop_helper: ['helper', 'reason'],
};

/**
 * The memory tools (contracts/memory.md, "MCP tools") and their arguments. `recall` is a search: it
 * counts as every folder until what it returned is recorded (`recall.used`, a step named `recall`),
 * which places what follows. `remember` reads no folder. A unit test keeps their arguments in step.
 */
export const MEMORY_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  remember: ['text', 'scope', 'team', 'project', 'kind', 'since', 'replaces', 'reason'],
  recall: ['query', 'in', 'scope', 'team', 'past', 'limit'],
};

/**
 * The step the API records in `run_roots` (`ref`) for what a run's `recall` returned, or what it was
 * told its messages are about (`recall.used`).
 */
export const RECALL_USE_REF = 'recall';

/**
 * The skill tools (src/skills/lib/skill-tools.ts, contracts/skills.md, "Using a skill") and their
 * arguments. A step that names a skill the run was given is placed at that skill's folder
 * (skillStepName and ShareRootsService.useOfStep); list_skills at the folders of the skills the
 * run got; anything else stays unplaced. A unit test keeps their arguments in step with the server's.
 */
export const SKILL_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  list_skills: ['query', 'scope', 'team', 'limit'],
  use_skill: ['skill'],
  save_skill: ['skill', 'title', 'description', 'instructions', 'patch', 'files', 'scope', 'team', 'project', 'baseVersion', 'reason'],
  delete_skill: ['skill', 'reason'],
};

/** Where a coding agent's own skills folder holds a copy: `…/.claude/skills/<name>/SKILL.md`, `…/.agents/skills/<name>/SKILL.md`. */
const COPY_PATH = /\/\.(?:claude|agents)\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/SKILL\.md$/i;

/**
 * The skill a step uses, by the name the run gave it (contracts/skills.md, '"Used skill" steps'):
 * Claude Code's `Skill` (`skill`), OpenCode's `skill` (`id`), `use_skill`, `save_skill` and
 * `delete_skill` (`skill`), and a read of a copy's SKILL.md (Codex reads its skills as files).
 * Null for any other step.
 */
export function skillStepName(tool: { name: string; server: string }, input: unknown): string | null {
  const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!args || args.inputTruncated === true) return null;
  const name = tool.name.toLowerCase();
  if (tool.server === SANDBOX_SERVER && name === 'skill') return text(args.skill) ?? text(args.id) ?? text(args.name);
  if (tool.server === OTTERFLO_SERVER && (name === 'use_skill' || name === 'save_skill' || name === 'delete_skill')) return text(args.skill);
  if (tool.server === SANDBOX_SERVER && SANDBOX_FILE_TOOLS.has(name)) {
    for (const key of SANDBOX_PATH_ARGS) {
      const value = args[key];
      const paths = typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
      for (const path of paths) {
        const hit = COPY_PATH.exec(path.trim());
        if (hit) return hit[1]!.toLowerCase();
      }
    }
  }
  return null;
}

/** Whether a step uses a skill (and so may be placed at its folder). */
export const isSkillStep = (tool: { name: string; server: string }, input: unknown): boolean => skillStepName(tool, input) !== null;

/** The helper tool whose answer is what a helper brought back. */
export const HELPER_RESULT_TOOL = 'get_helper_result';

/** Whether a step reads a helper's result: it counts as using what the helper used. */
export const isHelperResultTool = (tool: { name: string; server: string }): boolean => tool.server === OTTERFLO_SERVER && tool.name === HELPER_RESULT_TOOL;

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
/** It works in no folder (a plugin tool). */
export const NOWHERE: StepPlaces = { everywhere: false, paths: [], teams: [], taskIds: [] };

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
  if (Object.hasOwn(PATH_TOOL_LOCATIONS, tool.name)) return pathToolPlaces(PATH_TOOL_LOCATIONS[tool.name]!, input);
  if (Object.hasOwn(DOCUMENT_TOOL_LOCATIONS, tool.name)) return pathToolPlaces(DOCUMENT_TOOL_LOCATIONS[tool.name]!, input);
  if (Object.hasOwn(COPY_TOOL_LOCATIONS, tool.name)) return pathToolPlaces(COPY_TOOL_LOCATIONS[tool.name]!, input);
  if (tool.name === IMAGE_TOOL_ARGS.tool) return imagePlaces(input);
  if (Object.hasOwn(PLUGIN_TOOL_ARGS, tool.name)) return NOWHERE;
  if (Object.hasOwn(HELPER_TOOL_ARGS, tool.name)) return NOWHERE;
  if (tool.name === 'recall') return EVERYWHERE;
  if (Object.hasOwn(MEMORY_TOOL_ARGS, tool.name)) return NOWHERE;
  // A skill tool the share roots couldn't place at a skill the run was given (ShareRootsService.useOfStep).
  if (Object.hasOwn(SKILL_TOOL_ARGS, tool.name)) return UNPLACED;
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

/**
 * Where a design or comment tool works: the team folders of the paths it names. Its own `path`
 * must be there and in a team folder (a design is never at "/"); so must each other path given.
 * Anything else counts as every folder, unplaced.
 */
function pathToolPlaces(locations: PathToolLocations, input: unknown): StepPlaces {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return UNPLACED;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return UNPLACED;
  const paths: string[] = [];
  for (const key of [locations.path, ...locations.alsoPaths]) {
    if (key !== locations.path && (args[key] === undefined || args[key] === null)) continue;
    const value = text(args[key]);
    if (!value || !teamFolderOf(value)) return UNPLACED;
    paths.push(value);
  }
  return { everywhere: false, paths: [...new Set(paths)], teams: [], taskIds: [] };
}

/**
 * Where generate_image works: the team folders of its references, its `saveTo` and its design's
 * path; none when it names none (it writes to its run's own folder or chat). Anything this can't
 * read, a design named by its id included, counts as every folder.
 */
function imagePlaces(input: unknown): StepPlaces {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return UNPLACED;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return UNPLACED;
  const paths: string[] = [];
  for (const key of IMAGE_TOOL_ARGS.paths) {
    if (args[key] === undefined || args[key] === null) continue;
    const values = stringsOf(args[key]);
    if (!values) return UNPLACED;
    for (const value of values) {
      const path = value.trim();
      if (!path || (key === 'designId' && UUID.test(path)) || !teamFolderOf(path)) return UNPLACED;
      paths.push(path);
    }
  }
  return { everywhere: false, paths: [...new Set(paths)], teams: [], taskIds: [] };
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
