// Why the repo page's list couldn't be read, in people's words (contracts/github.md, "The repo page",
// "When the list can't be read"), and a pull request's checks: GitHub's or Otterflo Cloud's refusal
// told apart, so a permission the App's installation hasn't accepted never reads as a search limit.
// Framework-free.
import { AppError } from '../../common/lib/errors.js';
import { ProviderError } from '../../github/lib/github-provider.js';
import { clockUtc } from '../../github/lib/rest-cache.js';
import type { PullProblem } from './pull-types.js';

/** Why the list fell back to the open pull requests (`PullList.fallback.reason`). */
export const FALLBACK_REASONS = ['permissions', 'rate_limited', 'forbidden', 'unreachable', 'failed'] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

/** A refusal the list answers with the open pull requests and a notice, or one it passes on as it is (`final`). */
export type ListTrouble =
  | { kind: 'permissions' }
  | { kind: 'rate_limited'; retryAt: number | null }
  | { kind: 'forbidden'; suspended: boolean }
  | { kind: 'unreachable' }
  | { kind: 'failed' }
  | { kind: 'final' };

/** The installation the repo is reached through: where its owner accepts the App's permissions. */
export interface TroubleWhere {
  repo: string;
  /** The account the App is installed on: `acme`. */
  owner: string;
  /** GitHub's page for the installation (its permissions, its repos), or null when the provider can't say. */
  settingsUrl: string | null;
}

/** Where a workspace's repo is reached: its installation, or only the repo's owner while there is none. */
export function troubleWhere(githubUrl: string, repo: string, installation: { installationId: string; accountLogin: string; accountType: string } | null): TroubleWhere {
  return {
    repo,
    owner: installation?.accountLogin || repo.split('/')[0]!,
    settingsUrl: installation?.accountLogin ? installationSettingsUrl(githubUrl, installation) : null,
  };
}

const NOT_ACCESSIBLE = /resource not accessible by integration/i;

/** What a provider's failure says, for the list (`now` in ms, for a wait GitHub gave in seconds). */
export function listTrouble(error: unknown, now = Date.now()): ListTrouble {
  if (!(error instanceof ProviderError)) return { kind: 'final' };
  const { detail } = error;
  // Otterflo Cloud doesn't pass the operation through: the web app shows the list it had before.
  if (error.status === 501) return { kind: 'final' };
  // The App's installation hasn't accepted a permission the call needs: the cloud's `403 missing_capability`,
  // GitHub's 422 to a token asked with it (the direct provider), or GitHub's "not accessible by integration".
  if (detail.code === 'missing_capability' || detail.reason === 'permission_not_granted') return { kind: 'permissions' };
  if (error.status === 422 && /not granted/i.test(error.message)) return { kind: 'permissions' };
  if ((error.status === 403 || detail.graphqlType === 'FORBIDDEN') && NOT_ACCESSIBLE.test(error.message)) return { kind: 'permissions' };
  // GitHub's limits: its 429, a 403 with no calls left or a wait (a secondary limit), GraphQL's RATE_LIMITED, the cloud's.
  const limited =
    error.status === 429 ||
    detail.code === 'rate_limited' ||
    detail.graphqlType === 'RATE_LIMITED' ||
    (error.status === 403 && (detail.rateRemaining === '0' || detail.retryAfterSeconds !== undefined || /rate limit/i.test(error.message)));
  if (limited) {
    const retryAt = detail.retryAfterSeconds ? now + detail.retryAfterSeconds * 1000 : detail.resetAt && detail.resetAt > now ? detail.resetAt : null;
    return { kind: 'rate_limited', retryAt };
  }
  if (detail.reason === 'installation_suspended') return { kind: 'forbidden', suspended: true };
  if (detail.reason === 'installation_forbidden') return { kind: 'forbidden', suspended: false };
  // The cloud's other refusals (the link gone, its plan, a sign-in ended) already have their words.
  if (error.problem) return { kind: 'final' };
  if (error.status === 403) return { kind: 'forbidden', suspended: false };
  if (error.transient) return { kind: 'unreachable' };
  if (error.status === 404) return { kind: 'final' };
  return { kind: 'failed' };
}

/** "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub." */
export function permissionsText(owner: string): string {
  return `Otterflo's GitHub App needs new permissions on ${owner}. An owner of ${owner} accepts them on GitHub.`;
}

