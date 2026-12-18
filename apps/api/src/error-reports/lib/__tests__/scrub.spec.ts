import { describe, expect, it } from 'vitest';
import { asError, environmentSecrets, scrubError, scrubFacts, scrubText, SCRUBBED } from '../scrub.js';

// Fake secrets only: shaped like the real ones, valid nowhere.
const GITHUB_TOKEN = 'ghs_FAKEfake0123456789abcdefABCDEF0123';
const OTTERFLO_KEY = 'ofk_FAKEfakeFAKEfake0123456789';
const ANTHROPIC = 'sk-ant-api03-FAKEfakeFAKEfake0123456789';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.FAKEsignature0123';
const ENV_SECRET = 'better-auth-secret-FAKE-not-a-real-one-42';

describe('scrubText', () => {
  it('takes out token shapes, credential headers, query strings, emails and known secrets', () => {
    const text = [
      `GitHub refused ${GITHUB_TOKEN} for ${OTTERFLO_KEY} and ${ANTHROPIC}`,
      `jwt ${JWT}`,
      'Authorization: Bearer abcdefghijklmnop0123456789',
      'Cookie: better-auth.session_token=abcdef0123456789',
      'GET https://api.example.com/v1/invitations/preview?token=invite-code-123&code=987654 failed',
      'POST /v1/hooks/abc?secret=hook-secret-value answered 500',
      'password=hunter2hunter2 for alex.morgan@acme.example',
      `the config held ${ENV_SECRET}`,
      'postgres://otterflo:db-password-FAKE-1234@db.internal:5432/otterflo',
    ].join('\n');
    const out = scrubText(text, [ENV_SECRET], 10_000);
    for (const planted of [GITHUB_TOKEN, OTTERFLO_KEY, 'FAKEfakeFAKEfake0123456789', JWT, 'abcdefghijklmnop0123456789', 'abcdef0123456789', 'invite-code-123', '987654', 'hook-secret-value', 'hunter2hunter2', 'alex.morgan@acme.example', ENV_SECRET, 'db-password-FAKE-1234']) {
      expect(out).not.toContain(planted);
    }
    expect(out).toContain('GitHub refused');
    expect(out).toContain('https://api.example.com/v1/invitations/preview?…');
    expect(out).toContain('[email]');
    expect(out).toContain(SCRUBBED);
  });

  it('keeps ids, file paths in stacks and ordinary words', () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'name')\n    at PullListService.list (/app/dist/pull-requests/services/pull-list.service.js:120:31)\n    workspace 0b9c6c5e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
    expect(scrubText(text, [], 10_000)).toBe(text);
  });

  it('clips long text', () => {
    expect(scrubText('x'.repeat(5_000), [], 100)).toHaveLength(100);
  });
});

describe('environmentSecrets', () => {
  it("finds the environment's secrets, a URL's password and a list's entries, never its public addresses", () => {
    const found = environmentSecrets({
      BETTER_AUTH_SECRET: ENV_SECRET,
      DATABASE_URL: 'postgres://otterflo:db-password-FAKE-1234@db.internal:5432/otterflo',
      ENCRYPTION_KEYS: 'v1:FAKEkeyFAKEkey01,v2:FAKEkeyFAKEkey02',
      API_PUBLIC_URL: 'https://api.otterflo.example',
      POSTHOG_HOST: 'https://us.i.posthog.com',
      NODE_ENV: 'production',
      SHORT_KEY: 'abc',
    });
    expect(found).toContain(ENV_SECRET);
    expect(found).toContain('db-password-FAKE-1234');
    expect(found).toContain('v1:FAKEkeyFAKEkey01');
    expect(found).not.toContain('https://api.otterflo.example');
    expect(found).not.toContain('https://us.i.posthog.com');
    expect(found).not.toContain('production');
    expect(found).not.toContain('abc');
  });
});

describe('scrubFacts', () => {
  it('drops secret-named keys and bodies, scrubs text, joins paths and keeps scalars', () => {
    expect(
      scrubFacts({
        repo: 'acme/api',
        githubStatus: 422,
        githubErrorPath: ['repository', 'pullRequests', 0],
        token: GITHUB_TOKEN,
        authorization: 'Bearer x',
        body: '{"query":"…"}',
        nested: { a: 1 },
        message: `refused ${GITHUB_TOKEN}`,
        ok: false,
        none: null,
      }),
    ).toEqual({ repo: 'acme/api', githubStatus: 422, githubErrorPath: 'repository.pullRequests.0', message: `refused ${SCRUBBED}`, ok: false, none: null });
  });
});

describe('scrubError', () => {
  it("scrubs the message, the stack and the causes, and keeps the error's class", () => {
    class ProviderError extends Error {}
    const cause = new Error(`inner ${GITHUB_TOKEN}`);
    const error = new ProviderError(`outer ${OTTERFLO_KEY}`, { cause });
    const scrubbed = scrubError(error);
    expect(scrubbed.name).toBe('ProviderError');
    expect(JSON.stringify(scrubbed)).not.toContain(GITHUB_TOKEN);
    expect(JSON.stringify(scrubbed)).not.toContain(OTTERFLO_KEY);
    const rebuilt = asError(scrubbed);
    expect(rebuilt.name).toBe('ProviderError');
    expect((rebuilt.cause as Error).message).toBe(`inner ${SCRUBBED}`);
  });

  it('describes what was thrown that is not an error', () => {
    expect(scrubError('plain words').message).toBe('plain words');
    expect(scrubError({ code: 7 }).message).toBe('{"code":7}');
  });
});
