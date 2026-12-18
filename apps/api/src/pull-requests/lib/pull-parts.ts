// Which parts of the pull request page a webhook changes (contracts/pull-request-review.md,
// "Webhooks" and "Events and caching"): the page reads again only those, and `github.pull.updated`
// goes at most once per pull request every 2 seconds, its parts merged. Framework-free.

export const PULL_PARTS = ['header', 'files', 'threads', 'checks', 'reviews', 'timeline', 'merge'] as const;
export type PullPart = (typeof PULL_PARTS)[number];

/** The parts an event changes; empty for one the page doesn't show. */
export function partsOf(event: string, action: string | null, options: { base?: boolean } = {}): PullPart[] {
  switch (event) {
    case 'pull_request_review':
      return ['reviews', 'timeline', 'merge'];
    case 'pull_request_review_comment':
      return ['threads', 'timeline'];
    case 'pull_request_review_thread':
      return ['threads'];
    case 'status':
    case 'check_run':
    case 'check_suite':
      return ['checks', 'merge'];
    case 'push':
      // A pull request's base moved: only whether it is behind or conflicts.
      return options.base ? ['merge'] : ['header', 'files', 'timeline', 'merge'];
    case 'pull_request':
      if (action === 'review_requested' || action === 'review_request_removed') return ['reviews', 'timeline'];
      if (action === 'synchronize') return ['header', 'files', 'timeline', 'merge'];
      if (action === 'edited') return ['header'];
      return ['header', 'reviews', 'timeline', 'merge'];
    case 'issue_comment':
      return ['timeline'];
    default:
      return [];
  }
}

/** Two sets of parts as one, in the order the page lists them. */
export function mergeParts(a: readonly PullPart[], b: readonly PullPart[]): PullPart[] {
  const set = new Set([...a, ...b]);
  return PULL_PARTS.filter((part) => set.has(part));
}