/** A trouble's words. `searched`: whether the call searched (GitHub's search limit) or only read (its rate limit). */
export function troubleText(trouble: Exclude<ListTrouble, { kind: 'final' }>, where: TroubleWhere, searched: boolean): string {
  switch (trouble.kind) {
    case 'permissions':
      return permissionsText(where.owner);
    case 'rate_limited':
      if (searched) return trouble.retryAt ? `GitHub's search limit is used up until ${clockUtc(trouble.retryAt)}. Try again then.` : "GitHub's search limit is used up for a minute. Try again.";
      return trouble.retryAt ? `GitHub's rate limit for ${where.repo} is used up until ${clockUtc(trouble.retryAt)}. Try again then.` : `GitHub's rate limit for ${where.repo} is used up for now. Try again in a minute.`;
    case 'forbidden':
      return trouble.suspended
        ? `The GitHub App is suspended on ${where.owner}. An owner of ${where.owner} can unsuspend it on GitHub.`
        : `GitHub refused Otterflo's App on ${where.owner} (suspended, or a permission not approved).`;
    case 'unreachable':
      return "GitHub can't be reached right now. Try again shortly.";
    case 'failed':
      return `GitHub couldn't list the pull requests of ${where.repo} right now.`;
  }
}

/** The installation's page, for the troubles its owner fixes there (permissions, a suspension, a refusal). */
export function troubleUrl(trouble: ListTrouble, where: TroubleWhere): string | null {
  return trouble.kind === 'permissions' || trouble.kind === 'forbidden' ? where.settingsUrl : null;
}

/** When the list may be asked again (ms): a rate limit's own time, else a minute. */
export function troubleHoldMs(trouble: ListTrouble, now = Date.now()): number {
  if (trouble.kind === 'rate_limited' && trouble.retryAt) return Math.min(Math.max(trouble.retryAt - now, 5_000), 15 * 60_000);
  return 60_000;
}

/**
 * The API's answer when nothing could be listed: `503 unavailable` with the reason (`reason`),
 * where to fix it (`url`), when to try again (`retryAt`) and GitHub's own words (`detail`) beside
 * the message.
 */
export function troubleError(trouble: Exclude<ListTrouble, { kind: 'final' }>, where: TroubleWhere, searched: boolean, detail: string | null = null): AppError {
  const url = troubleUrl(trouble, where);
  const retryAt = trouble.kind === 'rate_limited' && trouble.retryAt ? new Date(trouble.retryAt).toISOString() : null;
  return new AppError('unavailable', troubleText(trouble, where, searched), 503, {
    reason: reasonOf(trouble),
    ...(url ? { url } : {}),
    ...(retryAt ? { retryAt } : {}),
    ...(detail ? { detail } : {}),
  });
}

export const reasonOf = (trouble: Exclude<ListTrouble, { kind: 'final' }>): FallbackReason => trouble.kind;

/** Why a pull request's checks couldn't be read (`checks.problem`): an empty list alone would say that none ran. */
export function checksProblem(error: unknown, where: TroubleWhere): PullProblem {
  // A refusal worded for the page keeps what GitHub said as its cause.
  const trouble = listTrouble(error instanceof AppError && error.cause instanceof ProviderError ? error.cause : error);
  const why =
    trouble.kind === 'final' && error instanceof AppError
      ? error.message
      : trouble.kind === 'final' || trouble.kind === 'failed'
        ? "GitHub couldn't read them right now."
        : troubleText(trouble, where, false);
  return { message: `Checks aren't shown. ${why}`, url: troubleUrl(trouble, where) };
}

/** The same as an error, for the checks alone: the code the refusal had, else `503 unavailable`, with `url`. */
export function checksError(error: unknown, where: TroubleWhere): AppError {
  const { message, url } = checksProblem(error, where);
  const known = error instanceof AppError ? error : null;
  return new AppError(known?.code ?? 'unavailable', message, known?.getStatus() ?? 503, { ...known?.details, ...(url ? { url } : {}) });
}

/** GitHub's page for an installation: an organization's settings, or a user's own. */
export function installationSettingsUrl(githubUrl: string, installation: { installationId: string; accountLogin: string; accountType: string }): string {
  const base = githubUrl.replace(/\/+$/, '');
  const id = encodeURIComponent(installation.installationId);
  return installation.accountType === 'Organization'
    ? `${base}/organizations/${encodeURIComponent(installation.accountLogin)}/settings/installations/${id}`
    : `${base}/settings/installations/${id}`;
}
