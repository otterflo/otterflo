// Short, plain titles for steps and approval cards, such as "Read Q4 roadmap.md" or
// "Run npm test", and the input shown on an approval card with secrets removed.
import { clipBytes, clipText, safeText } from '../text.js';
import type { ToolRef } from './permissions.js';

const MAX_TITLE = 80;
/** The most of a tool's input an approval card keeps, as JSON. The API's MCP cards keep as much. */
export const MAX_CARD_INPUT_BYTES = 64 * 1024;
const MAX_DEPTH = 12;
const SECRET_KEY = /(token|secret|password|passwd|api[-_]?key|authorization|cookie|credential|private[-_]?key)/i;

type Input = Record<string, unknown>;

export function stepTitle(ref: ToolRef, input: unknown, workdir: string): string {
  const value = asInput(input);
  const path = (key = 'path') =>
    display(text(value[key]) ?? text(value.filePath) ?? text(value.file_path) ?? text(value.file) ?? text(value.notebook_path), workdir);
  const { name, server } = ref.tool;

  if (server === 'sandbox') {
    switch (name) {
      case 'shell':
        return clip(`Run ${firstLine(commandText(value.command) ?? 'a command')}`);
      case 'read':
        return clip(`Read ${path() ?? 'a file'}`);
      case 'edit':
        return clip(`Edit ${path() ?? 'a file'}`);
      case 'write':
        return clip(`Write ${path() ?? 'a file'}`);
      case 'patch': {
        const files = patchFiles(text(value.patchText) ?? text(value.patch) ?? '');
        if (files.length === 1) return clip(`Change ${display(files[0], workdir)}`);
        return files.length > 1 ? `Change ${files.length} files` : 'Change files';
      }
      case 'glob':
        return clip(`Find files matching ${text(value.pattern) ?? 'a pattern'}`);
      case 'grep':
        return clip(`Search files for "${text(value.pattern) ?? ''}"`);
      case 'webfetch':
        return clip(`Fetch ${host(text(value.url)) ?? 'a web page'}`);
      case 'websearch':
        return clip(`Search the web for "${text(value.query) ?? ''}"`);
      case 'skill': {
        const id = text(value.id) ?? text(value.name);
        return id ? clip(`Use the ${id} skill`) : 'Use a skill';
      }
      case 'external_directory':
        return 'Use files outside the project folder';
    }
  }

  if (server === 'otterflo') {
    const workspacePath = text(value.path);
    switch (name) {
      case 'list_files':
        return clip(`List ${workspacePath && workspacePath !== '/' ? workspacePath : 'the team folders'}`);
      case 'read_file':
        return clip(`Read ${workspacePath ?? 'a workspace file'}`);
      case 'write_file':
        return clip(`Save ${workspacePath ?? 'a workspace file'}`);
      case 'search_files':
        return clip(`Search the workspace for "${text(value.query) ?? ''}"`);
      case 'list_versions':
        return clip(`See versions of ${workspacePath ?? 'a file'}`);
      case 'restore_version':
        return clip(`Restore ${workspacePath ?? 'a file'} to version ${String(value.version ?? '')}`.trim());
    }
  }

  const subject = text(value.path) ?? quoted(text(value.title) ?? text(value.name) ?? text(value.query));
  const base = sentence(name);
  const where = server === 'otterflo' || server === 'opencode' ? '' : ` on ${server}`;
  return clip(`${base}${subject ? ` ${subject}` : ''}${where}`);
}

/** One plain sentence for an approval card. */
export function approvalDetails(ref: ToolRef, input: unknown): string {
  const value = asInput(input);
  const { name, server } = ref.tool;
  if (server === 'sandbox') {
    switch (name) {
      case 'shell':
        return "It runs in the run's sandbox, which has a copy of the project's files.";
      case 'edit':
      case 'write':
      case 'patch':
        return "It changes the sandbox's copy. Changed files are saved to the workspace when the run ends.";
      case 'read':
      case 'glob':
      case 'grep':
        return "It reads the sandbox's copy of the project's files.";
      case 'webfetch':
        return `It downloads ${clipText(text(value.url) ?? 'a page', 200)} from the internet.`;
      case 'websearch':
        return 'It sends the search to a web search service.';
      case 'skill':
        return "It loads the skill's instructions.";
      case 'external_directory':
        return 'It reaches files in the sandbox outside the project folder.';
    }
  }
  if (server === 'otterflo') {
    const path = text(value.path);
    switch (name) {
      case 'write_file':
        return `It saves a new version of ${path ?? 'the file'} in the workspace.`;
      case 'restore_version':
        return `It rewinds ${path ?? 'the file'} in the workspace to an earlier version.`;
      case 'read_file':
        return `It reads ${path ?? 'a file'} from the workspace.`;
    }
    return 'It works in the workspace as the person who started the run.';
  }
  if (server === 'agent' || server === 'opencode') return `It uses the agent's ${name} tool in the sandbox.`;
  return `It calls ${name} on ${server}.`;
}

