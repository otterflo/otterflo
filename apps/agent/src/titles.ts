// Short, plain words for what the agent does: step titles ("Read Q4 roadmap.md") and step
// summaries ("Saved version 3"), the kind of each step, and the paths a call changed.

import { clipText } from '@otterflo/policy';

type Args = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (Number.isFinite(value) ? (value as number) : null);

/** "/General/notes/Q4 roadmap.md" → "Q4 roadmap.md"; the team folders for "/". */
export function fileName(path: string | null): string {
  if (!path || path === '/') return 'the team folders';
  const parts = path.split('/').filter(Boolean);
  return parts.at(-1) ?? path;
}

const clip = (text: string, max = 80) => clipText(text, max);

/** "write_file" → "Write file". */
export function humanize(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

export function stepTitle(tool: string, args: Args, toolTitle?: string): string {
  const path = str(args.path);
  switch (tool) {
    case 'read_file':
      return clip(`Read ${fileName(path)}${num(args.version) ? ` (version ${args.version})` : ''}`);
    case 'write_file':
      return clip(`Save ${fileName(path)}`);
    case 'list_files':
      return clip(path && path !== '/' ? `List ${fileName(path)}` : 'List the team folders');
    case 'search_files':
      return clip(`Search for "${str(args.query) ?? ''}"`);
    case 'list_versions':
      return clip(`List versions of ${fileName(path)}`);
    case 'restore_version':
      return clip(`Restore ${fileName(path)} to version ${num(args.version) ?? '?'}`);
    case 'move_file':
    case 'move':
      return clip(`Move ${fileName(str(args.from) ?? path)}`);
    case 'delete_file':
    case 'delete':
      return clip(`Delete ${fileName(path)}`);
    case 'list_tasks':
      return 'List tasks';
    case 'get_task':
      return clip(`Read task ${str(args.id) ?? str(args.taskId) ?? ''}`.trim());
    case 'create_task':
      return clip(`Create task "${str(args.title) ?? 'untitled'}"`);
    case 'update_task':
      return clip(`Update task ${str(args.id) ?? str(args.taskId) ?? ''}`.trim());
    case 'next_task':
      return 'Find the next task';
    case 'workspace_map':
      // contracts/workspace-map.md
      return clip(path && path !== '/' ? `Map ${fileName(path)}` : 'Map the workspace');
    case 'describe_folder':
      return clip(`Describe ${fileName(path)}`);
    case 'read_document': {
      // contracts/documents.md
      const part = str(args.sheet) ?? (str(args.pages) ? `pages ${str(args.pages)}` : null) ?? (str(args.rows) ? `rows ${str(args.rows)}` : null);
      return clip(`Read ${fileName(path)}${part ? ` (${part})` : ''}`);
    }
    case 'convert_document':
      return clip(`Save ${fileName(str(args.outputPath))}`);
    case 'post_message':
      // A run with posts talks to people (contracts/agent-runs.md, "Posts and the session").
      return 'Post a message';
    default:
      return clip(toolTitle ?? humanize(tool));
  }
}

export type ToolKind = 'read' | 'search' | 'edit' | 'move' | 'delete' | 'execute' | 'other';

/**
 * The agent's own tools in its sandbox (contracts/builtin-agent.md, "Sandbox tools"), by Pi's name:
 * the rule key the runner classifies coding agents' tools by (`_meta.otterflo.tool`, with server
 * `sandbox`), and the ACP kind.
 */
export const SANDBOX_TOOLS: Readonly<Record<string, { key: string; kind: ToolKind }>> = {
  bash: { key: 'shell', kind: 'execute' },
  read: { key: 'read', kind: 'read' },
  edit: { key: 'edit', kind: 'edit' },
  write: { key: 'edit', kind: 'edit' },
  grep: { key: 'grep', kind: 'search' },
  find: { key: 'glob', kind: 'search' },
  ls: { key: 'glob', kind: 'read' },
  // Background commands (contracts/builtin-agent.md, "Background commands"): all `shell`.
  command_output: { key: 'shell', kind: 'execute' },
  stop_command: { key: 'shell', kind: 'execute' },
};

/** The agent's live checklist (contracts/builtin-agent.md, "Checklist"): an ACP plan, never a step. */
export const CHECKLIST_TOOL = 'update_checklist';

/** A command as a step title shows it: its first line, short. */
const shortCommand = (command: string | null) => clipText((command ?? '').split('\n')[0]!.trim(), 60) || 'a command';

/** The tool that runs a script calling the other tools (Pi's code mode). */
export const CODEMODE_TOOL = 'codemode';

/**
 * A sandbox tool's or a script's title: "Run npm test", "Read sales.csv", "Run a script".
 * `commandOf` names a background command by its id.
 */
export function sandboxTitle(tool: string, args: Args, commandOf: (id: unknown) => string | null = () => null): string {
  const path = str(args.path);
  const name = path ? fileName(path) : null;
  switch (tool) {
    case 'bash': {
      const command = str(args.command);
      if (args.background === true) return clip(`Running in background: ${shortCommand(command)}`);
      return clip(command ? `Run ${command.split('\n')[0]}` : 'Run a command');
    }
    case 'command_output':
      return clip(`Checking ${shortCommand(commandOf(args.commandId))}`);
    case 'stop_command':
      return clip(`Stopping ${shortCommand(commandOf(args.commandId))}`);
    case 'read':
      return clip(`Read ${name ?? 'a file'}`);
    case 'edit':
      return clip(`Edit ${name ?? 'a file'}`);
    case 'write':
      return clip(`Write ${name ?? 'a file'}`);
    case 'grep':
      return clip(`Search files for "${str(args.pattern) ?? ''}"`);
    case 'find':
      return clip(`Find files "${str(args.pattern) ?? ''}"`);
    case 'ls':
      return clip(name ? `List ${name}` : 'List the working folder');
    case CODEMODE_TOOL:
      return 'Run a script';
    default:
      return clip(humanize(tool));
  }
}

const KINDS: Record<string, ToolKind> = {
  read_file: 'read',
  list_files: 'read',
  list_versions: 'read',
  list_tasks: 'read',
  get_task: 'read',
  next_task: 'read',
  search_files: 'search',
  write_file: 'edit',
  restore_version: 'edit',
  create_task: 'edit',
  update_task: 'edit',
  read_document: 'read',
  convert_document: 'edit',
  move_file: 'move',
  move: 'move',
  delete_file: 'delete',
  delete: 'delete',
};

/** The ACP kind of a tool call, for display only: the runner goes by the tool's name. */
export function toolKind(tool: string, readOnly: boolean): ToolKind {
  return KINDS[tool] ?? (readOnly ? 'read' : 'other');
}

/** The first JSON object in an MCP tool result (`{ content: [{ type: 'text', text }] }`), if any. */
export function resultJson(result: unknown): Record<string, unknown> | null {
  if (result && typeof result === 'object' && !Array.isArray(result) && !('content' in result)) return result as Record<string, unknown>;
  const content = (result as { content?: Array<{ type?: string; text?: string }> } | null)?.content;
  const text = content?.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The text of an MCP tool result, for one that failed. */
export function resultText(result: unknown): string | null {
  const content = (result as { content?: Array<{ type?: string; text?: string }> } | null)?.content;
  return content?.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text ?? null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function stepSummary(tool: string, result: unknown): string {
  const json = resultJson(result);
  if (!json) return 'Done';
  if (num(json.restoredFrom) && num(json.version)) return `Restored version ${json.restoredFrom} as version ${json.version}`;
  if (tool === 'post_message' && json.posted === true) return 'Posted';
  if ((tool === 'write_file' || tool === 'convert_document') && num(json.version)) return json.created ? 'Created version 1' : `Saved version ${json.version}`;
  if (tool === 'read_document') {
    if (num(json.pages)) return plural(json.pages as number, 'page');
    if (num(json.slides)) return plural(json.slides as number, 'slide');
    if (Array.isArray(json.sheets)) return plural(json.sheets.length, 'sheet');
    return 'Read';
  }
  if (Array.isArray(json.entries)) return plural(json.entries.length, 'item');
  if (Array.isArray(json.matches)) return plural(json.matches.length, 'match').replace('matchs', 'matches');
  if (Array.isArray(json.versions)) return plural(json.versions.length, 'version');
  if (Array.isArray(json.tasks)) return plural(json.tasks.length, 'task');
  if (num(json.version)) return `Version ${json.version}`;
  if (str(json.id)) return String(json.id);
  return 'Done';
}

/** The first line of an error, at most 300 characters. */
export function errorSummary(error: unknown): string {
  const message =
    resultText(error) ??
    (error as { message?: unknown } | null)?.message ??
    (error as { error?: { message?: unknown } } | null)?.error?.message ??
    (typeof error === 'string' ? error : 'The tool failed.');
  return clip(String(message).split('\n')[0]!, 300);
}

/** The workspace paths a successful call changed. */
export function changedPaths(args: Args, result: unknown): string[] {
  const json = resultJson(result) ?? {};
  const paths = [str(json.path), str(json.to), str(json.from) ? null : str(args.path), str(args.to)].filter(
    (path): path is string => !!path && path.startsWith('/'),
  );
  return [...new Set(paths)];
}
