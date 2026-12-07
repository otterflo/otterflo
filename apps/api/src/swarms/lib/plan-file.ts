// A standing lead's plan file (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent
// keeps a plan, starts agents for pieces of it and decides what's next across many turns, keeps the
// plan in a file of its person's own, `/My files/plans/<chat title> (<chat id>).md`. The id keeps it
// the chat's own: two chats with the same title (or none) never share one. Each wake reads it
// first, so a long conversation's thread survives context limits. Framework-free.
import { MY_FILES } from '../../my-files/lib/my-files.js';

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

/** The chat's plan file, in its person's My files. */
export function planPathOf(title: string | null, chatId: string): string {
  return `/${MY_FILES}/plans/${planFileName(title, chatId)}`;
}

/** Whether a workspace path is this plan file, regardless of case and doubled slashes. */
export function isPlanPath(path: string, plan: string): boolean {
  const normal = `/${path.split('/').filter(Boolean).join('/')}`;
  return normal.toLowerCase() === plan.toLowerCase();
}
