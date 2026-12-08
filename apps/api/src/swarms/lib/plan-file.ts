// A standing lead's plan file (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent
// keeps a plan, starts agents for pieces of it and decides what's next across many turns, keeps the
// plan in a file of its person's own, `/Private/plans/<chat title> (<chat id>).md` (`/My files/…`
// before 2026-12-08, which still finds it). The id keeps it
// the chat's own: two chats with the same title (or none) never share one. Each wake reads it
// first, so a long conversation's thread survives context limits. Framework-free.
import { isMyFilesName, MY_FILES } from '../../my-files/lib/my-files.js';

/** A chat with no title yet: its plan file's name. */
export const UNTITLED_PLAN = 'Untitled chat';
/** At most this many characters of the title name the file. */
const MAX_NAME = 120;
/** And at most this many bytes, so the whole name stays inside storage's 255. */
const MAX_NAME_BYTES = 180;

/** The plan file's name: the chat's title, with what a file name can't hold made spaces, then the chat's id. */
export function planFileName(title: string | null, chatId: string): string {
  const cleaned = (title ?? '')
    .replace(/[/\\\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  let name = '';
  let bytes = 0;
  for (const character of Array.from(cleaned || UNTITLED_PLAN).slice(0, MAX_NAME)) {
    bytes += Buffer.byteLength(character, 'utf8');
    if (bytes > MAX_NAME_BYTES) break;
    name += character;
  }
  return `${name.trim()} (${chatId.toLowerCase()}).md`;
}

/** The chat's plan file, in its person's own files. */
export function planPathOf(title: string | null, chatId: string): string {
  return `/${MY_FILES}/plans/${planFileName(title, chatId)}`;
}

/** A path with the person root's old name read as its new one, its slashes made single, in lower case. */
const planKey = (path: string): string => {
  const names = path.split('/').filter(Boolean);
  if (names[0] !== undefined && isMyFilesName(names[0])) names[0] = MY_FILES;
  return `/${names.join('/')}`.toLowerCase();
};

/** Whether a workspace path is this plan file, regardless of case, doubled slashes and the root's old name (`/My files/plans/…`). */
export function isPlanPath(path: string, plan: string): boolean {
  return planKey(path) === planKey(plan);
}

/** Whether a path may be a plan file (in the person's own `plans` folder), before its chat's title is read. */
export const mayBePlanPath = (path: string): boolean => planKey(path).startsWith(`/${MY_FILES.toLowerCase()}/plans/`);
