// A merge card's pull request (contracts/agent-swarms.md, "Asking the person: decision cards",
// `ask_to_merge`): what the card shows of it, and why Merge can't go ahead now. Otterflo merges only
// while the head is the one the agent asked about and GitHub says it can merge it. Framework-free.
import type { PullState } from './github-provider.js';

/**
 * A merge card's pull request as the person sees it (contracts/agent-swarms.md, "Asking the person":
 * `ask_to_merge`), with why Merge can't go ahead now (`blocked`), or null.
 */
export interface MergeCardPull {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: 'open' | 'merged' | 'closed';
  checks: 'passing' | 'failing' | 'pending' | null;
  files: number | null;
  lines: { added: number; removed: number } | null;
  blocked: string | null;
  /** Its head now, its head and base branches, who opened it, and whether its head is in another repo (a fork). */
  headSha: string;
  headBranch: string;
  baseBranch: string;
  author: string | null;
  fromFork: boolean;
}

/** Whether a pull request's head is in another repo than its base: a fork's (a deleted fork's head repo is gone). Anyone can give a branch there any name. */
export function fromFork(pull: Partial<Pick<PullState, 'headRepo' | 'baseRepo'>>): boolean {
  return !pull.headRepo || !pull.baseRepo || pull.headRepo.toLowerCase() !== pull.baseRepo.toLowerCase();
}

/** Why a pull request can't be merged now for a card asked at `headSha`, or null when it can. */
export function mergeBlock(
  pull: Pick<PullState, 'state' | 'merged' | 'draft' | 'headSha' | 'mergeableState' | 'baseRef'> & Partial<Pick<PullState, 'headRepo' | 'baseRepo'>>,
  headSha: string,
  checks: ReadonlyArray<{ name: string; status: string; conclusion: string | null }>,
  /** The base branch the card was asked with: Merge holds to it (contracts/agent-swarms.md, "The base is pinned"). */
  pin: { base?: string | null } = {},
): string | null {
  if (pull.merged) return 'It was merged.';
  if (pull.state !== 'open') return 'It was closed.';
  if (pull.headSha.toLowerCase() !== headSha.toLowerCase()) return `The head moved past ${headSha.slice(0, 7)}.`;
  if ('headRepo' in pull && fromFork({ headRepo: pull.headRepo ?? null, baseRepo: pull.baseRepo ?? null })) return 'It comes from a fork, so Otterflo does not merge it.';
  if (pin.base && pull.baseRef !== pin.base) return `Its base changed from ${pin.base} to ${pull.baseRef} since it was asked: ask again.`;
  if (pull.draft || pull.mergeableState === 'draft') return 'It is a draft.';
  switch (pull.mergeableState) {
    case 'dirty':
      return `It has conflicts with ${pull.baseRef}.`;
    case 'behind':
      return `It is behind ${pull.baseRef}: update its branch first.`;
    case 'blocked': {
      const failing = checks.find((check) => check.status === 'completed' && check.conclusion !== null && !['success', 'neutral', 'skipped'].includes(check.conclusion));
      if (failing) return `A required check failed: ${failing.name}.`;
      if (checks.some((check) => check.status !== 'completed')) return 'Its required checks are still running.';
      return 'GitHub blocks it: a required review or check is missing.';
    }
    default:
      // clean, unstable (a check that isn't required failed), has_hooks, or unknown (GitHub still works it out: the merge says).
      return null;
  }
}

