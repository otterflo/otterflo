import { AppError, unavailable } from '../../common/lib/errors.js';
import { ACTION_WORDS, type GithubAction, type GithubActor, type PersonActor } from './github-actor.js';
import { type GithubLink, type GithubProvider, ProviderError, type ProviderErrorDetail } from './github-provider.js';
import { githubMessage } from './github-rest.js';

// Calls to GitHub as a person or as the App (contracts/github-accounts.md, "Calls as a person or
// the App"): one seam on every provider, which the pull request page's calls go through. Each
// provider has a `calls` object (ProviderCalls) that sends a call as the App or with the person's
// own sign-in; GithubAccountsService hands it the people's credentials (`usePeople`), so a run's
// calls, which are the App's, never reach them. Nothing here caches. Framework-free.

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
  /**
   * Of `permissions`, those an installation may not have accepted yet: its token is minted without
   * them, and GitHub answers the fields that need them with `FORBIDDEN` (`graphqlPartial`).
   */
  optional?: ReadonlyArray<keyof GithubRequest['permissions']>;
  /** markFileAsViewed and the viewer's own reads. */
  personOnly: boolean;
}

/** One of a GraphQL answer's `errors`, as GitHub writes them. */
export interface GraphqlError {
  type?: string;
  message?: string;
  /** Where in `data` it is: `["rows", "nodes", 0, "commits", "nodes", 0, "commit", "statusCheckRollup"]`. */
  path?: Array<string | number>;
}

export interface GithubCalls {
  call<T>(link: GithubLink, actor: GithubActor, request: GithubRequest): Promise<GithubAnswer<T>>;
  graphql<T>(link: GithubLink, actor: GithubActor, repo: string, operation: GraphqlOperation, variables: Record<string, unknown>): Promise<T>;
  /**
   * As `graphql`, but GitHub's errors that `accept` takes come back beside the data (a field GitHub
   * refused is null in it) instead of failing the call; any other error throws as `graphql` does.
   */
  graphqlPartial<T>(
    link: GithubLink,
    actor: GithubActor,
    repo: string,
    operation: GraphqlOperation,
    variables: Record<string, unknown>,
    accept: (error: GraphqlError) => boolean,
  ): Promise<{ data: T; errors: GraphqlError[] }>;
}

// --- people's credentials ------------------------------------------------------------------------

/** How a provider sends a call as a person: their token (`direct`, `fake`), or their Otterflo Cloud connection (`cloud`). */
export type PersonCredential = { kind: 'token'; token: string } | { kind: 'cloud'; connectionId: string };

/** Why a person's sign-in ended (`github_person_links.status_reason`). */
export type SignInEnd = 'revoked' | 'expired' | 'refresh_failed';

/** Where the calls get a person's credential: GithubAccountsService's links. */
export interface PersonCredentials {
  /** The link's credential, refreshed first when its token has less than 5 minutes left. Throws ProviderError (`github_reconnect`) for a link that isn't active. */
  credential(actor: PersonActor): Promise<PersonCredential>;
  /**
   * GitHub refused `used` (401): a credential to try once more (refreshed, or one another call
   * refreshed meanwhile), or null when there is none, after marking the link `needs_reconnect`.
   */
  refused(actor: PersonActor, used: PersonCredential): Promise<PersonCredential | null>;
  /** The person's sign-in ended at the provider: the link becomes `needs_reconnect`. */
  ended(actor: PersonActor, reason: SignInEnd): Promise<void>;
}

/** Otterflo Cloud says the person's connection ended (`403 person_revoked`): the link needs reconnecting. */
export class PersonSignInEnded extends Error {
  constructor(readonly reason: 'revoked' | 'expired') {
    super('The person’s GitHub sign-in ended.');
  }
}

/** A person's own sign-in through the GitHub App's user authorization (contracts/github-accounts.md, "Signing in"). */
export interface GithubUserTokens {
  accessToken: string;
  /** Null when the App's user tokens don't expire. */
  refreshToken: string | null;
  accessExpiresAt: Date | null;
  refreshExpiresAt: Date | null;
}

export interface GithubUserProfile {
  /** GitHub's numeric id, as text. */
  id: string;
  login: string;
  name: string | null;
  avatarUrl: string | null;
}

/**
 * The OAuth half of a person's sign-in, for the providers that keep the tokens on this server
 * (`direct` against GitHub, `fake` in memory). Every method throws ProviderError: status 0 when
 * GitHub can't be reached, 400 when it refused (a code or a refresh token, `bad_refresh_token`).
 */
