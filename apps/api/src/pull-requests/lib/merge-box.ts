// The merge box (contracts/pull-request-review.md, "MergeBox"): its state from GitHub's
// `mergeStateStatus`, the checks and the reviews; its lines; only the methods the repo allows; and
// "Merge when checks pass" only while checks are pending, the repo allows auto-merge, it isn't on
// yet and the viewer can merge. Framework-free.
import type { MergeBox, MergeBoxState, MergeLine, MergeMethod, PullCheck, PullPerson } from './pull-types.js';
import { nameOf } from './pull-people.js';

/** The order the methods are listed in. */
export const METHOD_ORDER: readonly MergeMethod[] = ['squash', 'merge', 'rebase'];

export const METHOD_WORDS: Record<MergeMethod, string> = {
  squash: 'Squash and merge',
  merge: 'Create a merge commit',
  rebase: 'Rebase and merge',
};

/** The repo's allowed methods, in order. */
export function allowedMethods(repo: { squashMergeAllowed?: boolean | null; mergeCommitAllowed?: boolean | null; rebaseMergeAllowed?: boolean | null }): MergeMethod[] {
  return METHOD_ORDER.filter((method) => (method === 'squash' ? repo.squashMergeAllowed : method === 'merge' ? repo.mergeCommitAllowed : repo.rebaseMergeAllowed) !== false);
}

/** A check that ended without passing. */
export function checkFailed(check: Pick<PullCheck, 'status' | 'conclusion'>): boolean {
  return check.status === 'completed' && !!check.conclusion && !['success', 'neutral', 'skipped'].includes(check.conclusion);
}

export function checkPassed(check: Pick<PullCheck, 'status' | 'conclusion'>): boolean {
  return check.status === 'completed' && (!check.conclusion || ['success', 'neutral', 'skipped'].includes(check.conclusion));
}

export interface MergeInput {
  repo: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  /** GitHub's `mergeStateStatus`: CLEAN, HAS_HOOKS, UNSTABLE, BLOCKED, BEHIND, DIRTY, DRAFT, UNKNOWN. */
  mergeStateStatus: string | null;
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null;
  baseBranch: string;
  checks: readonly PullCheck[];
  /** The latest review of each person. */
  reviews: ReadonlyArray<{ state: 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'waiting'; person: PullPerson | null }>;
  methods: MergeMethod[];
  autoMergeAllowed: boolean;
  autoMerge: { method: MergeMethod; by: PullPerson | null; at: string } | null;
  behindBy: number | null;
  baseCommits: Array<{ sha: string; subject: string }>;
  conflicts: { files: string[]; more: number } | null;
  viewerCanMerge: boolean;
  mergedBy: PullPerson | null;
  mergedWith: MergeMethod | null;
}

/** The merge box as the page draws it. */
export function mergeBox(input: MergeInput): MergeBox {
  const status = (input.mergeStateStatus ?? 'UNKNOWN').toUpperCase();
  const failed = input.checks.filter(checkFailed);
  const pending = input.checks.filter((check) => check.status !== 'completed');
  const requiredFailed = failed.filter((check) => check.required);
  const state = boxState(input, status, failed.length > 0, pending.length > 0);
  const failedCheck = state === 'checks_failed' ? (requiredFailed[0] ?? failed[0])?.name ?? null : null;
  const box: MergeBox = {
    state,
    title: '',
    message: null,
    lines: input.state === 'open' ? lines(input, failed, pending) : [],
    methods: input.methods,
    autoMerge: {
      allowed: input.autoMergeAllowed,
      shown: state === 'checks_pending' && input.autoMergeAllowed && !input.autoMerge && input.viewerCanMerge && input.methods.length > 0,
      enabled: input.autoMerge,
    },
    behindBy: input.behindBy,
    baseCommits: input.baseCommits,
    conflicts: state === 'conflicts' ? input.conflicts : null,
    failedCheck,
    mergedBy: input.mergedBy,
    mergedWith: input.mergedWith,
  };
  const words = wordsFor(box, input, failed);
  box.title = words.title;
  box.message = words.message;
  return box;
}

function boxState(input: MergeInput, status: string, failed: boolean, pending: boolean): MergeBoxState {
  if (input.state === 'merged') return 'merged';
  if (input.state === 'closed') return 'closed';
  if (input.draft || status === 'DRAFT') return 'draft';
  switch (status) {
    case 'CLEAN':
    case 'HAS_HOOKS':
    case 'UNSTABLE':
      return 'ready';
    case 'BEHIND':
      return 'behind';
    case 'DIRTY':
      return 'conflicts';
    case 'BLOCKED':
      if (failed) return 'checks_failed';
      if (pending) return 'checks_pending';
      if (input.reviewDecision === 'review_required' || input.reviewDecision === 'changes_requested') return 'review_required';
      return 'blocked';
    default:
      return 'unknown';
  }
}

