// What an agent's steps are called, the same for every agent: Otterflo's own tools (`get_task`,
// `write_file`, `design_write_html`…), Claude Code's (Read, Edit, Bash, WebSearch, Task…), and
// Codex's and OpenCode's, as the runner and the Mac app name them (`sandbox` tools such as `read`,
// `shell`, `webfetch`; an agent's own tools on `agent` or `opencode`). One step is named from its
// tool and what it acted on: present tense while it runs ("Reading brand.md"), past tense once
// done ("Read brand.md"), and several in a row together ("Read 3 files"). A tool this doesn't know
// keeps the agent's own title, never `server: tool`.
//
// Plain JavaScript with types next to it (step-names.d.ts), like index.js: the web app's run view
// and the product API's Running list (`currentStep`) read the same names without a build step.
// Its one dependency is the built-in lookups' catalog (@otterflo/lookups), for their step names.
//
// What a step acted on comes, in order, from its `paths` (workspace paths, mapped by the runner),
// its tool input when a server sends one, and else its title as the runners and the built-in agent
// write them ("Read /Marketing/brand.md", "Search the web for \"q\""). A file, a folder or a task
// in a name is a part of its own (`{ text, path }`, `{ text, taskId }`), so the run view can open it.

import { LOOKUPS } from '@otterflo/lookups';

const str = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null);

