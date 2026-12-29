// One read of a pull request for everyone who waits for the same news (contracts/github.md, "Ready
// to merge"): after a push to its base, GitHub is asked both whether it merges and whether it
// conflicts, a few milliseconds apart, and says the two in one answer. Framework-free.
import type { GithubLink, GithubMerges, PullState } from './github-provider.js';

interface Asked {
  /** When GitHub was asked (ms). */
  at: number;
  answer: Promise<PullState>;
}

/** How long an answer is kept for the others (ms). */
const KEPT_MS = 10_000;

const asked = new WeakMap<GithubMerges, Map<string, Asked>>();

/**
 * The pull request as GitHub has it after `since` (ms), when its news came: from the read someone
 * else began since then, under way or done, else from a new one. A read that failed is its own only.
 */
export function pullSince(merges: GithubMerges, link: GithubLink, repo: string, number: number, since: number, options: { spare?: boolean } = {}): Promise<PullState> {
  const reads = asked.get(merges) ?? new Map<string, Asked>();
  asked.set(merges, reads);
  const now = Date.now();
  for (const [key, read] of reads) if (now - read.at > KEPT_MS) reads.delete(key);
  const key = `${link.installationId} ${repo.toLowerCase()}#${number}`;
  const found = reads.get(key);
  if (found && found.at > since) return found.answer;
  const read: Asked = { at: now, answer: merges.pull(link, repo, number, options) };
  reads.set(key, read);
  read.answer.catch(() => {
    if (reads.get(key) === read) reads.delete(key);
  });
  return read.answer;
}
