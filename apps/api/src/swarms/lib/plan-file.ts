// A standing lead's plan file (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent
// keeps a plan, starts agents for pieces of it and decides what's next across many turns, keeps the
// plan in a file of its person's own, `/My files/plans/<chat title>.md`. Each wake reads it first, so a
// long conversation's thread survives context limits. Framework-free.
import { MY_FILES } from '../../my-files/lib/my-files.js';

/** A chat with no title yet: its plan file's name. */
export const UNTITLED_PLAN = 'Untitled chat';
/** At most this many characters of the title name the file. */
const MAX_NAME = 120;

/** The plan file's name: the chat's title, with what a file name can't hold made spaces. */
export function planFileName(title: string | null): string {
  const cleaned = (title ?? '')
    .replace(/[/\\\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  const name = (cleaned || UNTITLED_PLAN).slice(0, MAX_NAME).trim();
  return `${name}.md`;
}

/** The chat's plan file, in its person's My files. */
export function planPathOf(title: string | null): string {
  return `/${MY_FILES}/plans/${planFileName(title)}`;
}

/** Whether a workspace path is this plan file, regardless of case and doubled slashes. */
export function isPlanPath(path: string, plan: string): boolean {
  const normal = `/${path.split('/').filter(Boolean).join('/')}`;
  return normal.toLowerCase() === plan.toLowerCase();
}