/** "Alex" → "alex"; for the second clause of a sentence. */
export function lowerFirst(text) {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

const upperFirst = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** "once", "twice", "3 times". */
export function times(count) {
  return count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`;
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** "/Marketing/campaigns/plan.md" → "plan.md"; "/" → "your workspace". */
export function pathName(path) {
  const parts = String(path).split('/').filter(Boolean);
  return parts.at(-1) ?? 'your workspace';
}

const clip = (text, max = 60) => {
  const single = String(text).replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1).trimEnd()}…` : single;
};

// Tools -------------------------------------------------------------------------------------

/** Claude Code's, Codex's and OpenCode's own names, and the runner's `sandbox` names, by what they do. */
const AGENT_TOOLS = {
  read: 'read',
  view: 'read',
  notebookread: 'read',
  write: 'write',
  create: 'write',
  edit: 'edit',
  multiedit: 'edit',
  str_replace: 'edit',
  str_replace_editor: 'edit',
  notebookedit: 'edit',
  patch: 'edit',
  apply_patch: 'edit',
  glob: 'list',
  ls: 'list',
  list: 'list',
  grep: 'grep',
  search: 'grep',
  bash: 'shell',
  shell: 'shell',
  exec: 'shell',
  exec_command: 'shell',
  shell_command: 'shell',
  local_shell: 'shell',
  run_command: 'shell',
  terminal: 'shell',
  websearch: 'websearch',
  web_search: 'websearch',
  webfetch: 'webfetch',
  web_fetch: 'webfetch',
  fetch: 'webfetch',
  task: 'agents',
  agent: 'agents',
  start_helpers: 'agents',
  todowrite: 'plan',
  todo_write: 'plan',
  // The built-in agent's live checklist (contracts/builtin-agent.md, "Checklist").
  update_checklist: 'plan',
  todoread: 'plan',
  update_plan: 'plan',
  skill: 'skill',
  git_push: 'git_push',
  external_directory: 'outside',
  // The built-in agent's script that calls its other tools (Pi's code mode).
  codemode: 'script',
  move: 'move',
  delete: 'delete',
};

/** Otterflo's own MCP tools (server `otterflo`), by what they do. */
const OTTERFLO_TOOLS = {
  search: 'search_workspace',
  describe_folder: 'know',
  workspace_map: 'know',
  get_task: 'get_task',
  list_tasks: 'list_tasks',
  next_task: 'list_tasks',
  create_task: 'create_task',
  update_task: 'update_task',
  read_file: 'read',
  read_document: 'read',
  write_file: 'write',
  // The built-in agent's copies between the workspace and its sandbox (contracts/builtin-agent.md,
  // "Files in and out"): a workspace file in, a file from the sandbox saved like write_file's.
  fetch_file: 'copy_in',
  save_file: 'write',
  convert_document: 'write',
  list_files: 'list',
  search_files: 'grep',
  grep_files: 'grep',
  list_versions: 'versions',
  restore_version: 'restore',
  move_file: 'move',
  move: 'move',
  delete_file: 'delete',
  delete: 'delete',
  design_create: 'design_create',
  design_create_artboard: 'artboard',
  design_write_html: 'design_html',
  design_set_text: 'design_text',
  design_update_styles: 'design_styles',
  design_get_html: 'design_look',
  design_get_info: 'design_look',
  design_get_layers: 'design_look',
  design_check: 'design_check',
  design_screenshot: 'design_shot',
  design_add_asset: 'design_asset',
  // An image an agent makes (contracts/model-routing.md, "Images").
  generate_image: 'image',
  design_delete_nodes: 'design_layers',
  design_duplicate_nodes: 'design_layers',
  design_move_nodes: 'design_layers',
  design_rename_nodes: 'design_layers',
  design_bind_data: 'design_data',
  design_unbind: 'design_data',
  open_pull_request: 'open_pr',
  get_pull_request: 'look_pr',
  list_pull_requests: 'list_prs',
  get_checks: 'checks',
  comment_on_pull_request: 'comment_pr',
  watch_pull_request: 'watch_pr',
  use_secret: 'secret',
  post_message: 'post',
  query_source: 'query',
  describe_source: 'source',
  list_sources: 'sources',
  get_instructions: 'instructions',
  add_comment: 'comment',
  reply_comment: 'comment',
  list_comments: 'comments',
  resolve_comment: 'resolve_comment',
  create_routine: 'routine',
  update_routine: 'routine',
  list_routines: 'routines',
  list_plugins: 'apps',
  find_plugin_apis: 'apps',
  describe_plugin_api: 'apps',
  run_plugin_api: 'app',
  get_plugin_result: 'app',
  change_plugin_rules: 'app_rules',
  // Subagents a lead starts: named as Claude Code's Task is.
  start_helpers: 'agents',
  // The web through the web service (contracts/web-tools.md): named as Claude Code's WebSearch and WebFetch are.
  web_search: 'websearch',
  web_fetch: 'webfetch',
  // Memory (contracts/memory.md, "MCP tools") and skills (contracts/skills.md, "Using a skill").
  recall: 'recall',
  remember: 'remember',
  list_skills: 'skills',
  use_skill: 'skill',
  save_skill: 'save_skill',
  delete_skill: 'delete_skill',
  // The built-in lookups (contracts/lookups.md, "MCP tools"): one kind, each named from its catalog entry.
  ...Object.fromEntries(LOOKUPS.filter((entry) => !entry.webTool).map((entry) => [entry.id, 'lookup'])),
};

/** The built-in lookups by tool name: their step names (`doing`, `done`) and inputs. */
const LOOKUP_ENTRIES = new Map(LOOKUPS.filter((entry) => !entry.webTool).map((entry) => [entry.id, entry]));

/** Inputs a lookup searches for: named `for "…"`. Others are what it looked up: named after a colon. */
const SEARCH_INPUTS = new Set(['query', 'question', 'topic', 'keywords', 'terms']);
/** The inputs that name what a lookup acted on, most telling first. */
const MAIN_INPUTS = ['query', 'question', 'company', 'url', 'handle', 'domain', 'email', 'name', 'profileUrl', 'symbol', 'symbols', 'terms', 'keywords', 'topic', 'place', 'location', 'store', 'app', 'title', 'condition', 'sponsor', 'advertiser', 'inventor', 'assignee', 'member'];

/** A lookup's step: "Looking up a company: acme.example", "Searched the news for "acme launch"". */
function lookupWords(f, tense) {
  const entry = LOOKUP_ENTRIES.get(f.tool.lower);
  const base = entry ? (tense === 'live' ? entry.doing : entry.done) : tense === 'live' ? 'Running a lookup' : 'Ran a lookup';
  for (const key of MAIN_INPUTS) {
    const raw = f.input[key];
    const value = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string' && item.trim()).join(', ') : str(raw);
    if (!value) continue;
    return SEARCH_INPUTS.has(key) ? `${base} for "${clip(value, 50)}"` : `${base}: ${clip(key === 'url' ? hostOf(value) : value, 50)}`;
  }
  return base;
}

/**
 * `mcp__<server>__<name>`'s parts: the server up to its first `__` (it doesn't start with `_`), and
 * a name of at least one character. A scan, not a regular expression that slows down on many `__`.
 */
function mcpParts(name) {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice('mcp__'.length);
  if (rest === '' || rest[0] === '_' || /[\n\r\u2028\u2029]/.test(rest)) return null;
  const cut = rest.indexOf('__', 1);
  if (cut < 0 || cut + 2 >= rest.length) return null;
  return { server: rest.slice(0, cut), name: rest.slice(cut + 2) };
}

/** `text` without a last ` on <place>` (the runner's titles say where a step ran). A scan. */
function withoutPlace(text) {
  const space = (at) => /\s/.test(text[at] ?? '');
  let word = text.length;
  while (word > 0 && !space(word - 1)) word--;
  if (word === text.length) return text;
  let gap = word;
  while (gap > 0 && space(gap - 1)) gap--;
  if (gap === word || gap < 2 || text.slice(gap - 2, gap) !== 'on') return text;
  let start = gap - 2;
  if (start === 0 || !space(start - 1)) return text;
  while (start > 0 && space(start - 1)) start--;
  return text.slice(0, start);
}

/** Where an agent's own tools come from: not an app's MCP server. */
const OWN_SERVERS = new Set(['sandbox', 'agent', 'opencode', 'otterflo', '']);

/**
 * A tool as the step names it, with an MCP prefix taken off: `mcp__otterflo__get_task` and
 * `otterflo_get_task` (OpenCode's) are `get_task` on `otterflo`.
 */
function toolOf(tool) {
  let name = String(tool?.name ?? '').trim();
  let server = String(tool?.server ?? '').trim();
  const mcp = mcpParts(name);
  if (mcp) {
    server = mcp.server;
    name = mcp.name;
  } else if (name.toLowerCase().startsWith('otterflo_') && (server === 'opencode' || server === 'agent' || !server)) {
    server = 'otterflo';
    name = name.slice('otterflo_'.length);
  }
  return { name, server, lower: name.toLowerCase() };
}

/**
 * What a step's tool does: `read`, `write`, `get_task`, `websearch`… Steps of the same kind in a
 * row group together. A tool none of the tables knows is `other:<server>:<tool>`.
 */
export function stepKind(tool) {
  const { lower, server } = toolOf(tool);
  if (server === 'otterflo' && OTTERFLO_TOOLS[lower]) return OTTERFLO_TOOLS[lower];
  if ((server === 'sandbox' || server === 'agent' || server === 'opencode' || server === '') && AGENT_TOOLS[lower]) return AGENT_TOOLS[lower];
  // An app's own tools, such as Gmail's `send` and `search`.
  if (!OWN_SERVERS.has(server) && (lower === 'send' || lower === 'send_email' || lower === 'send_message')) return `send:${server}`;
  if (!OWN_SERVERS.has(server) && (lower === 'search' || lower.startsWith('search_'))) return `appsearch:${server}`;
  return `other:${server}:${lower}`;
}

/** A plan tool (TodoWrite, update_plan): it has no row; it moves the plan line. */
export function isPlanTool(tool) {
  return stepKind(tool) === 'plan';
}

// What a step acted on -----------------------------------------------------------------------

const PATH_KEYS = ['path', 'file_path', 'filePath', 'filepath', 'notebook_path', 'file', 'outputPath'];

/** A part of a name that opens something: a workspace file or folder, or a task. */
const fileAt = (path) => ({ text: pathName(path), path });
/** An image's type, as people say it. */
const IMAGE_TYPES = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' };
const taskPart = (taskId) => ({ text: taskId, taskId });

const TASK_KEY = /(?<![\w-])([A-Z]{2,5}-[0-9]{1,9})(?![\w-])/;

/** "Read Q4 roadmap.md (version 2)" → "Q4 roadmap.md": the title after its verb, without a note in parentheses. */
function afterVerb(title, verbs) {
  if (!title) return null;
  const match = new RegExp(`^(?:${verbs.join('|')})\\s+(.+?)\\s*$`, 'i').exec(title);
  if (!match) return null;
  return match[1].replace(/\s+\((?:version|pages|rows|sheet)[^)]*\)$/i, '').trim() || null;
}

const quotedIn = (text) => (text ? (/"([^"]+)"/.exec(text)?.[1] ?? null) : null);

/** "Write file" for `write_file`: the runner's generic title starts with it. */
const sentence = (name) => upperFirst(String(name).replace(/[_-]+/g, ' ').trim());

/** The facts a name is made from, read once. */
function factsOf(step) {
  const tool = toolOf(step.tool);
  const input = step.input && typeof step.input === 'object' && !Array.isArray(step.input) ? step.input : {};
  const title = str(step.title) ?? '';
  const summary = str(step.summary) ?? '';
  const paths = Array.isArray(step.paths) ? step.paths.filter((path) => typeof path === 'string' && path.startsWith('/')) : [];
  const inputPath = PATH_KEYS.map((key) => str(input[key])).find(Boolean) ?? null;
  // What the step saved, when its run said (generate_image's `action.done`): never what its input asked for.
  const saved = step.saved && typeof step.saved.path === 'string' && step.saved.path.startsWith('/') ? { path: step.saved.path, mediaType: str(step.saved.mediaType) } : null;
  // The runner's generic title: `Create task "Brief"`, `Design create artboard "Home"`, `Get task /Marketing/…`.
  const generic = (() => {
    const lead = sentence(tool.name);
    if (!lead || !title.toLowerCase().startsWith(lead.toLowerCase())) return null;
    const rest = withoutPlace(title.slice(lead.length)).trim();
    return rest || null;
  })();
  return { tool, input, title, summary, paths, inputPath, generic, saved, status: step.status ?? 'ok' };
}

