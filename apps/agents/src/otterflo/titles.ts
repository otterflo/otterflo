// Short, plain words for what the agent does: step titles ("Read Q4 roadmap.md"), step
// summaries ("Version 3") and approval cards ("Otterflo wants to save /General/plan.md.").

import { clipText } from '../text.js';

type Args = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (Number.isFinite(value) ? (value as number) : null);

/** The most characters each value of a step's `input` keeps. */
export const STEP_INPUT_CHARS = 4096;
/** A list with more items than this is left out of a step's `input` whole, never cut. */
export const STEP_INPUT_ITEMS = 100;

/**
 * A tool call's arguments as `step.started` carries them in `input`: every argument that is a
 * string or a list of strings, each value cut to 4,096 characters. The API reads where the call
 * works from it (paths, teams, task IDs) to record the share roots a chat's steps use, and never
 * stores or forwards it (contracts/agent-runs.md, "Events"). Other values are left out, and so
 * is a list of more than 100 items, so the API never works from part of a list: a location it
 * needs and doesn't find counts as every folder the person can open.
 */
export function stepInput(args: Args): Record<string, string | string[]> {
  const input: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      input[key] = clipText(value, STEP_INPUT_CHARS);
    } else if (Array.isArray(value) && value.length <= STEP_INPUT_ITEMS && value.every((item) => typeof item === 'string')) {
      input[key] = value.map((item: string) => clipText(item, STEP_INPUT_CHARS));
    }
  }
  return input;
}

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
    default:
      return clip(toolTitle ?? humanize(tool));
  }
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function stepSummary(tool: string, result: unknown): string {
  const json = resultJson(result);
  if (!json) return 'Done';
  if (num(json.restoredFrom) && num(json.version)) return `Restored version ${json.restoredFrom} as version ${json.version}`;
  if (tool === 'write_file' && num(json.version)) return json.created ? 'Created version 1' : `Saved version ${json.version}`;
  if (Array.isArray(json.entries)) return plural(json.entries.length, 'item');
  if (Array.isArray(json.matches)) return plural(json.matches.length, 'match').replace('matchs', 'matches');
  if (Array.isArray(json.versions)) return plural(json.versions.length, 'version');
  if (Array.isArray(json.tasks)) return plural(json.tasks.length, 'task');
  if (num(json.version)) return `Version ${json.version}`;
  if (str(json.id)) return String(json.id);
  return 'Done';
}

export function errorSummary(error: unknown): string {
  const message =
    (error as { message?: unknown } | null)?.message ??
    (error as { error?: { message?: unknown } } | null)?.error?.message ??
    (typeof error === 'string' ? error : 'The tool failed.');
  return clip(String(message).split('\n')[0]!, 300);
}

/** The approval card's sentence. */
export function approvalDetails(agentName: string, tool: string, args: Args, toolTitle?: string): string {
  const path = str(args.path);
  switch (tool) {
    case 'write_file':
      return `${agentName} wants to save ${path ?? 'a file'}.`;
    case 'restore_version':
      return `${agentName} wants to restore ${path ?? 'a file'} to version ${num(args.version) ?? '?'}.`;
    case 'move_file':
    case 'move':
      return `${agentName} wants to move ${str(args.from) ?? path ?? 'a file'} to ${str(args.to) ?? 'another folder'}.`;
    case 'delete_file':
    case 'delete':
      return `${agentName} wants to delete ${path ?? 'a file'}.`;
    case 'create_task':
      return `${agentName} wants to create the task "${str(args.title) ?? 'untitled'}".`;
    case 'update_task':
      return `${agentName} wants to update ${str(args.id) ?? str(args.taskId) ?? 'a task'}.`;
    default:
      return `${agentName} wants to use ${toolTitle ?? humanize(tool)}.`;
  }
}

/** The workspace paths a successful call changed. */
export function changedPaths(args: Args, result: unknown): string[] {
  const json = resultJson(result) ?? {};
  const paths = [str(json.path), str(json.to), str(json.from) ? null : str(args.path), str(args.to)].filter(
    (path): path is string => !!path && path.startsWith('/'),
  );
  return [...new Set(paths)];
}
