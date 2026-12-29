import { describe, expect, it } from 'vitest';
import { AppError, unavailable } from '../../../common/lib/errors.js';
import { CloudError } from '../../../cloud/lib/cloud-wire.js';
import { cloudProviderError } from '../../../github/lib/cloud-github.js';
import { ProviderError } from '../../../github/lib/github-provider.js';
import { checksError, checksProblem, installationSettingsUrl, listTrouble, troubleError, troubleHoldMs, troubleText, troubleUrl, troubleWhere, type TroubleWhere } from '../pull-list-trouble.js';

const NOW = Date.parse('2026-12-18T14:00:00Z');
const where: TroubleWhere = { repo: 'acme/api', owner: 'acme', settingsUrl: 'https://github.com/organizations/acme/settings/installations/9001' };
/** Otterflo Cloud's refusal, as the cloud provider hands it on. */
const cloud = (status: number, code: string, message: string, details: Record<string, unknown> | null = null, retryAfter: number | null = null) =>
  cloudProviderError(new CloudError(status, code, message, details, retryAfter));

describe('why the repo page’s list can’t be read', () => {
  it('a permission the installation hasn’t accepted: the cloud’s 403 missing_capability, GitHub’s 422 to the token, or “not accessible by integration”', () => {
    const missing = cloud(403, 'missing_capability', 'Otterflo’s GitHub App hasn’t been granted what this call needs on this account yet.', { reason: 'permission_not_granted' });
    expect(listTrouble(missing)).toEqual({ kind: 'permissions' });
    expect(listTrouble(new ProviderError(422, 'GitHub answered 422: The permissions requested are not granted to this installation.'))).toEqual({ kind: 'permissions' });
    expect(listTrouble(new ProviderError(403, 'GitHub answered 403: Resource not accessible by integration', null, { rateRemaining: '4999' }))).toEqual({ kind: 'permissions' });
    expect(listTrouble(new ProviderError(403, 'GitHub answered RepoPullRequests: Resource not accessible by integration', null, { graphqlType: 'FORBIDDEN' }))).toEqual({ kind: 'permissions' });
    // Never the search limit, as it was (the bug this fixes).
    expect(troubleText({ kind: 'permissions' }, where, true)).toBe("Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.");
    expect(troubleUrl({ kind: 'permissions' }, where)).toBe(where.settingsUrl);
  });

  it('GitHub’s limits: a secondary limit’s wait, no calls left until the reset, GraphQL’s RATE_LIMITED, the cloud’s 429', () => {
    const secondary = new ProviderError(403, 'GitHub answered 403: You have exceeded a secondary rate limit.', null, { retryAfterSeconds: 120 });
    expect(listTrouble(secondary, NOW)).toEqual({ kind: 'rate_limited', retryAt: NOW + 120_000 });
    const spent = new ProviderError(403, 'GitHub answered 403: API rate limit exceeded', null, { rateRemaining: '0', resetAt: NOW + 300_000 });
    expect(listTrouble(spent, NOW)).toEqual({ kind: 'rate_limited', retryAt: NOW + 300_000 });
    expect(listTrouble(new ProviderError(429, 'GitHub answered RepoPullRequests: API rate limit exceeded', null, { graphqlType: 'RATE_LIMITED' }), NOW)).toEqual({ kind: 'rate_limited', retryAt: null });
    const cloudLimit = cloud(429, 'rate_limited', 'GitHub’s rate limit for Otterflo’s App is used up. Try again in a minute.', { reason: 'github_rate_limited' });
    expect(cloudLimit.problem?.code).toBe('rate_limited');
    expect(listTrouble(cloudLimit, NOW)).toEqual({ kind: 'rate_limited', retryAt: null });
    expect(listTrouble(cloud(429, 'rate_limited', 'Slow down.', null, 30), NOW)).toEqual({ kind: 'rate_limited', retryAt: NOW + 30_000 });
    // A call that searched says GitHub's search limit; one that only read, its rate limit for the repo.
    expect(troubleText({ kind: 'rate_limited', retryAt: NOW + 120_000 }, where, true)).toBe("GitHub's search limit is used up until 14:02 UTC. Try again then.");
    expect(troubleText({ kind: 'rate_limited', retryAt: null }, where, true)).toBe("GitHub's search limit is used up for a minute. Try again.");
    expect(troubleText({ kind: 'rate_limited', retryAt: NOW + 300_000 }, where, false)).toBe("GitHub's rate limit for acme/api is used up until 14:05 UTC. Try again then.");
    expect(troubleText({ kind: 'rate_limited', retryAt: null }, where, false)).toBe("GitHub's rate limit for acme/api is used up for now. Try again in a minute.");
    expect(troubleUrl({ kind: 'rate_limited', retryAt: null }, where)).toBeNull();
  });

  it('GitHub refusing the App: suspended, or forbidden, in the cloud’s words', () => {
    const suspended = cloud(503, 'unavailable', 'The GitHub App is suspended on acme.', { reason: 'installation_suspended' });
    expect(listTrouble(suspended)).toEqual({ kind: 'forbidden', suspended: true });
    expect(troubleText({ kind: 'forbidden', suspended: true }, where, true)).toBe('The GitHub App is suspended on acme. An owner of acme can unsuspend it on GitHub.');
    const forbidden = cloud(503, 'unavailable', 'GitHub refused Otterflo’s App here (suspended, or a permission not approved).', { reason: 'installation_forbidden' });
    expect(listTrouble(forbidden)).toEqual({ kind: 'forbidden', suspended: false });
    expect(troubleText({ kind: 'forbidden', suspended: false }, where, true)).toBe("GitHub refused Otterflo's App on acme (suspended, or a permission not approved).");
    expect(listTrouble(new ProviderError(403, 'GitHub answered 403: Forbidden', null, { rateRemaining: '4000' }))).toEqual({ kind: 'forbidden', suspended: false });
    expect(troubleUrl({ kind: 'forbidden', suspended: false }, where)).toBe(where.settingsUrl);
  });

  it('passes on what already has its words: a sign-in that ended, the link gone, a plan, a 404, and the cloud not passing it through', () => {
    const revoked = cloud(403, 'person_revoked', 'This GitHub connection was revoked.', { reason: 'revoked' });
    expect(revoked.problem?.code).toBe('github_reconnect');
    expect(listTrouble(revoked)).toEqual({ kind: 'final' });
    expect(listTrouble(cloud(404, 'not_found', 'This GitHub installation isn’t linked to this workspace.'))).toEqual({ kind: 'final' });
    expect(listTrouble(cloud(403, 'plan_limit', 'Over the plan.'))).toEqual({ kind: 'final' });
    expect(listTrouble(cloud(404, 'not_found', 'Otterflo Cloud doesn’t pass this GitHub call through.', { reason: 'not_allowlisted' }))).toEqual({ kind: 'final' });
    expect(listTrouble(new ProviderError(404, 'GitHub answered 404: Not Found'))).toEqual({ kind: 'final' });
    expect(listTrouble(new AppError('invalid', 'Bad cursor.', 400))).toEqual({ kind: 'final' });
    expect(listTrouble(new Error('a bug'))).toEqual({ kind: 'final' });
  });

  it('GitHub out of reach, and any other refusal', () => {
    expect(listTrouble(new ProviderError(0, "GitHub can't be reached (ECONNRESET)."))).toEqual({ kind: 'unreachable' });
    expect(listTrouble(new ProviderError(502, 'GitHub answered 502.'))).toEqual({ kind: 'unreachable' });
    expect(listTrouble(new ProviderError(422, 'GitHub answered RepoPullRequests: Field is invalid'))).toEqual({ kind: 'failed' });
    expect(troubleText({ kind: 'unreachable' }, where, true)).toBe("GitHub can't be reached right now. Try again shortly.");
    expect(troubleText({ kind: 'failed' }, where, true)).toBe("GitHub couldn't list the pull requests of acme/api right now.");
  });

  it('answers 503 with the reason, where to fix it and when to try again, when nothing can be listed', () => {
    const permissions = troubleError({ kind: 'permissions' }, where, true);
    expect(permissions.getStatus()).toBe(503);
    expect(permissions.getResponse()).toEqual({ error: { code: 'unavailable', message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.", reason: 'permissions', url: where.settingsUrl } });
    const limited = troubleError({ kind: 'rate_limited', retryAt: NOW + 120_000 }, where, true);
    expect(limited.getResponse()).toMatchObject({ error: { reason: 'rate_limited', retryAt: '2026-12-18T14:02:00.000Z' } });
    expect(limited.getResponse()).not.toHaveProperty('error.url');
  });

  it('holds a refusal until GitHub may be asked again: a limit’s own time, else a minute', () => {
    expect(troubleHoldMs({ kind: 'rate_limited', retryAt: NOW + 120_000 }, NOW)).toBe(120_000);
    expect(troubleHoldMs({ kind: 'rate_limited', retryAt: NOW + 1_000 }, NOW)).toBe(5_000);
    expect(troubleHoldMs({ kind: 'rate_limited', retryAt: NOW + 3_600_000 }, NOW)).toBe(15 * 60_000);
    expect(troubleHoldMs({ kind: 'permissions' }, NOW)).toBe(60_000);
  });

  it('says why a pull request’s checks can’t be read, with the page where an owner fixes it', () => {
    expect(checksProblem(new ProviderError(403, 'GitHub answered PullRequestChecks: Resource not accessible by integration', null, { graphqlType: 'FORBIDDEN' }), where)).toEqual({
      message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
      url: where.settingsUrl,
    });
    // Not of the list of pull requests, which the list's words are about.
    expect(checksProblem(new ProviderError(422, 'GitHub answered PullRequestChecks: Field is invalid'), where)).toEqual({ message: "Checks aren't shown. GitHub couldn't read them right now.", url: null });
    // Worded for the page already: what GitHub said is under it, else its own words stay.
    const worded = unavailable("GitHub can't be reached right now. Try again shortly.");
    worded.cause = new ProviderError(429, 'GitHub answered PullRequestChecks: API rate limit exceeded', null, { graphqlType: 'RATE_LIMITED' });
    expect(checksProblem(worded, where)).toEqual({ message: "Checks aren't shown. GitHub's rate limit for acme/api is used up for now. Try again in a minute.", url: null });
    const ended = cloud(404, 'not_found', 'This GitHub installation isn’t linked to this workspace.');
    expect(checksProblem(Object.assign(ended.problem!, { cause: ended }), where)).toEqual({ message: `Checks aren't shown. ${ended.problem!.message}`, url: null });
    expect(checksProblem(new Error('a bug'), where)).toEqual({ message: "Checks aren't shown. GitHub couldn't read them right now.", url: null });
  });

  it('answers the checks alone with the same words, the installation’s page and the code the refusal had', () => {
    const limited = cloud(429, 'rate_limited', 'GitHub’s rate limit for Otterflo’s App is used up. Try again in a minute.', { reason: 'github_rate_limited' });
    const refused = checksError(Object.assign(limited.problem!, { cause: limited }), where);
    expect(refused.getStatus()).toBe(429);
    expect(refused).toMatchObject({ code: 'rate_limited', message: "Checks aren't shown. GitHub's rate limit for acme/api is used up for now. Try again in a minute." });
    const raw = checksError(new ProviderError(403, 'GitHub answered 403: Forbidden', null, { rateRemaining: '4000' }), where);
    expect(raw.getStatus()).toBe(503);
    expect(raw.getResponse()).toEqual({ error: { code: 'unavailable', message: "Checks aren't shown. GitHub refused Otterflo's App on acme (suspended, or a permission not approved).", url: where.settingsUrl } });
    expect(checksError(new ProviderError(0, "GitHub can't be reached."), where).getResponse()).toEqual({ error: { code: 'unavailable', message: "Checks aren't shown. GitHub can't be reached right now. Try again shortly." } });
  });

  it('names the installation a repo is reached through, or the repo’s owner when the provider doesn’t say', () => {
    const installation = { installationId: '9001', accountLogin: 'acme', accountType: 'Organization' };
    expect(troubleWhere('https://github.com', 'acme/api', installation)).toEqual(where);
    expect(troubleWhere('https://github.com', 'acme/api', { ...installation, accountLogin: '' })).toEqual({ ...where, settingsUrl: null });
    expect(troubleWhere('https://github.com', 'acme/api', null)).toEqual({ ...where, settingsUrl: null });
  });

  it('links an organization’s installation page, or a user’s own', () => {
    expect(installationSettingsUrl('https://github.com', { installationId: '9001', accountLogin: 'acme', accountType: 'Organization' })).toBe(
      'https://github.com/organizations/acme/settings/installations/9001',
    );
    expect(installationSettingsUrl('https://github.example/', { installationId: '9002', accountLogin: 'alexmorgan', accountType: 'User' })).toBe('https://github.example/settings/installations/9002');
  });
});
