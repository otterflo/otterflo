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

/** The task ID a branch was made for, upper-cased, or null for a branch Otterflo didn't name. */
export function taskIdFromBranch(branch: string): string | null {
  const match = /^otterflo\/([A-Za-z]{2,5}-[0-9]{1,9})(?:-[a-z0-9-]*)?$/.exec(branch);
  return match ? match[1]!.toUpperCase() : null;
}
