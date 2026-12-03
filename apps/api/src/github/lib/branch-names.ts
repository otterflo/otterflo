// A task's branch on GitHub (contracts/github.md, "Branches and pull requests"):
// `otterflo/<TASK-ID>-<slug>`. Framework-free.
import { GITHUB_LIMITS } from './github-types.js';

export const BRANCH_PREFIX = 'otterflo/';

/** The title as a branch slug: lowercase letters, digits and dashes, at most 40 characters. */
export function branchSlug(title: string): string {
  const words = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (words.length <= GITHUB_LIMITS.branchSlug) return words;
  const cut = words.slice(0, GITHUB_LIMITS.branchSlug + 1);
  // Cut at the last whole word when there is one.
  const dash = cut.lastIndexOf('-');
  return (dash > 0 ? cut.slice(0, dash) : cut.slice(0, GITHUB_LIMITS.branchSlug)).replace(/-+$/g, '');
}

/** `otterflo/DEV-12-fix-the-login-page`, or `otterflo/DEV-12` for a title with no letters or digits. */
export function taskBranch(taskId: string, title: string): string {
  const slug = branchSlug(title);
  return `${BRANCH_PREFIX}${taskId.toUpperCase()}${slug ? `-${slug}` : ''}`;
}

/** The task ID a branch was made for, upper-cased, or null for a branch Otterflo didn't name (a chat's included). */
export function taskIdFromBranch(branch: string): string | null {
  if (chatPrefixFromBranch(branch)) return null;
  const match = /^otterflo\/([A-Za-z]{2,5}-[0-9]{1,9})(?:-[a-z0-9-]*)?$/.exec(branch);
  return match ? match[1]!.toUpperCase() : null;
}

/** Characters of the chat's id in its branch's name. */
export const CHAT_ID_CHARS = 8;

/**
 * A chat's branch (contracts/github.md, "Chats"): `otterflo/chat-<8 characters of the chat id>-<slug
 * of its title>`, such as `otterflo/chat-4f0e2a77-tidy-the-styles`, or `otterflo/chat-4f0e2a77` for
 * a chat with no title yet. A chat renamed keeps its branch.
 */
export function chatBranch(chatId: string, title: string | null): string {
  const slug = branchSlug(title ?? '');
  return `${BRANCH_PREFIX}chat-${chatId.toLowerCase().slice(0, CHAT_ID_CHARS)}${slug ? `-${slug}` : ''}`;
}

/** The first 8 characters of the chat id a branch was made for, or null for a branch that isn't a chat's. */
export function chatPrefixFromBranch(branch: string): string | null {
  const match = /^otterflo\/chat-([0-9a-f]{8})(?:-[a-z0-9-]*)?$/.exec(branch);
  return match ? match[1]! : null;
}
