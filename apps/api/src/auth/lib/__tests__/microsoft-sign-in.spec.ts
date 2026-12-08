import { betterAuth } from 'better-auth';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { buildAuthOptions } from '../auth.options.js';
import { MICROSOFT_CONSUMER_TENANT, microsoftAccountKey, microsoftEmailProven, microsoftEnabled, microsoftProvider } from '../microsoft-sign-in.js';

const TENANT = '3f1c2a4e-8b7d-4c6a-9e2f-1a2b3c4d5e6f';
const OID = '00000000-0000-0000-66f3-3332eca7ea81';

const baseEnv = {
  NODE_ENV: 'development',
  API_PUBLIC_URL: 'http://localhost:4302',
  WEB_URL: 'http://localhost:4301',
  DATABASE_URL: 'postgres://user:pass@localhost:1/none',
  REDIS_URL: 'redis://localhost:1',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  STORAGE_INTERNAL_URL: 'http://localhost:4303',
  STORAGE_PUBLIC_URL: 'http://localhost:4303',
  STORAGE_SERVICE_TOKEN: 't',
};
const pool = new pg.Pool({ connectionString: 'postgres://user:pass@localhost:1/none', max: 1 });
const mailer = { sendVerifyEmail: async () => {}, sendResetPassword: async () => {}, sendInvitation: async () => {}, sendSignInCode: async () => {} };
const withMicrosoft = (extra: Record<string, string> = {}) =>
  parseEnv({ ...baseEnv, MICROSOFT_CLIENT_ID: 'acme-app-id', MICROSOFT_CLIENT_SECRET: 'local-test-secret', ...extra });

describe('the account key', () => {
  it('is the tenant and the object id, lowercased, never the email', () => {
    expect(microsoftAccountKey({ tid: TENANT.toUpperCase(), oid: OID, email: 'alex@acme.example' })).toBe(`${TENANT}:${OID}`);
  });

  it('refuses a token without both', () => {
    expect(() => microsoftAccountKey({ oid: OID })).toThrow(/tid and oid/);
    expect(() => microsoftAccountKey({ tid: TENANT })).toThrow(/tid and oid/);
    expect(() => microsoftAccountKey({ tid: 'acme', oid: OID })).toThrow(/tid and oid/);
  });
});

describe('a proven email', () => {
  it('is one with xms_edov true', () => {
    expect(microsoftEmailProven({ tid: TENANT, email: 'alex@acme.example', xms_edov: true })).toBe(true);
    expect(microsoftEmailProven({ tid: TENANT, email: 'alex@acme.example', xms_edov: 'true' })).toBe(true);
  });

  it('is a personal account whose email is its verified primary address', () => {
    expect(microsoftEmailProven({ tid: MICROSOFT_CONSUMER_TENANT, email: 'Sam@Outlook.example', verified_primary_email: ['sam@outlook.example'] })).toBe(true);
    expect(microsoftEmailProven({ tid: MICROSOFT_CONSUMER_TENANT, email: 'sam@outlook.example', verified_primary_email: 'sam@outlook.example' })).toBe(true);
    expect(microsoftEmailProven({ tid: MICROSOFT_CONSUMER_TENANT, email: 'sam@outlook.example', verified_primary_email: ['other@outlook.example'] })).toBe(false);
    expect(microsoftEmailProven({ tid: MICROSOFT_CONSUMER_TENANT, email: 'sam@outlook.example' })).toBe(false);
  });

  it("is nothing else: a work tenant's verified_primary_email, email_verified, or xms_edov false", () => {
    expect(microsoftEmailProven({ tid: TENANT, email: 'dana@acme.example', verified_primary_email: ['dana@acme.example'] })).toBe(false);
    expect(microsoftEmailProven({ tid: TENANT, email: 'dana@acme.example', email_verified: true } as never)).toBe(false);
    expect(microsoftEmailProven({ tid: TENANT, email: 'dana@acme.example', xms_edov: false })).toBe(false);
    expect(microsoftEmailProven({ tid: TENANT, email: 'dana@acme.example', xms_edov: 1 })).toBe(false);
    expect(microsoftEmailProven({ tid: TENANT, xms_edov: true })).toBe(false);
  });
});

describe('the provider', () => {
  it('is on only with both the client id and secret', () => {
    expect(microsoftEnabled(parseEnv(baseEnv))).toBe(false);
    expect(microsoftProvider(parseEnv(baseEnv), pool)).toBeUndefined();
    expect(() => parseEnv({ ...baseEnv, MICROSOFT_CLIENT_ID: 'id' })).toThrow(/MICROSOFT_CLIENT_SECRET/);
    expect(microsoftEnabled(withMicrosoft())).toBe(true);
  });

  it('asks only for sign-in scopes, lets the person pick the account, and skips the photo', () => {
    const provider = microsoftProvider(withMicrosoft(), pool)!;
    expect(provider).toMatchObject({
      tenantId: 'common',
      prompt: 'select_account',
      disableDefaultScope: true,
      scope: ['openid', 'profile', 'email', 'User.Read'],
      disableProfilePhoto: true,
      requireEmailVerification: true,
    });
    expect(microsoftProvider(withMicrosoft({ MICROSOFT_TENANT_ID: 'organizations' }), pool)!.tenantId).toBe('organizations');
    expect(() => withMicrosoft({ MICROSOFT_TENANT_ID: 'acme/../x' })).toThrow(/MICROSOFT_TENANT_ID/);
  });

  it("is never trusted for linking, and Better Auth's authorize URL carries the settings", async () => {
    const options = buildAuthOptions({ env: withMicrosoft(), pool, mailer });
    expect(options.account.accountLinking.trustedProviders).toEqual(['google']);
    const auth = betterAuth(options);
    const context = await auth.$context;
    const provider = context.socialProviders.find((p) => p.id === 'microsoft')!;
    const url = await provider.createAuthorizationURL({ state: 's', codeVerifier: 'v'.repeat(43), redirectURI: 'http://localhost:4302/api/auth/callback/microsoft' });
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('scope')).toBe('openid profile email User.Read');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    // Keyed on tid:oid (the plugin's account subject), not Better Auth's oid alone.
    expect(await provider.accountSubject({ tokens: {}, profile: { tid: TENANT, oid: OID } })).toBe(`${TENANT}:${OID}`);
  });
});