/**
 * The workspace files (or folders) a step acted on, as parts: from `paths`; else from its input or
 * title, linked only when that is a workspace path (Otterflo's own tools; a sandbox's paths aren't).
 */
function targets(f, titleVerbs) {
  if (f.paths.length) return f.paths.map(fileAt);
  const workspace = f.tool.server === 'otterflo';
  const raw = f.inputPath ?? afterVerb(f.title, titleVerbs) ?? (f.generic && !f.generic.startsWith('"') ? f.generic : null);
  if (!raw) return [];
  if (workspace && raw.startsWith('/')) return [fileAt(raw)];
  // A path in the sandbox, or a name the agent wrote: its last part, as words.
  return [raw.includes('/') ? pathName(raw) : raw];
}

/**
 * The workspace file fetch_file copied into the sandbox: its `paths`, else its input's `from`, else
 * the built-in agent's title ("Copy /Finance/q4.csv into the sandbox").
 */
function copiedIn(f) {
  if (f.paths.length) return f.paths.map(fileAt);
  const from = str(f.input.from) ?? /^Copy (.+) into the sandbox$/.exec(f.title)?.[1] ?? null;
  if (!from) return [];
  return [from.startsWith('/') ? fileAt(from) : pathName(from)];
}

/** One target or a few: "plan.md", "plan.md and brief.md", "plan.md and 3 more". */
function some(parts, fallback) {
  if (parts.length === 0) return [fallback];
  if (parts.length === 1) return [parts[0]];
  if (parts.length === 2) return [parts[0], ' and ', parts[1]];
  return [parts[0], ` and ${parts.length - 1} more`];
}

/** A task's key: its input, a path to its file, its title, or its summary ("MKT-5"). */
function taskKeyOf(f) {
  const fromInput = str(f.input.id) ?? str(f.input.taskId) ?? str(f.input.key);
  if (fromInput && TASK_KEY.test(fromInput)) return fromInput.toUpperCase();
  for (const path of f.paths) {
    const key = TASK_KEY.exec(pathName(path))?.[1];
    if (key) return key;
  }
  return TASK_KEY.exec(f.title)?.[1] ?? null;
}

const STATUS_WORDS = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
};

const query = (f) => str(f.input.query) ?? str(f.input.pattern) ?? str(f.input.q) ?? quotedIn(f.title) ?? quotedIn(f.generic);

/** `https://www.producthunt.com/posts/x` → "producthunt.com". */
function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url.replace(/^www\./, '');
  }
}

/** A command in a few words: Claude Code's own description of it, the tests, or the command itself. */
/** The built-in agent's background command steps, by their title: "Checking npm run dev". */
const BACKGROUND_TITLES = [
  { pattern: /^Running in background: (.+)$/, live: 'Running in background: ', done: 'Started in the background: ' },
  { pattern: /^Checking (.+)$/, live: 'Checking ', done: 'Checked ' },
  { pattern: /^Stopping (.+)$/, live: 'Stopping ', done: 'Stopped ' },
];

/** A background command's step (the built-in agent's own titles): its words, or null. */
function backgroundStep(f, tense) {
  if (f.tool.server !== 'sandbox') return null;
  for (const title of BACKGROUND_TITLES) {
    const match = title.pattern.exec(f.title);
    if (match) return `${tense === 'live' ? title.live : title.done}${clip(match[1], 48)}`;
  }
  return null;
}

/** A command that runs a script the agent wrote (Python, Node): "Running code". */
const CODE_COMMAND = /^(?:python3?|node|uv\s+run|bun|deno\s+run|tsx)(?:\s|$)/;

