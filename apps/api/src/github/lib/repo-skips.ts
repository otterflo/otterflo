// Repos a run would have had but didn't get, and why (contracts/github.md, "When a run gets no
// repos"): the run's notice (`run.notice`) for the person and the line its agent is told.
// Framework-free.

/** Why a run's repos were left out: always a server's setting or the workspace's link, never a person's choice. */
export const REPO_SKIP_REASONS = ['no_service_token', 'github_not_set_up', 'github_not_connected', 'github_suspended', 'git_proxy_no_public_address', 'repos_removed'] as const;
export type RepoSkipReason = (typeof REPO_SKIP_REASONS)[number];

export interface RepoSkip {
  reason: RepoSkipReason;
  /** The repos left out (`owner/name`), in the order the run would have had them. */
  repos: string[];
  /** The share roots of the folders they are in. */
  roots?: string[];
  /** `repos_removed`: the run got its other repos. For the record only: the words are the same. */
  partial?: boolean;
  /** `github_suspended`: the GitHub account the App is suspended on. */
  account?: string;
  /** `git_proxy_no_public_address`: the server runner the run went to. */
  runner?: string | null;
}

/** `run.notice`'s data for repos left out: one sentence to show, and where it is fixed. */
export interface RepoSkipNotice {
  kind: 'repos';
  reason: RepoSkipReason;
  text: string;
  /** The web's Plugins › GitHub. */
  link: 'plugins_github';
}

/** "acme/app", "acme/app and acme/web", "acme/app, acme/web and 2 more"; "some repos" when none is named. */
export function repoList(repos: readonly string[]): string {
  if (repos.length <= 1) return repos[0] ?? 'some repos';
  if (repos.length === 2) return `${repos[0]} and ${repos[1]}`;
  if (repos.length === 3) return `${repos[0]}, ${repos[1]} and ${repos[2]}`;
  return `${repos[0]}, ${repos[1]} and ${repos.length - 2} more`;
}

/** Why, in a person's words: the second half of the notice's sentence. */
function why(skip: RepoSkip): string {
  switch (skip.reason) {
    case 'no_service_token':
      return "this Otterflo server has no AGENTS_SERVICE_TOKEN, so runs can't reach its git proxy. Its operator sets it.";
    case 'github_not_set_up':
      return "GitHub isn't set up on this server.";
    case 'github_not_connected':
      return "GitHub isn't connected to this workspace. An owner or admin installs the GitHub app in Plugins › GitHub.";
    case 'github_suspended':
      return skip.account
        ? `the GitHub app is suspended on ${skip.account}. An owner of that account can unsuspend it on GitHub.`
        : 'the GitHub app is suspended. An owner of the account it is installed on can unsuspend it on GitHub.';
    case 'git_proxy_no_public_address':
      return `${skip.runner ?? 'this runner'} can't reach this Otterflo server's git proxy, which has no public address. Its operator sets GIT_PROXY_PUBLIC_URL.`;
    case 'repos_removed':
      return `${skip.repos.length === 1 ? "it isn't" : "they aren't"} shared with the GitHub app any more. An owner or admin can share ${skip.repos.length === 1 ? 'it' : 'them'} again on GitHub.`;
  }
}

/** The notice the run shows its person, with Plugins › GitHub. */
export function repoSkipNotice(skip: RepoSkip): RepoSkipNotice {
  const what = skip.reason === 'repos_removed' ? `No checkout of ${repoList(skip.repos)} in this run` : 'No repo checkouts in this run';
  return { kind: 'repos', reason: skip.reason, text: `${what}: ${why(skip)}`, link: 'plugins_github' };
}

/**
 * A run's notice for a reader of its chat who can't open the repos it is about
 * (contracts/chat-sharing.md, "Hidden parts"): the same reason and link, in words that name no
 * repo, account or runner and count none. Null for a notice that isn't about repos.
 */
export function unnamedRepoNotice(notice: Record<string, unknown>): RepoSkipNotice | null {
  const reason = notice.kind === 'repos' ? REPO_SKIP_REASONS.find((known) => known === notice.reason) : undefined;
  return reason ? repoSkipNotice({ reason, repos: [] }) : null;
}

/** The line the run's agent is told, so it can say why it can't change the code. */
export function repoSkipNote(skip: RepoSkip): string {
  const one = skip.repos.length === 1;
  const what = `The GitHub ${one ? 'repo' : 'repos'} ${repoList(skip.repos)} ${one ? "isn't" : "aren't"} checked out in this run`;
  return `${what}: ${why(skip)} If the work needs ${skip.repos.length === 1 ? 'it' : 'them'}, tell the person, who can fix it in Plugins › GitHub.`;
}