export interface GithubUserOAuth {
  /** Where the browser goes to authorize the App as the person. */
  authorizeUrl(input: { state: string; challenge: string; redirectUri: string; login?: string }): string;
  exchange(input: { code: string; verifier: string; redirectUri: string }): Promise<GithubUserTokens>;
  /** A new pair: the old refresh token stops working. */
  refresh(refreshToken: string): Promise<GithubUserTokens>;
  /** `GET /user`. */
  user(accessToken: string): Promise<GithubUserProfile>;
  /** Ends this token alone (`DELETE /applications/:client_id/token`), never the person's whole grant. */
  revoke(accessToken: string): Promise<void>;
}

// --- one call, as a provider sends it ----------------------------------------------------------

export interface RawGithubRequest {
  method: GithubRequest['method'];
  /** The path and its query. */
  path: string;
  body?: unknown;
  permissions: GithubRequest['permissions'];
  /** Permissions asked with `permissions` while the installation has them (a GraphQL operation's `optional`). */
  optional?: GithubRequest['permissions'];
  /** `owner/name`: an installation token is narrowed to it. */
  repo: string | null;
  etag?: string;
  /** A GraphQL operation's name, for a GraphQL call. */
  graphql?: string;
}

export interface RawGithubAnswer {
  status: number;
  headers: { get(name: string): string | null };
  text: string;
}

