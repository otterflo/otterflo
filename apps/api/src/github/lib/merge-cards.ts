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
  /** Its head now, and its base branch. */
  headSha: string;
  baseBranch: string;
}

/** Why a pull request can't be merged now for a card asked at `headSha`, or null when it can. */
export function mergeBlock(pull: Pick<PullState, 'state' | 'merged' | 'draft' | 'headSha' | 'mergeableState' | 'baseRef'>, headSha: string, checks: ReadonlyArray<{ name: string; status: string; conclusion: string | null }>): string | null {
  if (pull.merged) return 'It was merged.';
  if (pull.state !== 'open') return 'It was closed.';
  if (pull.headSha.toLowerCase() !== headSha.toLowerCase()) return `The head moved past ${headSha.slice(0, 7)}.`;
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

