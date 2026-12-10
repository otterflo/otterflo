// What an approval card says for a tool call the MCP server holds: a short title ("Save
// plan.md"), one plain sentence ("OpenCode wants to save /General/plan.md.") and the input with
// secrets removed. The runner words the cards it makes the same way, and the built-in agent
// redacts its steps' input the same way (apps/agent/src/redact.ts). Everything here is stored in run events,
// so it goes through safe-text: Postgres refuses NUL and half an emoji. Framework-free.
import { createHash } from 'node:crypto';
import { clipText, safeText } from '../../common/lib/safe-text.js';
import { base64MediaType, isUtf8Text, sizeWords } from './file-bytes.js';

type Args = Record<string, unknown>;

const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;

/** The most of a tool's input a card keeps, as UTF-8 JSON: what a run event takes. */
export const MAX_INPUT_BYTES = 64 * 1024;
/** Beyond these, values are cut too. Tool schemas keep real inputs far below them. */
const MAX_ITEMS = 500;
const MAX_KEYS = 200;
const MAX_DEPTH = 8;
/**
 * In characters. Each is at most two UTF-16 units, so titles stay under the run event's 200
 * and details under its 500, and nothing cuts them again.
 */
const MAX_TITLE = 80;
const MAX_DETAILS = 240;

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (Number.isFinite(value) ? (value as number) : null);
const title = (text: string) => clipText(text, MAX_TITLE);

/** "/General/notes/Q4 roadmap.md" → "Q4 roadmap.md". */
function fileName(path: string | null): string {
  if (!path || path === '/') return 'the team folders';
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/** "write_file" → "Write file". */
function humanize(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

export function approvalTitle(tool: string, args: Args): string {
  const path = str(args.path);
  switch (tool) {
    case 'write_file':
      return title(`Save ${fileName(path)}`);
    case 'restore_version':
      return title(`Restore ${fileName(path)} to version ${num(args.version) ?? '?'}`);
    case 'read_file':
      return title(`Read ${fileName(path)}`);
    case 'list_files':
      return title(path && path !== '/' ? `List ${fileName(path)}` : 'List the team folders');
    case 'search_files':
      return title(`Search for "${str(args.query) ?? ''}"`);
    case 'list_versions':
      return title(`List versions of ${fileName(path)}`);
    case 'create_task':
      return title(`Create task "${str(args.title) ?? 'untitled'}"`);
    case 'update_task':
      return title(`Update task ${str(args.id) ?? ''}`.trim());
    case 'get_task':
      return title(`Read task ${str(args.id) ?? ''}`.trim());
    case 'read_document':
      return title(`Read ${fileName(path)}`);
    case 'convert_document':
      return title(`Save ${fileName(str(args.outputPath))}`);
    // contracts/model-routing.md, "Images".
    case 'generate_image':
      return title(str(args.saveTo) ? `Make an image: ${fileName(str(args.saveTo))}` : 'Make an image');
    case 'delete_chat':
      return 'Delete a chat';
    case 'update_chat':
      return args.archived === true ? 'Archive a chat' : args.pinned === true ? 'Pin a chat' : 'Change a chat in your lists';
    case 'list_tasks':
      return 'List tasks';
    case 'next_task':
      return 'Find the next task';
    // Skills (contracts/skills.md, "The `skill` rule", "MCP tools for changes").
    case 'use_skill':
      return title(`Use the ${str(args.skill) ?? 'a'} skill?`);
    case 'list_skills':
      return 'Look through the skills';
    case 'save_skill':
      return title(str(args.skill) ? `Change the ${str(args.skill)} skill` : `Save the ${str(args.title) ?? 'new'} skill`);
    case 'delete_skill':
      return title(`Delete the ${str(args.skill) ?? 'a'} skill`);
    default:
      return title(humanize(tool));
  }
}

/** What a card says, when a tool words it from more than its input. */
export interface CardText {
  title: string;
  details: string;
}

/** The chat a delete_chat card is about, as the person it asks sees it. */
export interface DeleteChatFacts {
  /** Null: "New chat". */
  title: string | null;
  /** False when the chat isn't shared with them (an owner or admin): its title stays hidden. */
  readable: boolean;
  creatorName: string;
  /** People it is shared with, not counting its creator. */
  memberCount: number;
}

/**
 * delete_chat's card (contracts/product-api.md, "Pin, archive and delete"): which chat, by its
 * title (or "a chat by <creator> you can't open"), and who else loses it.
 */
export function deleteChatCard(agentName: string, chat: DeleteChatFacts): CardText {
  const name = chat.readable ? `“${chat.title?.trim() || 'New chat'}”` : `a chat by ${chat.creatorName} you can't open`;
  const people = chat.memberCount === 1 ? '1 person' : `${chat.memberCount} people`;
  return {
    title: title(`Delete ${name}${chat.memberCount ? `, shared with ${people}` : ''}`),
    details: clipText(
      chat.memberCount
        ? `${agentName} wants to delete ${name} for everyone: it's shared with ${people}. It can't be undone.`
        : `${agentName} wants to delete ${name}. It isn't shared with anyone. It can't be undone.`,
      MAX_DETAILS,
    ),
  };
}

export function approvalDetails(agentName: string, tool: string, args: Args): string {
  const path = str(args.path);
  const sentence = (() => {
    switch (tool) {
      case 'write_file':
        return `${agentName} wants to save ${path ?? 'a file'}.`;
      case 'restore_version':
        return `${agentName} wants to restore ${path ?? 'a file'} to version ${num(args.version) ?? '?'}.`;
      case 'create_task':
        return `${agentName} wants to create the task "${str(args.title) ?? 'untitled'}".`;
      case 'update_task':
        return `${agentName} wants to update ${str(args.id) ?? 'a task'}.`;
      case 'convert_document':
        return `${agentName} wants to save ${str(args.outputPath) ?? 'a file'}, made from ${path ?? 'a file'}.`;
      case 'generate_image':
        return `${agentName} wants to make an image (it costs a few cents)${str(args.saveTo) ? ` and save it as ${str(args.saveTo)}` : ''}${str(args.designId) ? ` and add it to the design ${str(args.designId)}` : ''}: "${clipText(str(args.prompt) ?? '', 120)}".`;
      case 'delete_chat':
        return `${agentName} wants to delete a chat for everyone it's shared with. It can't be undone.`;
      case 'use_skill':
        return "It loads the skill's instructions.";
      case 'save_skill':
        return `${agentName} wants to ${str(args.skill) ? `change the ${str(args.skill)} skill` : `save a skill: ${str(args.title) ?? 'untitled'}`}. ${str(args.reason) ?? ''}`.trim();
      case 'delete_skill':
        return `${agentName} wants to delete the ${str(args.skill) ?? ''} skill: its folder goes to Files' trash, where it can be restored. ${str(args.reason) ?? ''}`.trim();
      default:
        return `${agentName} wants to use ${humanize(tool)}.`;
    }
  })();
  return clipText(sentence, MAX_DETAILS);
}

/** At most `limit` characters of a string, made safe. Notes in `cut` when something went. */
function cutString(value: string, limit: number, cut: { any: boolean }): string {
  // A character is at most two UTF-16 units: never look at more of a long string than that.
  const head = value.length > 2 * limit + 2 ? value.slice(0, 2 * limit + 2) : value;
  const kept = clipText(head, limit);
  if (head !== value || kept !== safeText(head)) cut.any = true;
  return kept;
}

function clean(value: unknown, depth: number, limit: number, cut: { any: boolean }): unknown {
  if (typeof value === 'string') return cutString(value, limit, cut);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) {
    cut.any = true;
    return '…';
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ITEMS) cut.any = true;
    return value.slice(0, MAX_ITEMS).map((item) => clean(item, depth + 1, limit, cut));
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_KEYS) cut.any = true;
  return Object.fromEntries(
    entries
      .slice(0, MAX_KEYS)
      // A top-level file is shown already (withFileShown); one deeper, by its size.
      .map(([key, item]) => [safeText(key), SECRET_KEY.test(key) ? '[removed]' : key === BASE64_KEY && typeof item === 'string' && depth > 0 ? base64Summary(item) : clean(item, depth + 1, limit, cut)]),
  );
}

