// The repos with new work on Files Home (contracts/product-api.md, "Files Home", "Repo changes"):
// what each changed branch is called, for its reader. A chat's title, and the words that made it,
// are for the person whose chat it is, so they never reach anyone else through a branch's name or
// a commit: an agent's leftover work used to be committed under its chat's title, and those commits
// are still there. Framework-free.
import { branchSlug, chatPrefixFromBranch, taskIdFromBranch } from '../../github/lib/branch-names.js';

/** Whose words a branch's name and its automatic commits hold. */
export type BranchOwner =
  /** The reader's own chat. */
  | { kind: 'own'; chatTitle: string | null }
  /** A task the reader can open, named by its title. */
  | { kind: 'task' }
  /** Someone else's chat, shared with the reader or not, or a task they can't open (`chatTitle` null). */
  | { kind: 'theirs'; chatTitle: string | null };

/** The chat a branch belongs to. */
export interface BranchChat {
  title: string | null;
  createdBy: string;
}

/**
 * Whose words a branch holds, for this reader: their own when they made its chat, a task's when they
 * can open the task, else somebody else's.
 */
export function branchOwner(branch: { taskId: string | null; readable: boolean }, chat: BranchChat | undefined, readerId: string): BranchOwner {
  if (chat && chat.createdBy === readerId) return { kind: 'own', chatTitle: chat.title };
  return branch.taskId && branch.readable ? { kind: 'task' } : { kind: 'theirs', chatTitle: chat?.title ?? null };
}

/** Subjects git and Otterflo write themselves, which say nothing about the work: an undo, a move to another machine, a merge, an untitled chat. */
const NOT_WORK = [/^Undo(:| ")/, /^WIP: moved from /, /^Merge (branch|branches|remote-tracking branch|pull request|commit|tag) /, /^Otterflo chat [0-9a-f]{8}$/];

/** The words of a text as a branch's name spells them, uncut. */
const words = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Whether the words of `part` are in `text`, in a row. The last may go on: a slug can end in the middle of a word. */
const contains = (text: string, part: string) => ` ${words(text).join(' ')}`.includes(` ${words(part).join(' ')}`);

/** The slug of the title a conversation had when its branch was made; '' when it had none. */
function slugOf(branch: string): string {
  const id = chatPrefixFromBranch(branch) ? /^otterflo\/chat-[0-9a-f]{8}-?/ : /^otterflo\/[A-Za-z]+-[0-9]+-?/;
  return id.test(branch) ? branch.replace(id, '') : '';
}

/**
 * Whether a commit in someone else's chat may be named: only when the chat's title can be told from
 * the branch's name and is still what it is called, and the subject doesn't hold it. A chat renamed
 * since, or whose title a branch's name can't spell, could have commits under a title nothing here
 * knows, so none of its subjects is shown.
 */
function tellsNoTitle(subject: string, branch: string, chatTitle: string | null): boolean {
  const slug = slugOf(branch);
  if (!slug || branchSlug(chatTitle ?? '') !== slug) return false;
  return !contains(subject, slug) && !contains(subject, chatTitle!);
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A branch's name as a person reads it: `otterflo/DEV-12-fix-the-login-page` is "DEV-12 Fix the login page". Null for one with no words. */
export function readableBranch(branch: string): string | null {
  const title = capital(slugOf(branch).replaceAll('-', ' '));
  const taskId = taskIdFromBranch(branch);
  return [taskId, title].filter(Boolean).join(' ') || null;
}

/**
 * What a branch's changes are called: its pull request's title, else its newest commit's subject,
 * else its chat's title (the reader's own chat's only), else the branch's name made readable.
 */
export function changeTitle(change: { pullTitle: string | null; subjects: readonly string[]; branch: string; repoName: string; owner: BranchOwner }): string {
  const { owner, branch } = change;
  if (change.pullTitle?.trim()) return change.pullTitle.trim();
  const subject = change.subjects.find(
    (each) => each.trim() && !NOT_WORK.some((pattern) => pattern.test(each)) && (owner.kind !== 'theirs' || tellsNoTitle(each, branch, owner.chatTitle)),
  );
  if (subject) return subject.trim();
  if (owner.kind === 'own' && owner.chatTitle?.trim()) return owner.chatTitle.trim();
  return (owner.kind === 'theirs' ? null : readableBranch(branch)) ?? `Changes in ${change.repoName}`;
}