/** The summary for a step that finished. */
export function successSummary(ref: ToolRef, metadata: unknown): string {
  if (ref.tool.server === 'sandbox' && ref.tool.name === 'shell') {
    const exit = asInput(metadata).exit;
    if (typeof exit === 'number' && exit !== 0) return `Exited with code ${exit}`;
  }
  return 'Done';
}

export function failureSummary(error: unknown): string {
  const value = asInput(error);
  if (value.type === 'aborted') return 'Stopped';
  const message = text(value.message);
  return message ? clip(firstLine(message), 200) : 'Failed';
}

/**
 * A copy of a tool's input for an approval card: secrets hidden, text safe to store, and at most
 * `maxBytes` of JSON. When anything was cut, the copy says so with `inputTruncated: true`, so the
 * card can refuse Allow for an input the person can't see in full. Input that isn't an object
 * comes back as `{ value }`.
 */
export function safeInput(input: unknown, maxBytes = MAX_CARD_INPUT_BYTES): Record<string, unknown> {
  const budget = { left: maxBytes, cut: false };
  const cleaned = cutInput(input ?? {}, 0, budget);
  const out = cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : { value: cleaned };
  return budget.cut ? { ...out, inputTruncated: true } : out;
}

/** One value of an input, within what is left of the budget (bytes of JSON, roughly). */
function cutInput(value: unknown, depth: number, budget: { left: number; cut: boolean }): unknown {
  if (typeof value === 'string') {
    const text = safeText(value);
    const size = Buffer.byteLength(text) + 2;
    if (size <= budget.left) {
      budget.left -= size;
      return text;
    }
    budget.cut = true;
    const room = budget.left - 5;
    budget.left = 0;
    return room > 0 ? `${clipBytes(text, room)}…` : '…';
  }
  if (value === null || typeof value !== 'object') {
    budget.left -= String(JSON.stringify(value) ?? '').length + 1;
    return value;
  }
  if (depth >= MAX_DEPTH) {
    budget.cut = true;
    budget.left -= 5;
    return '…';
  }
  budget.left -= 2;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      if (budget.left <= 0) {
        budget.cut = true;
        break;
      }
      out.push(cutInput(item, depth + 1, budget));
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (budget.left <= 0) {
      budget.cut = true;
      break;
    }
    const name = safeText(key);
    budget.left -= Buffer.byteLength(name) + 4;
    out[name] = SECRET_KEY.test(key) ? '[hidden]' : cutInput(item, depth + 1, budget);
  }
  return out;
}

function asInput(input: unknown): Input {
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Input) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A command as text: a string, or an argv array without a `bash -lc` style wrapper. */
function commandText(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value);
  if (!Array.isArray(value) || !value.every((part) => typeof part === 'string')) return undefined;
  const parts = value as string[];
  const shell = /^(\/(usr\/)?bin\/)?(ba|z)?sh$/.test(parts[0] ?? '') && /^-l?c$/.test(parts[1] ?? '');
  return text(shell ? parts.slice(2).join(' ') : parts.join(' '));
}

function quoted(value: string | undefined): string | undefined {
  return value ? `"${value}"` : undefined;
}

/** A sandbox path relative to the workdir. */
function display(path: string | undefined, workdir: string): string | undefined {
  if (!path) return undefined;
  const base = workdir.replace(/\/+$/, '');
  if (path === base) return '.';
  if (path.startsWith(`${base}/`)) return path.slice(base.length + 1);
  return path;
}

function host(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function patchFiles(patch: string): string[] {
  const files = new Set<string>();
  for (const match of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) files.add((match[1] ?? '').trim());
  return [...files].filter(Boolean);
}

function firstLine(value: string): string {
  const line = value.split('\n')[0] ?? '';
  return value.includes('\n') ? `${line} …` : line;
}

function sentence(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Use a tool';
}

function clip(value: string, max = MAX_TITLE): string {
  return clipText(value.replace(/\s+/g, ' ').trim(), max);
}