/** write_file's binary content (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';

/**
 * A call's input as a card shows it, a file sent as base64 included (contracts/agent-runs.md,
 * "Files as base64"). Text, which is what write_file writes it as, is shown as `content` and cut as
 * text is, so a card for more than it shows can't be allowed unseen. Other bytes are shown by
 * their name, size, type and a short hash: there is nothing to read in them.
 */
function withFileShown(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const { [BASE64_KEY]: base64, ...rest } = input as Record<string, unknown>;
  if (typeof base64 !== 'string') return input;
  const bytes = Buffer.from(base64, 'base64');
  if (isUtf8Text(bytes)) return { ...rest, content: bytes.toString('utf8') };
  return { ...rest, [BASE64_KEY]: binarySummary(typeof rest.path === 'string' ? rest.path : null, bytes) };
}

/** "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]". */
export function binarySummary(path: string | null, bytes: Uint8Array): string {
  const name = path?.split('/').filter(Boolean).pop() ?? null;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return `[a binary file: ${name ? `${name}, ` : ''}${sizeWords(bytes.length)}, ${base64MediaType(name ?? '', bytes)}, sha256 ${hash}]`;
}

/**
 * A file sent as base64 deeper in an input than a card reads it: its size, never its bytes, so a
 * card for one is never cut.
 */
function base64Summary(value: string): string {
  const compact = value.replace(/\s+/g, '');
  const bytes = Math.max(0, Math.floor((compact.length * 3) / 4) - (compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0));
  return `[a binary file of ${bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`}]`;
}

/** The input with secrets removed and strings cut to `limit` characters, flagged when anything was cut. */
function redactedWithin(input: unknown, limit: number): Record<string, unknown> {
  const cut = { any: false };
  const cleaned = clean(input ?? {}, 0, limit, cut);
  const object = cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : { value: cleaned };
  return cut.any ? { ...object, inputTruncated: true } : object;
}

const fits = (value: unknown) => Buffer.byteLength(JSON.stringify(value)) <= MAX_INPUT_BYTES;

/**
 * A copy of a tool's input that is safe to show and store: secrets removed, and as much of the
 * rest as fits in MAX_INPUT_BYTES of JSON. When anything was cut it carries `inputTruncated:
 * true`, so a card can say the person isn't seeing everything, or refuse to allow it.
 */
export function redactInput(given: unknown): Record<string, unknown> {
  const input = withFileShown(given);
  const whole = redactedWithin(input, MAX_INPUT_BYTES);
  if (fits(whole)) return whole;
  // Cut long strings to the longest length that still fits.
  let shortest = 1;
  let longest = MAX_INPUT_BYTES - 1;
  let best: Record<string, unknown> | null = null;
  while (shortest <= longest) {
    const limit = Math.floor((shortest + longest) / 2);
    const candidate = redactedWithin(input, limit);
    if (fits(candidate)) {
      best = candidate;
      shortest = limit + 1;
    } else {
      longest = limit - 1;
    }
  }
  return best ?? { note: 'The input was too large to show.', inputTruncated: true };
}