/** The repo a REST path is about (`/repos/acme/api/…`), or null. */
export function repoOfPath(path: string): string | null {
  const match = /^\/repos\/([^/?#]+)\/([^/?#]+)/.exec(path);
  return match ? `${decodeURIComponent(match[1]!)}/${decodeURIComponent(match[2]!)}` : null;
}

/** The path with the request's query. */
export function pathWithQuery(request: Pick<GithubRequest, 'path' | 'query'>): string {
  const entries = Object.entries(request.query ?? {});
  if (!entries.length) return request.path;
  const search = new URLSearchParams(entries.map(([name, value]) => [name, String(value)]));
  return `${request.path}${request.path.includes('?') ? '&' : '?'}${search.toString()}`;
}

/**
 * A provider's GithubCalls. A call as the App goes as it does today; one as a person goes with
 * their credential, refreshed once after GitHub's `401`, and a `401` that a refresh didn't cure
 * marks their link `needs_reconnect`. GitHub's refusals of a person come back as ProviderError
 * with `problem` already in Otterflo's words (`github_reconnect`, `github_no_access`,
 * `github_sso_required`). An actor of kind `none` never reaches GitHub.
 */
export abstract class ProviderCalls implements GithubCalls {
  private people: PersonCredentials | null = null;

  /** GithubAccountsService hands over the people's credentials once, at start. */
  usePeople(people: PersonCredentials): void {
    this.people = people;
  }

  /** One call as the App, any status. */
  protected abstract sendAsApp(link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer>;
  /** One call with the person's credential, any status. Throws PersonSignInEnded when the provider says the sign-in ended. */
  protected abstract sendAsPerson(link: GithubLink, actor: PersonActor, credential: PersonCredential, request: RawGithubRequest): Promise<RawGithubAnswer>;

  async call<T>(link: GithubLink, actor: GithubActor, request: GithubRequest): Promise<GithubAnswer<T>> {
    const raw: RawGithubRequest = {
      method: request.method,
      path: pathWithQuery(request),
      ...(request.body !== undefined ? { body: request.body } : {}),
      permissions: request.permissions,
      repo: repoOfPath(request.path),
      ...(request.etag ? { etag: request.etag } : {}),
    };
    const answer = await this.send(link, actor, raw);
    return answerOf<T>(answer, actor, raw.repo);
  }

  async graphql<T>(link: GithubLink, actor: GithubActor, repo: string, operation: GraphqlOperation, variables: Record<string, unknown>): Promise<T> {
    return (await this.graphqlPartial<T>(link, actor, repo, operation, variables, () => false)).data;
  }

  async graphqlPartial<T>(
    link: GithubLink,
    actor: GithubActor,
    repo: string,
    operation: GraphqlOperation,
    variables: Record<string, unknown>,
    accept: (error: GraphqlError) => boolean,
  ): Promise<{ data: T; errors: GraphqlError[] }> {
    if (operation.personOnly && actor.kind !== 'person') throw new Error(`${operation.name} is a person's own call: never as the App.`);
    const { permissions, optional } = splitOptional(operation);
    const raw: RawGithubRequest = {
      method: 'POST',
      path: '/graphql',
      body: { query: operation.query, variables },
      permissions,
      ...(optional ? { optional } : {}),
      repo,
      graphql: operation.name,
    };
    const answer = answerOf<{ data?: T | null; errors?: GraphqlError[] }>(await this.send(link, actor, raw), actor, repo);
    const errors = Array.isArray(answer.body?.errors) ? answer.body.errors : [];
    const refused = errors.find((error) => !accept(error));
    if (refused || (errors.length && !answer.body?.data)) {
      const error = graphqlRefusal(operation.name, refused ?? errors[0]!, errors);
      if (actor.kind !== 'person' || (error.status !== 403 && error.status !== 404)) throw new ProviderError(error.status, error.message, null, { ...error.detail, ...rateDetail(answer.rate) });
      throw new ProviderError(error.status, error.message, githubNoAccess(actor.login, repo), { ...error.detail, ...rateDetail(answer.rate) });
    }
    return { data: (answer.body?.data ?? null) as T, errors };
  }

  private async send(link: GithubLink, actor: GithubActor, raw: RawGithubRequest): Promise<RawGithubAnswer> {
    if (actor.kind === 'none') throw new Error('An actor of kind none never reaches GitHub: it is kept in Otterflo only.');
    if (actor.kind === 'app') return this.sendAsApp(link, raw);
    const people = this.people;
    if (!people) throw new ProviderError(503, "People's GitHub sign-ins aren't ready on this server.", unavailable("GitHub sign-in isn't available on this server right now."));
    const credential = await people.credential(actor);
    try {
      const answer = await this.sendAsPerson(link, actor, credential, raw);
      if (answer.status !== 401) return answer;
      const fresh = await people.refused(actor, credential);
      if (!fresh) throw reconnectError();
      const again = await this.sendAsPerson(link, actor, fresh, raw);
      if (again.status !== 401) return again;
      await people.ended(actor, 'revoked');
      throw reconnectError();
    } catch (error) {
      if (error instanceof PersonSignInEnded) {
        await people.ended(actor, error.reason);
        throw reconnectError();
      }
      throw error;
    }
  }
}

/** The provider's calls as a person or the App; null for a provider without them. */
export function callsOf(provider: GithubProvider): GithubCalls | null {
  const calls = (provider as { calls?: unknown }).calls;
  return calls instanceof ProviderCalls ? calls : null;
}

// --- answers and refusals ------------------------------------------------------------------------

function answerOf<T>(answer: RawGithubAnswer, actor: GithubActor, repo: string | null): GithubAnswer<T> {
  if (answer.status === 304 || (answer.status >= 200 && answer.status < 300)) {
    let body: unknown = null;
    if (answer.text) {
      try {
        body = JSON.parse(answer.text);
      } catch {
        body = answer.text;
      }
    }
    return { status: answer.status, body: body as T, etag: answer.headers.get('etag'), link: answer.headers.get('link'), rate: rateOf(answer.headers) };
  }
  const problem = actor.kind === 'person' ? personProblem(answer, actor, repo) : null;
  throw new ProviderError(answer.status, githubMessage(answer.status, answer.text), problem, refusalDetail(answer.headers));
}

/**
 * GitHub's GraphQL refusal (200 with `errors`) as REST's statuses: `NOT_FOUND` 404, `FORBIDDEN`
 * 403, `RATE_LIMITED` 429, anything else 422. `first` names it; every error goes in its detail.
 */
export function graphqlRefusal(operation: string, first: GraphqlError, errors: readonly GraphqlError[]): ProviderError {
  const type = first.type ?? '';
  const status = type === 'NOT_FOUND' ? 404 : type === 'FORBIDDEN' ? 403 : type === 'RATE_LIMITED' ? 429 : 422;
  const message = `GitHub answered ${operation}: ${first.message ?? (type || 'an error')}`;
  return new ProviderError(status, message, null, { graphqlType: type, graphqlErrors: errors.slice(0, 20).map(({ type: kind, message: words, path }) => ({ type: kind, message: words, path })), operation });
}

/** What GitHub's headers say of a refusal: its wait and its rate limit. */
function refusalDetail(headers: RawGithubAnswer['headers']): ProviderErrorDetail {
  const retryAfter = Number(headers.get('retry-after'));
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  return {
    ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
    ...(remaining !== null ? { rateRemaining: remaining } : {}),
    ...(reset !== null && /^\d+$/.test(reset) ? { resetAt: Number(reset) * 1000 } : {}),
  };
}

const rateDetail = (rate: GithubAnswer<unknown>['rate']): ProviderErrorDetail => (rate ? { rateRemaining: String(rate.remaining), resetAt: Date.parse(rate.resetAt) } : {});

/** An operation's permissions without its optional ones, and those apart (null without any). */
function splitOptional(operation: GraphqlOperation): { permissions: GithubRequest['permissions']; optional: GithubRequest['permissions'] | null } {
  if (!operation.optional?.length) return { permissions: operation.permissions, optional: null };
  const permissions: GithubRequest['permissions'] = {};
  const optional: GithubRequest['permissions'] = {};
  for (const [name, access] of Object.entries(operation.permissions) as Array<[keyof GithubRequest['permissions'], 'read' | 'write']>) {
    if (operation.optional.includes(name)) optional[name] = access;
    else permissions[name] = access;
  }
  return { permissions, optional };
}

function rateOf(headers: RawGithubAnswer['headers']): GithubAnswer<unknown>['rate'] {
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  if (remaining === null || reset === null || !/^\d+$/.test(remaining) || !/^\d+$/.test(reset)) return null;
  return { remaining: Number(remaining), resetAt: new Date(Number(reset) * 1000).toISOString() };
}

/** GitHub's `X-GitHub-SSO: required; url=https://github.com/orgs/acme/sso?authorization_request=…`. */
export function ssoOf(header: string | null): { url: string; organization: string | null } | null {
  if (!header || !/^\s*required\b/i.test(header)) return null;
  const url = /\burl=([^;\s]+)/i.exec(header)?.[1] ?? null;
  if (!url) return null;
  let organization: string | null = null;
  try {
    organization = /^\/orgs\/([^/]+)\//.exec(new URL(url).pathname)?.[1] ?? null;
  } catch {
    return null;
  }
  return { url, organization: organization ? decodeURIComponent(organization) : null };
}

/** GitHub's answer to a person's call in Otterflo's words, or null when it is the caller's to read (a `422`, a `409`). */
function personProblem(answer: RawGithubAnswer, actor: PersonActor, repo: string | null): AppError | null {
  if (answer.status === 401) return githubReconnect();
  if (answer.status === 403 && answer.headers.get('x-ratelimit-remaining') === '0') {
    return new AppError('rate_limited', "GitHub's limit for your account is used up for now. Try again shortly.", 429);
  }
  if (answer.status === 403) {
    const sso = ssoOf(answer.headers.get('x-github-sso'));
    if (sso) return githubSsoRequired(sso.url, sso.organization ?? repo?.split('/')[0] ?? null);
  }
  if (answer.status === 403 || answer.status === 404) return githubNoAccess(actor.login, repo);
  return null;
}

const reconnectError = () => new ProviderError(401, 'The person’s GitHub sign-in ended.', githubReconnect());

/** `401 github_reconnect`: the person's link needs reconnecting. */
export function githubReconnect(): AppError {
  return new AppError('github_reconnect', 'Your GitHub sign-in ended. Connect GitHub again to act as yourself.', 401);
}

/** `403 github_account_required`: "Connect GitHub to approve as yourself." */
export function githubAccountRequired(action: GithubAction): AppError {
  return new AppError('github_account_required', `Connect GitHub to ${ACTION_WORDS[action].asYourself} as yourself.`, 403, { details: { action } });
}

/** `403 github_no_access`: "Your GitHub account alexmorgan can't merge in acme/api." */
export function githubNoAccess(login: string, repo: string | null, action?: GithubAction, appAllowed = false): AppError {
  const what = action ? ACTION_WORDS[action].can : 'do that';
  const where = repo ? ` in ${repo}` : '';
  return new AppError('github_no_access', `Your GitHub account ${login} can't ${what}${where}.`, 403, { details: { login, appAllowed } });
}

/** `403 github_sso_required`: "acme requires single sign-on. …" */
export function githubSsoRequired(url: string, organization: string | null): AppError {
  const who = organization ?? 'This organization';
  const message = `${who} requires single sign-on. Open GitHub to authorize your session for ${organization ?? 'it'}, then try again.`;
  return new AppError('github_sso_required', message, 403, { details: { url, organization } });
}

/**
 * GitHub's answer to a person's call in Otterflo's words (`github_reconnect`, `github_no_access`,
 * `github_sso_required`): what a person call's error answers. `context` words `github_no_access`
 * by the action, and says whether the App could do it for them (`appAllowed`, from `canAct` with
 * `prefer: "app"`), so the page can offer "Merge through Otterflo's app". The link was already
 * marked `needs_reconnect` by the call when a `401` survived a refresh. Anything else is rethrown.
 */
export function personRefusal(error: unknown, actor: GithubActor, repo: string, context: { action?: GithubAction; appAllowed?: boolean } = {}): never {
  const problem = error instanceof ProviderError ? error.problem : error instanceof AppError ? error : null;
  if (actor.kind === 'person') {
    if (problem?.code === 'github_no_access' || (!problem && error instanceof ProviderError && (error.status === 403 || error.status === 404))) {
      throw githubNoAccess(actor.login, repo, context.action, context.appAllowed ?? false);
    }
    if (!problem && error instanceof ProviderError && error.status === 401) throw githubReconnect();
  }
  if (problem) throw problem;
  throw error;
}
