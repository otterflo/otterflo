import type { GithubActor } from './github-actor.js';
import type { GithubLink, GithubProvider } from './github-provider.js';

// Calls to GitHub as a person or as the App (contracts/github-accounts.md, "Calls as a person or
// the App"): one seam on every provider, which the pull request page's calls go through.

export interface GithubRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** GitHub's path: "/repos/acme/api/pulls/318/reviews". */
  path: string;
  query?: Record<string, string | number>;
  body?: unknown;
  /** What an installation token for it needs (the App only); the repo comes from the path. */
  permissions: Partial<
    Record<'contents' | 'pull_requests' | 'checks' | 'statuses' | 'actions' | 'issues' | 'metadata' | 'workflows', 'read' | 'write'>
  >;
  etag?: string;
}

export interface GithubAnswer<T> {
  /** 304 when `etag` still holds. */
  status: number;
  body: T;
  etag: string | null;
  link: string | null;
  rate: { remaining: number; resetAt: string } | null;
}

export interface GraphqlOperation {
  /** "PullRequestThreads". */
  name: string;
  /** The exact text; Otterflo Cloud allows it by its SHA-256. */
  query: string;
  permissions: GithubRequest['permissions'];
  /** markFileAsViewed and the viewer's own reads. */
  personOnly: boolean;
}

export interface GithubCalls {
  call<T>(link: GithubLink, actor: GithubActor, request: GithubRequest): Promise<GithubAnswer<T>>;
  graphql<T>(link: GithubLink, actor: GithubActor, repo: string, operation: GraphqlOperation, variables: Record<string, unknown>): Promise<T>;
}

/** The provider's calls as a person or the App; null while a provider has none. */
// stream A fills this in (specs/github-accounts.md)
export function callsOf(_provider: GithubProvider): GithubCalls | null {
  return null;
}

/**
 * GitHub's answer to a person's call in Otterflo's words (`github_reconnect`, `github_no_access`,
 * `github_sso_required`), marking the link `needs_reconnect` on a `401` a refresh didn't cure.
 */
// stream A fills this in (specs/github-accounts.md)
export function personRefusal(error: unknown, _actor: GithubActor, _repo: string): never {
  throw error;
}