function wordsFor(box: MergeBox, input: MergeInput, failed: readonly PullCheck[]): { title: string; message: string | null } {
  const base = input.baseBranch;
  switch (box.state) {
    case 'ready': {
      const notRequired = failed.filter((check) => !check.required).length;
      return { title: 'Ready to merge', message: notRequired ? `${notRequired} ${notRequired === 1 ? "check failed that isn't" : "checks failed that aren't"} required` : null };
    }
    case 'checks_pending':
      return { title: 'Checks running', message: 'Waiting for checks' };
    case 'checks_failed':
      return { title: `A required check failed: ${box.failedCheck ?? 'a check'}`, message: null };
    case 'review_required': {
      const requested = input.reviews.filter((review) => review.state === 'changes_requested').map((review) => nameOf(review.person));
      return input.reviewDecision === 'changes_requested' && requested.length
        ? { title: `Changes requested by ${listOf(requested)}`, message: null }
        : { title: 'Waiting for an approval', message: null };
    }
    case 'blocked':
      return { title: 'Merging is blocked', message: `GitHub blocks merging: one of ${input.repo}'s rules isn't met yet.` };
    case 'behind': {
      const count = input.behindBy;
      return { title: count ? `This branch is ${count} ${count === 1 ? 'commit' : 'commits'} behind ${base}` : `This branch is behind ${base}`, message: 'Checks run again after the update' };
    }
    case 'conflicts': {
      const files = input.conflicts?.files ?? [];
      const more = input.conflicts?.more ?? 0;
      return { title: `Conflicts with ${base}`, message: files.length ? `in ${files.join(', ')}${more ? ` and ${more} more` : ''}` : null };
    }
    case 'draft':
      return { title: 'This pull request is a draft.', message: null };
    case 'unknown':
      return { title: 'Checking whether it can merge…', message: null };
    case 'merged':
      return { title: `Merged${input.mergedBy ? ` by ${nameOf(input.mergedBy)}` : ''}`, message: input.mergedWith ? METHOD_WORDS[input.mergedWith] : null };
    case 'closed':
      return { title: 'Closed', message: null };
  }
}

function lines(input: MergeInput, failed: readonly PullCheck[], pending: readonly PullCheck[]): MergeLine[] {
  const out: MergeLine[] = [];
  const checks = input.checks;
  if (checks.length) {
    if (failed.length) out.push({ kind: 'checks', ok: false, text: `${failed.length} ${failed.length === 1 ? 'check' : 'checks'} failed`, detail: failed.map((check) => check.name).join(', ') });
    else if (pending.length) out.push({ kind: 'checks', ok: null, text: `${checks.length - pending.length} of ${checks.length} checks passed`, detail: `${pending.map((check) => check.name).join(', ')} running` });
    else out.push({ kind: 'checks', ok: true, text: 'All checks passed', detail: checks.map((check) => check.name).join(', ') });
  }
  const approvals = input.reviews.filter((review) => review.state === 'approved');
  const changes = input.reviews.filter((review) => review.state === 'changes_requested');
  if (changes.length) out.push({ kind: 'reviews', ok: false, text: 'Changes requested', detail: listOf(changes.map((review) => nameOf(review.person))) });
  else if (approvals.length) out.push({ kind: 'reviews', ok: true, text: `${approvals.length} ${approvals.length === 1 ? 'approval' : 'approvals'}`, detail: listOf(approvals.map((review) => nameOf(review.person))) });
  else if (input.reviewDecision === 'review_required') out.push({ kind: 'reviews', ok: null, text: 'Waiting for an approval', detail: null });
  else out.push({ kind: 'reviews', ok: true, text: 'No review required', detail: null });
  const status = (input.mergeStateStatus ?? '').toUpperCase();
  if (status === 'DIRTY') out.push({ kind: 'base', ok: false, text: `Conflicts with ${input.baseBranch}`, detail: input.conflicts?.files.length ? input.conflicts.files.join(', ') : null });
  else if (status === 'BEHIND') out.push({ kind: 'base', ok: null, text: `Behind ${input.baseBranch}`, detail: input.behindBy ? `${input.behindBy} ${input.behindBy === 1 ? 'commit' : 'commits'}` : null });
  else out.push({ kind: 'base', ok: true, text: `No conflicts with ${input.baseBranch}`, detail: 'Up to date' });
  return out;
}

function listOf(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