function commandWords(f) {
  const description = str(f.input.description);
  if (description) return { live: lowerFirst(description).replace(/\.$/, ''), own: true };
  const raw = Array.isArray(f.input.command) ? f.input.command.join(' ') : (str(f.input.command) ?? str(f.input.cmd) ?? afterVerb(f.title, ['Run']));
  if (!raw) return null;
  const line = raw.split('\n')[0].replace(/^(?:\/bin\/)?(?:ba|z)?sh\s+-l?c\s+/, '').replace(/^["']|["']$/g, '');
  if (CODE_COMMAND.test(line.trim())) return { live: 'code', own: false };
  if (/(^|\s)(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|vitest|jest|pytest|cargo\s+test|go\s+test|make\s+test)(\s|$)/.test(line)) return { live: 'the tests', own: false };
  return { live: clip(line, 48), own: false };
}

// Names ---------------------------------------------------------------------------------------

/**
 * Each kind: its name while running (`live`), once done (`done`), several in a row (`many`), and
 * when the agent runs many at once, the one it is on (`counted`: "Reading page 4 of 10").
 */
const NAMES = {
  search_workspace: {
    live: (f) => ['Searching your workspace', ...forQuery(f)],
    done: (f) => ['Searched your workspace', ...forQuery(f)],
    many: (n) => `Searched your workspace ${times(n)}`,
    counted: (i, n) => `Searching your workspace, ${i} of ${n}`,
  },
  know: {
    live: (f) => ['Getting to know ', ...some(folderTargets(f), 'your workspace')],
    done: (f) => ['Got to know ', ...some(folderTargets(f), 'your workspace')],
    many: (n) => `Got to know ${plural(n, 'folder', 'folders')}`,
  },
  get_task: {
    live: (f) => ['Opening ', task(f, 'a task')],
    done: (f) => ['Opened ', task(f, 'a task')],
    many: (n) => `Opened ${plural(n, 'task', 'tasks')}`,
    counted: (i, n) => `Opening task ${i} of ${n}`,
  },
  list_tasks: {
    live: (f) => {
      if (f.tool.lower === 'next_task') return ['Finding the next task'];
      const team = str(f.input.team) ?? str(f.input.project);
      return [team ? `Looking through ${team}'s tasks` : 'Looking through the tasks'];
    },
    done: (f) => {
      if (f.tool.lower === 'next_task') return [TASK_KEY.test(f.summary) ? 'Found ' : 'Found the next task', ...(TASK_KEY.test(f.summary) ? [taskPart(TASK_KEY.exec(f.summary)[1])] : [])];
      const count = /^(\d+) tasks?$/.exec(f.summary)?.[1];
      return [count ? `Looked through ${plural(Number(count), 'task', 'tasks')}` : 'Looked through the tasks'];
    },
    many: (n) => `Looked through ${plural(n, 'list', 'lists')}`,
  },
  create_task: {
    live: (f) => {
      const title = str(f.input.title) ?? quotedIn(f.title) ?? quotedIn(f.generic);
      return [title ? `Creating "${clip(title, 50)}"` : 'Creating a task'];
    },
    done: (f) => {
      const key = TASK_KEY.exec(f.summary)?.[1] ?? null;
      if (key) return ['Created ', taskPart(key)];
      const title = str(f.input.title) ?? quotedIn(f.title) ?? quotedIn(f.generic);
      return [title ? `Created "${clip(title, 50)}"` : 'Created a task'];
    },
    many: (n) => `Created ${plural(n, 'task', 'tasks')}`,
  },
  update_task: {
    live: (f) => {
      const status = STATUS_WORDS[str(f.input.status) ?? ''];
      return status ? ['Moving ', task(f, 'a task'), ` to ${status}`] : ['Updating ', task(f, 'a task')];
    },
    done: (f) => {
      const status = STATUS_WORDS[str(f.input.status) ?? ''];
      return status ? ['Moved ', task(f, 'a task'), ` to ${status}`] : ['Updated ', task(f, 'a task')];
    },
    many: (n) => `Updated ${plural(n, 'task', 'tasks')}`,
  },
  read: {
    live: (f) => ['Reading ', ...some(targets(f, ['Read']), 'a file')],
    done: (f) => ['Read ', ...some(targets(f, ['Read']), 'a file')],
    many: (n) => `Read ${plural(n, 'file', 'files')}`,
    counted: (i, n) => `Reading file ${i} of ${n}`,
  },
  copy_in: {
    live: (f) => ['Copying ', ...some(copiedIn(f), 'a file'), ' into the sandbox'],
    done: (f) => ['Copied ', ...some(copiedIn(f), 'a file'), ' into the sandbox'],
    many: (n) => `Copied ${plural(n, 'file', 'files')} into the sandbox`,
    counted: (i, n) => `Copying file ${i} of ${n} into the sandbox`,
  },
  write: {
    live: (f) => ['Saving ', ...some(targets(f, ['Save', 'Write', 'Create']), 'a file')],
    done: (f) => {
      const version = /version (\d+)/i.exec(f.summary)?.[1];
      return ['Saved ', ...some(targets(f, ['Save', 'Write', 'Create']), 'a file'), ...(version ? [` (version ${version})`] : [])];
    },
    many: (n) => `Saved ${plural(n, 'file', 'files')}`,
    counted: (i, n) => `Saving file ${i} of ${n}`,
  },
  edit: {
    live: (f) => ['Editing ', ...some(targets(f, ['Edit', 'Change']), changedFiles(f))],
    done: (f) => {
      const lines = linesOf(f.summary);
      return ['Edited ', ...some(targets(f, ['Edit', 'Change']), changedFiles(f)), ...(lines ? [` (${lines})`] : [])];
    },
    many: (n, steps) => {
      const added = steps.reduce((sum, f) => sum + (linesCount(f.summary)?.added ?? 0), 0);
      const removed = steps.reduce((sum, f) => sum + (linesCount(f.summary)?.removed ?? 0), 0);
      return `Edited ${plural(n, 'file', 'files')}${added || removed ? ` (+${added} −${removed})` : ''}`;
    },
    counted: (i, n) => `Editing file ${i} of ${n}`,
  },
  list: {
    live: (f) => {
      const where = targets(f, ['List', 'Look in']);
      const pattern = str(f.input.pattern) ?? afterVerb(f.title, ['Find files matching']);
      if (!where.length && pattern) return [`Looking for ${clip(pattern, 40)}`];
      return ['Looking in ', ...some(where, f.title === 'List the team folders' ? 'the team folders' : 'a folder')];
    },
    done: (f) => {
      const where = targets(f, ['List', 'Look in']);
      const pattern = str(f.input.pattern) ?? afterVerb(f.title, ['Find files matching']);
      if (!where.length && pattern) return [`Looked for ${clip(pattern, 40)}`];
      return ['Looked in ', ...some(where, f.title === 'List the team folders' ? 'the team folders' : 'a folder')];
    },
    many: (n) => `Looked in ${plural(n, 'folder', 'folders')}`,
    counted: (i, n) => `Looking in folder ${i} of ${n}`,
  },
  grep: {
    live: (f) => {
      const q = query(f);
      return [q ? `Searching files for "${clip(q, 40)}"` : 'Searching files'];
    },
    done: (f) => {
      const q = query(f);
      const found = /^(\d+) (files?|matches?)$/.exec(f.summary);
      if (q && found && Number(found[1]) > 0) {
        return [found[2].startsWith('file') ? `Found "${clip(q, 40)}" in ${plural(Number(found[1]), 'file', 'files')}` : `Found "${clip(q, 40)}" ${times(Number(found[1]))}`];
      }
      return [q ? `Searched files for "${clip(q, 40)}"` : 'Searched files'];
    },
    many: (n) => `Searched files ${times(n)}`,
    counted: (i, n) => `Searching files, ${i} of ${n}`,
  },
  versions: {
    live: (f) => ['Looking at the versions of ', ...some(targets(f, ['See versions of', 'List versions of']), 'a file')],
    done: (f) => ['Looked at the versions of ', ...some(targets(f, ['See versions of', 'List versions of']), 'a file')],
    many: (n) => `Looked at versions ${times(n)}`,
  },
  restore: {
    live: (f) => ['Restoring ', ...some(targets(f, ['Restore']).map(stripVersion), 'a file'), ...toVersion(f)],
    done: (f) => ['Restored ', ...some(targets(f, ['Restore']).map(stripVersion), 'a file'), ...toVersion(f)],
    many: (n) => `Restored ${plural(n, 'file', 'files')}`,
  },
  move: {
    live: (f) => ['Moving ', ...some(targets(f, ['Move']), 'a file')],
    done: (f) => ['Moved ', ...some(targets(f, ['Move']), 'a file')],
    many: (n) => `Moved ${plural(n, 'file', 'files')}`,
  },
  delete: {
    live: (f) => ['Deleting ', ...some(targets(f, ['Delete']), 'a file')],
    done: (f) => ['Deleted ', ...some(targets(f, ['Delete']), 'a file')],
    many: (n) => `Deleted ${plural(n, 'file', 'files')}`,
  },
  design_create: {
    live: (f) => ['Creating the design ', ...some(targets(f, []), 'a design')],
    done: (f) => ['Created the design ', ...some(targets(f, []), 'a design')],
    many: (n) => `Created ${plural(n, 'design', 'designs')}`,
  },
  artboard: {
    live: (f) => {
      const name = str(f.input.name) ?? quotedIn(f.generic);
      return [name ? `Adding the ${clip(name, 40)} artboard` : 'Adding an artboard'];
    },
    done: (f) => {
      const name = str(f.input.name) ?? quotedIn(f.generic);
      return [name ? `Added ${clip(name, 40)}` : 'Added an artboard'];
    },
    many: (n) => `Added ${plural(n, 'artboard', 'artboards')}`,
  },
  design_html: {
    live: (f) => [onArtboard('Designing', f)],
    done: (f) => [onArtboard('Designed', f)],
    many: (n, steps) => {
      const boards = new Set(steps.map((f) => str(f.input.artboard)).filter(Boolean));
      return boards.size === 1 ? `Designed ${n} parts of ${[...boards][0]}` : `Designed ${n} parts`;
    },
    counted: (i, n) => `Designing part ${i} of ${n}`,
  },
  design_text: {
    live: () => ['Writing text'],
    done: () => ['Wrote text'],
    many: (n) => `Wrote ${n} pieces of text`,
  },
  design_styles: {
    live: () => ['Restyling layers'],
    done: (f) => {
      const count = /^(\d+) layers?$/.exec(f.summary)?.[1];
      return [count ? `Restyled ${plural(Number(count), 'layer', 'layers')}` : 'Restyled layers'];
    },
    many: (n, steps) => {
      const total = steps.reduce((sum, f) => sum + Number(/^(\d+) layers?$/.exec(f.summary)?.[1] ?? 0), 0);
      return total ? `Restyled ${plural(total, 'layer', 'layers')}` : `Restyled layers ${times(n)}`;
    },
  },
  design_look: {
    live: (f) => ['Looking at ', ...some(targets(f, []), 'the design')],
    done: (f) => ['Looked at ', ...some(targets(f, []), 'the design')],
    many: (n) => `Looked at the design ${times(n)}`,
  },
  design_check: {
    live: (f) => ['Checking ', ...some(targets(f, []), 'the design')],
    done: (f) => ['Checked ', ...some(targets(f, []), 'the design')],
    many: (n) => `Checked the design ${times(n)}`,
  },
  design_shot: {
    live: (f) => ['Taking a screenshot of ', ...some(targets(f, []), 'the design')],
    done: (f) => ['Took a screenshot of ', ...some(targets(f, []), 'the design')],
    many: (n) => `Took ${plural(n, 'screenshot', 'screenshots')}`,
  },
  design_asset: {
    live: () => ['Adding an image'],
    done: () => ['Added an image'],
    many: (n) => `Added ${plural(n, 'image', 'images')}`,
  },
  // generate_image: the file it saved and its type, once its run said (`saved`, from its "Done · Undo" line), never the
  // saveTo it asked for: a JPEG goes beside it, and a place it couldn't write leaves the image elsewhere.
  image: {
    live: () => ['Generating an image'],
    done: (f) => (f.saved ? ['Generated ', fileAt(f.saved.path), ...(IMAGE_TYPES[f.saved.mediaType] ? [` (${IMAGE_TYPES[f.saved.mediaType]})`] : [])] : ['Generated an image']),
    many: (n) => `Generated ${plural(n, 'image', 'images')}`,
  },
  design_layers: {
    live: (f) => [
      deletesArtboard(f) ? 'Deleting an artboard' : `${{ design_delete_nodes: 'Deleting', design_duplicate_nodes: 'Duplicating', design_move_nodes: 'Moving', design_rename_nodes: 'Renaming' }[f.tool.lower] ?? 'Changing'} layers`,
    ],
    done: (f) => [
      deletesArtboard(f) ? 'Deleted an artboard' : `${{ design_delete_nodes: 'Deleted', design_duplicate_nodes: 'Duplicated', design_move_nodes: 'Moved', design_rename_nodes: 'Renamed' }[f.tool.lower] ?? 'Changed'} layers`,
    ],
    many: (n, steps) => {
      const boards = steps.filter(deletesArtboard).length;
      const deleted = `deleted ${boards === 1 ? 'an artboard' : `${boards} artboards`}`;
      if (boards === n) return upperFirst(deleted);
      return `Changed layers ${times(n - boards)}${boards ? `, ${deleted}` : ''}`;
    },
  },
  design_data: {
    live: (f) => [f.tool.lower === 'design_unbind' ? 'Unlinking data' : 'Linking data'],
    done: (f) => [f.tool.lower === 'design_unbind' ? 'Unlinked data' : 'Linked data'],
    many: (n) => `Linked data ${times(n)}`,
  },
  lookup: {
    live: (f) => [lookupWords(f, 'live')],
    done: (f) => [lookupWords(f, 'done')],
    many: (n) => `Ran ${plural(n, 'lookup', 'lookups')}`,
  },
  websearch: {
    live: (f) => {
      const q = query(f);
      return [q ? `Searching the web for "${clip(q, 50)}"` : 'Searching the web'];
    },
    done: (f) => {
      const q = query(f);
      return [q ? `Searched the web for "${clip(q, 50)}"` : 'Searched the web'];
    },
    many: (n) => `Searched the web ${times(n)}`,
    counted: (i, n) => `Searching the web, ${i} of ${n}`,
  },
  webfetch: {
    live: (f) => [`Reading ${pageOf(f)}`],
    done: (f) => [`Read ${pageOf(f)}`],
    many: (n) => `Read ${plural(n, 'page', 'pages')}`,
    counted: (i, n) => `Reading page ${i} of ${n}`,
  },
  script: {
    live: () => ['Running a script'],
    done: () => ['Ran a script'],
    many: (n) => `Ran ${plural(n, 'script', 'scripts')}`,
  },
  shell: {
    live: (f) => {
      const background = backgroundStep(f, 'live');
      if (background) return [background];
      const words = commandWords(f);
      return [words ? (words.own ? upperFirst(toPresent(words.live)) : `Running ${words.live}`) : 'Running a command'];
    },
    done: (f) => {
      const background = backgroundStep(f, 'done');
      if (background) return [background];
      const words = commandWords(f);
      const exit = /^Exited with code (\d+)$/i.exec(f.summary)?.[1];
      const base = words ? (words.own ? upperFirst(toPast(words.live)) : `Ran ${words.live}`) : 'Ran a command';
      return [exit ? `${base}: exit code ${exit}` : base];
    },
    many: (n) => `Ran ${plural(n, 'command', 'commands')}`,
    counted: (i, n) => `Running command ${i} of ${n}`,
  },
  git_push: {
    live: (f) => {
      const commits = num(f.input.commits) ?? num(/(\d+) commits?/.exec(f.title)?.[1]);
      const branch = str(f.input.branch) ?? afterVerb(f.title, ['Push']);
      return [commits ? `Pushing ${plural(commits, 'commit', 'commits')} to ${branch && !/commits?/.test(branch) ? branch : 'its branch'}` : branch ? `Pushing ${branch}` : 'Pushing to its branch'];
    },
    done: (f) => {
      const commits = num(f.input.commits) ?? num(/(\d+) commits?/.exec(f.title)?.[1]);
      const branch = str(f.input.branch) ?? afterVerb(f.title, ['Push']);
      return [commits ? `Pushed ${plural(commits, 'commit', 'commits')}` : branch ? `Pushed ${branch}` : 'Pushed its branch'];
    },
    many: (n) => `Pushed ${times(n)}`,
  },
  open_pr: {
    live: () => ['Opening a pull request'],
    done: (f) => {
      const number = /#(\d+)/.exec(f.summary)?.[1] ?? num(f.input.number);
      return [number ? `Opened pull request #${number}` : 'Opened a pull request'];
    },
    many: (n) => `Opened ${plural(n, 'pull request', 'pull requests')}`,
  },
  look_pr: {
    live: (f) => [`Looking at ${prOf(f)}`],
    done: (f) => [`Looked at ${prOf(f)}`],
    many: (n) => `Looked at ${plural(n, 'pull request', 'pull requests')}`,
  },
  list_prs: {
    live: () => ['Looking through the pull requests'],
    done: () => ['Looked through the pull requests'],
    many: (n) => `Looked through the pull requests ${times(n)}`,
  },
  checks: {
    live: (f) => [`Reading the checks on ${prOf(f)}`],
    done: (f) => [`Read the checks on ${prOf(f)}`],
    many: (n) => `Read the checks ${times(n)}`,
  },
  comment_pr: {
    live: (f) => [`Commenting on ${prOf(f)}`],
    done: (f) => [`Commented on ${prOf(f)}`],
    many: (n) => `Left ${plural(n, 'comment', 'comments')}`,
  },
  watch_pr: {
    live: (f) => [`Watching ${prOf(f)}`],
    done: (f) => [`Watched ${prOf(f)}`],
    many: (n) => `Watched ${plural(n, 'pull request', 'pull requests')}`,
  },
  secret: {
    live: (f) => [`Using ${keyOf(f)}`],
    done: (f) => [`Used ${keyOf(f)}`],
    many: (n) => `Used ${plural(n, 'key', 'keys')}`,
  },
  // Agents another agent starts are "subagents" on screen (start_helpers, Claude Code's Task and Agent).
  agents: {
    live: (f) => {
      const count = num(f.input.count) ?? (Array.isArray(f.input.tasks) ? f.input.tasks.length : null);
      const what = str(f.input.description) ?? str(f.input.goal);
      const who = count && count > 1 ? `${count} subagents` : 'a subagent';
      return [what ? `Starting ${who} to ${lowerFirst(clip(what, 50)).replace(/\.$/, '')}` : `Starting ${who}`];
    },
    done: (f) => {
      const count = num(f.input.count) ?? (Array.isArray(f.input.tasks) ? f.input.tasks.length : null);
      const what = str(f.input.description) ?? str(f.input.goal);
      const who = count && count > 1 ? `${count} subagents` : 'a subagent';
      return [what ? `Started ${who} to ${lowerFirst(clip(what, 50)).replace(/\.$/, '')}` : `Started ${who}`];
    },
    many: (n) => `Started ${plural(n, 'subagent', 'subagents')}`,
  },
  // The run view shows no row for these: the plan line moves instead. The Running list may still name one.
  plan: {
    live: () => ['Updating the plan'],
    done: () => ['Updated the plan'],
    many: (n) => `Updated the plan ${times(n)}`,
  },
  skill: {
    live: (f) => [skillOf(f) ? `Using the ${skillOf(f)} skill` : 'Using a skill'],
    done: (f) => [skillOf(f) ? `Used the ${skillOf(f)} skill` : 'Used a skill'],
    many: (n) => `Used ${plural(n, 'skill', 'skills')}`,
  },
  recall: {
    live: (f) => [recallOf(f) ? `Recalling what Otterflo knows about "${recallOf(f)}"` : 'Recalling what Otterflo knows'],
    done: (f) => [recallOf(f) ? `Recalled what Otterflo knows about "${recallOf(f)}"` : 'Recalled what Otterflo knows'],
    many: (n) => `Recalled ${times(n)}`,
  },
  remember: {
    live: (f) => [rememberOf(f) ? `Remembering "${rememberOf(f)}"` : 'Remembering something'],
    done: (f) => [rememberOf(f) ? `Remembered "${rememberOf(f)}"` : 'Remembered something'],
    many: (n) => `Remembered ${plural(n, 'thing', 'things')}`,
  },
  skills: {
    live: () => ['Looking through the skills'],
    done: () => ['Looked through the skills'],
    many: (n) => `Looked through the skills ${times(n)}`,
  },
  save_skill: {
    live: (f) => [skillOf(f) ? `Saving the ${skillOf(f)} skill` : 'Saving a skill'],
    done: (f) => [skillOf(f) ? `Saved the ${skillOf(f)} skill` : 'Saved a skill'],
    many: (n) => `Saved ${plural(n, 'skill', 'skills')}`,
  },
  delete_skill: {
    live: (f) => [skillOf(f) ? `Deleting the ${skillOf(f)} skill` : 'Deleting a skill'],
    done: (f) => [skillOf(f) ? `Deleted the ${skillOf(f)} skill` : 'Deleted a skill'],
    many: (n) => `Deleted ${plural(n, 'skill', 'skills')}`,
  },
  outside: {
    live: () => ['Reaching outside the project folder'],
    done: () => ['Reached outside the project folder'],
    many: (n) => `Reached outside the project folder ${times(n)}`,
  },
  post: {
    live: () => ['Posting a message'],
    done: () => ['Posted a message'],
    many: (n) => `Posted ${plural(n, 'message', 'messages')}`,
  },
  query: {
    live: (f) => [sourceOf(f) ? `Querying ${sourceOf(f)}` : 'Querying a database'],
    done: (f) => [sourceOf(f) ? `Queried ${sourceOf(f)}` : 'Queried a database'],
    many: (n) => `Ran ${plural(n, 'query', 'queries')}`,
    counted: (i, n) => `Running query ${i} of ${n}`,
  },
  source: {
    live: (f) => [sourceOf(f) ? `Getting to know ${sourceOf(f)}` : 'Getting to know a database'],
    done: (f) => [sourceOf(f) ? `Got to know ${sourceOf(f)}` : 'Got to know a database'],
    many: (n) => `Got to know ${plural(n, 'database', 'databases')}`,
  },
  sources: {
    live: () => ['Looking through the databases'],
    done: () => ['Looked through the databases'],
    many: (n) => `Looked through the databases ${times(n)}`,
  },
  instructions: {
    live: () => ['Reading the instructions'],
    done: () => ['Read the instructions'],
    many: (n) => `Read the instructions ${times(n)}`,
  },
  comment: {
    live: (f) => ['Commenting on ', ...some(targets(f, []), 'a file')],
    done: (f) => ['Commented on ', ...some(targets(f, []), 'a file')],
    many: (n) => `Left ${plural(n, 'comment', 'comments')}`,
  },
  comments: {
    live: (f) => ['Reading the comments on ', ...some(targets(f, []), 'a file')],
    done: (f) => ['Read the comments on ', ...some(targets(f, []), 'a file')],
    many: (n) => `Read comments ${times(n)}`,
  },
  resolve_comment: {
    live: () => ['Resolving a comment'],
    done: () => ['Resolved a comment'],
    many: (n) => `Resolved ${plural(n, 'comment', 'comments')}`,
  },
  routine: {
    live: (f) => [routineOf(f) ? `${f.tool.lower === 'create_routine' ? 'Creating' : 'Updating'} the routine "${routineOf(f)}"` : f.tool.lower === 'create_routine' ? 'Creating a routine' : 'Updating a routine'],
    done: (f) => [routineOf(f) ? `${f.tool.lower === 'create_routine' ? 'Created' : 'Updated'} the routine "${routineOf(f)}"` : f.tool.lower === 'create_routine' ? 'Created a routine' : 'Updated a routine'],
    many: (n) => `Changed ${plural(n, 'routine', 'routines')}`,
  },
  routines: {
    live: () => ['Looking through the routines'],
    done: () => ['Looked through the routines'],
    many: (n) => `Looked through the routines ${times(n)}`,
  },
  apps: {
    live: () => ['Looking through your apps'],
    done: () => ['Looked through your apps'],
    many: (n) => `Looked through your apps ${times(n)}`,
  },
  app: {
    live: (f) => [appOf(f) ? `Using ${appOf(f)}` : 'Using an app'],
    done: (f) => [appOf(f) ? `Used ${appOf(f)}` : 'Used an app'],
    many: (n, steps) => {
      const apps = new Set(steps.map(appOf).filter(Boolean));
      return apps.size === 1 ? `Used ${[...apps][0]} ${times(n)}` : `Used apps ${times(n)}`;
    },
  },
  // Never the account's name: not everyone who reads the chat may know it.
  app_rules: {
    live: () => ['Changing what agents may do'],
    done: () => ['Changed what agents may do'],
    many: (n) => `Changed what agents may do ${times(n)}`,
  },
};

/** The folders describe_folder and workspace_map looked at; the whole workspace ("Map the workspace", `/`) is none. */
const folderTargets = (f) =>
  targets(f, ['Describe', 'Map']).filter((part) => (typeof part === 'string' ? part !== 'the workspace' : part.path !== '/'));

const forQuery = (f) => {
  const q = query(f);
  return q ? [` for "${clip(q, 50)}"`] : [];
};

const task = (f, fallback) => {
  const key = taskKeyOf(f);
  return key ? taskPart(key) : fallback;
};

/** "Change 3 files" (the runner's title for a patch of several files) → "3 files". */
const changedFiles = (f) => {
  const count = /^Change (\d+) files$/.exec(f.title)?.[1];
  return count ? `${count} files` : 'a file';
};

const linesCount = (summary) => {
  const match = /\+(\d+)\s*[−-](\d+)/.exec(summary ?? '');
  return match ? { added: Number(match[1]), removed: Number(match[2]) } : null;
};
const linesOf = (summary) => {
  const count = linesCount(summary);
  return count ? `+${count.added} −${count.removed}` : null;
};

const stripVersion = (part) => (typeof part === 'string' ? part.replace(/\s+to version\s+\S+$/i, '') : part);
const toVersion = (f) => {
  const version = num(f.input.version) ?? /to version (\d+)/i.exec(f.title)?.[1];
  return version ? [` to version ${version}`] : [];
};

/** Whether the step deletes a whole artboard: its own id is among the layers' (eight characters, a layer's has six). */
const deletesArtboard = (f) => f.tool.lower === 'design_delete_nodes' && Array.isArray(f.input.oids) && f.input.oids.some((oid) => /^[a-z0-9]{8}$/.test(String(oid)));

const onArtboard = (verb, f) => {
  const board = str(f.input.artboard);
  return board ? `${verb} ${board}` : `${verb} the design`;
};

const pageOf = (f) => {
  const url = str(f.input.url) ?? afterVerb(f.title, ['Fetch', 'Read', 'Open']);
  return url ? clip(hostOf(url), 48) : 'a page';
};

const prOf = (f) => {
  const number = num(f.input.number) ?? num(f.input.pullRequest) ?? /#(\d+)/.exec(f.title)?.[1];
  return number ? `pull request #${number}` : 'a pull request';
};

const keyOf = (f) => {
  const name = str(f.input.name) ?? /^Use (\S+)/.exec(f.title)?.[1] ?? null;
  return name ? name.replace(/\?$/, '') : 'a key';
};

const skillOf = (f) => str(f.input.id) ?? str(f.input.name) ?? str(f.input.skill) ?? str(f.input.title) ?? /^Use the (.+) skill$/.exec(f.title)?.[1] ?? null;

/** What `recall` looked for, cut short. */
const recallOf = (f) => {
  const query = str(f.input.query);
  return query ? clip(query, 48) : null;
};

/** The fact `remember` saved, cut short and without its last period. */
const rememberOf = (f) => {
  const text = str(f.input.text);
  return text ? clip(text.replace(/\.$/, ''), 56) : null;
};

const sourceOf = (f) => str(f.input.source) ?? str(f.input.sourceName) ?? afterVerb(f.title, ['Query', 'Queried', 'Describe']);

const routineOf = (f) => str(f.input.name) ?? quotedIn(f.title) ?? quotedIn(f.generic);

/** The app an app action uses: its provider or account, as the input or the title says. */
function appOf(f) {
  const named = str(f.input.provider) ?? str(f.input.app) ?? str(f.input.account) ?? str(f.input.handle);
  if (named) return named.includes('@') ? named : upperFirst(named);
  const api = str(f.input.api) ?? str(f.input.apiId);
  if (api) return upperFirst(api.split(/[.:/]/)[0]);
  return /\bon (\S+)$/.exec(f.title)?.[1] ?? null;
}

// Tenses, for the titles of tools this doesn't know ----------------------------------------------

/** Imperative verbs and their past and present forms: "Use" → "Used", "Using". */
const VERBS = {
  add: ['Added', 'Adding'],
  ask: ['Asked', 'Asking'],
  build: ['Built', 'Building'],
  call: ['Called', 'Calling'],
  change: ['Changed', 'Changing'],
  check: ['Checked', 'Checking'],
  create: ['Created', 'Creating'],
  delete: ['Deleted', 'Deleting'],
  describe: ['Described', 'Describing'],
  download: ['Downloaded', 'Downloading'],
  draft: ['Drafted', 'Drafting'],
  edit: ['Edited', 'Editing'],
  fetch: ['Fetched', 'Fetching'],
  find: ['Found', 'Finding'],
  get: ['Got', 'Getting'],
  install: ['Installed', 'Installing'],
  list: ['Listed', 'Listing'],
  load: ['Loaded', 'Loading'],
  look: ['Looked', 'Looking'],
  make: ['Made', 'Making'],
  map: ['Mapped', 'Mapping'],
  move: ['Moved', 'Moving'],
  open: ['Opened', 'Opening'],
  post: ['Posted', 'Posting'],
  push: ['Pushed', 'Pushing'],
  query: ['Queried', 'Querying'],
  read: ['Read', 'Reading'],
  remove: ['Removed', 'Removing'],
  rename: ['Renamed', 'Renaming'],
  reply: ['Replied', 'Replying'],
  restore: ['Restored', 'Restoring'],
  run: ['Ran', 'Running'],
  save: ['Saved', 'Saving'],
  search: ['Searched', 'Searching'],
  send: ['Sent', 'Sending'],
  set: ['Set', 'Setting'],
  start: ['Started', 'Starting'],
  test: ['Tested', 'Testing'],
  update: ['Updated', 'Updating'],
  upload: ['Uploaded', 'Uploading'],
  use: ['Used', 'Using'],
  view: ['Viewed', 'Viewing'],
  write: ['Wrote', 'Writing'],
};

/** "Use the Notion API" → "Used the Notion API": past tense where the first word is a verb we know. */
export function pastTense(text) {
  const match = /^(\S+)(.*)$/s.exec(text ?? '');
  if (!match) return text;
  const forms = VERBS[match[1].toLowerCase()];
  if (forms) return `${forms[0]}${match[2]}`;
  // "Running the tests" → "Ran the tests".
  const present = Object.values(VERBS).find(([, ing]) => ing.toLowerCase() === match[1].toLowerCase());
  return present ? `${present[0]}${match[2]}` : text;
}

/** "Run the tests" → "Running the tests", for a description an agent wrote. */
function toPresent(text) {
  const match = /^(\S+)(.*)$/s.exec(text ?? '');
  const forms = match && VERBS[match[1].toLowerCase()];
  return forms ? `${lowerFirst(forms[1])}${match[2]}` : text;
}

function toPast(text) {
  const match = /^(\S+)(.*)$/s.exec(text ?? '');
  const forms = match && VERBS[match[1].toLowerCase()];
  return forms ? `${lowerFirst(forms[0])}${match[2]}` : text;
}

/** An app's MCP server by name: `google-drive` → "Google drive", `gmail` → "Gmail". */
function serverName(server) {
  const known = { gmail: 'Gmail', github: 'GitHub', notion: 'Notion', slack: 'Slack', linear: 'Linear', figma: 'Figma', stripe: 'Stripe' };
  return known[server.toLowerCase()] ?? sentence(server);
}

/**
 * The agent's own title for a tool none of the tables knows, never `server: tool` or an MCP
 * tool's raw name: "mcp__notion__search" → "Search", "notion: search" → "Search".
 */
function ownTitle(f) {
  const title = f.title;
  const looksRaw = !title || title === f.tool.name || /^mcp__/.test(title) || /^[\w.-]+:\s*[\w.-]+$/.test(title) || /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(title);
  if (!looksRaw) return title;
  return sentence(toolOf({ name: title && /^mcp__/.test(title) ? title : f.tool.name, server: f.tool.server }).name) || 'Used a tool';
}

const APP_ACTIONS = {
  send: {
    live: (f) => [`Sending ${f.input.to && Array.isArray(f.input.to) && f.input.to.length > 1 ? `the email to ${f.input.to.length} people` : 'the email'}`],
    done: (f) => [`Sent ${f.input.to && Array.isArray(f.input.to) && f.input.to.length > 1 ? `the email to ${f.input.to.length} people` : 'the email'}`],
    many: (n) => `Sent ${plural(n, 'email', 'emails')}`,
  },
  appsearch: {
    live: (f) => {
      const q = query(f);
      return [q ? `Searching ${serverName(f.tool.server)} for "${clip(q, 40)}"` : `Searching ${serverName(f.tool.server)}`];
    },
    done: (f) => {
      const q = query(f);
      return [q ? `Searched ${serverName(f.tool.server)} for "${clip(q, 40)}"` : `Searched ${serverName(f.tool.server)}`];
    },
    many: (n, steps) => `Searched ${serverName(steps[0]?.tool.server ?? 'the app')} ${times(n)}`,
  },
};

function namesFor(kind) {
  if (NAMES[kind]) return NAMES[kind];
  const [family] = kind.split(':');
  if (APP_ACTIONS[family]) return APP_ACTIONS[family];
  return {
    live: (f) => [ownTitle(f)],
    done: (f) => [pastTense(ownTitle(f))],
    many: (n, steps) => {
      const server = steps[0]?.tool.server ?? '';
      const what = !OWN_SERVERS.has(server) ? serverName(server) : (sentence(steps[0]?.tool.name ?? '') || 'a tool');
      return `Used ${what} ${times(n)}`;
    },
  };
}

// The public names ------------------------------------------------------------------------------

/** Text parts joined: what a name reads as without its links. */
export function partsText(parts) {
  return parts.map((part) => (typeof part === 'string' ? part : part.text)).join('');
}

/** Adjacent strings merged, empty ones dropped, so a name is as few parts as it can be. */
function tidy(parts) {
  const out = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      if (!part) continue;
      if (typeof out.at(-1) === 'string') out[out.length - 1] += part;
      else out.push(part);
    } else if (part && part.text) {
      out.push(part);
    }
  }
  return out;
}

/**
 * One step's name, as parts: `tense` `live` while it runs ("Reading brand.md"), `done` once it
 * ended ("Read brand.md"). Files, folders and tasks are parts of their own.
 */
export function stepName(step, tense = 'done') {
  const f = factsOf(step);
  const names = namesFor(stepKind(step.tool));
  return tidy(tense === 'live' ? names.live(f) : names.done(f));
}

/** One step's name as plain text: what the API's Running list says (`currentStep`). */
export function stepLine(step, tense = 'live') {
  return partsText(stepName(step, tense));
}

/** Several steps of one kind in a row, once done: "Read 3 files", "Searched the web 3 times". */
export function groupName(steps) {
  const first = steps[0];
  if (!first) return '';
  const names = namesFor(stepKind(first.tool));
  return names.many(steps.length, steps.map(factsOf));
}

/**
 * The step an agent is on among several of one kind it started at once: "Reading page 4 of 10".
 * Null for kinds that don't count; the step's own live name says it then.
 */
export function countedName(tool, index, count) {
  const names = namesFor(stepKind(tool));
  return names.counted ? names.counted(index, count) : null;
}
