import { describe, expect, it } from 'vitest';
import { parseEnv, trustedOrigins, trustProxySetting } from '../env.js';

const valid = {
  API_PUBLIC_URL: 'http://localhost:4302/',
  WEB_URL: 'http://localhost:4301',
  CORS_ORIGINS: 'http://localhost:4301, http://app.otterflo.localhost:4300',
  DATABASE_URL: 'postgres://otterflo:otterflo@localhost:4332/otterflo',
  REDIS_URL: 'redis://localhost:4379',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  STORAGE_INTERNAL_URL: 'http://localhost:4303',
  STORAGE_PUBLIC_URL: 'http://localhost:4303',
  STORAGE_SERVICE_TOKEN: 'local-only-service-token',
};

describe('parseEnv', () => {
  it('applies defaults and normalizes values', () => {
    const env = parseEnv({ ...valid, SMTP_URL: '', GOOGLE_CLIENT_ID: '' });
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 4302,
      API_PUBLIC_URL: 'http://localhost:4302',
      CORS_ORIGINS: ['http://localhost:4301', 'http://app.otterflo.localhost:4300'],
      AUTH_COOKIE_PREFIX: 'otterflo',
      TRUST_PROXY: 'loopback',
      MAIL_FROM: 'Otterflo <hello@otterflo.localhost>',
    });
    expect(env.SMTP_URL).toBeUndefined();
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(true);
    expect(parseEnv({ ...valid, ALLOW_PRIVATE_MODEL_ENDPOINTS: ' FALSE ' }).ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(false);
    expect(() => parseEnv({ ...valid, ALLOW_PRIVATE_MODEL_ENDPOINTS: 'no' })).toThrow(/ALLOW_PRIVATE_MODEL_ENDPOINTS: must be true or false/);
  });

  it('lists every problem at once', () => {
    const { BETTER_AUTH_SECRET: _secret, ...rest } = valid;
    let message = '';
    try {
      parseEnv({ ...rest, WEB_URL: 'not a url' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/BETTER_AUTH_SECRET/);
    expect(message).toMatch(/WEB_URL/);
    expect(() => parseEnv({ ...valid, GOOGLE_CLIENT_ID: 'id' })).toThrow(/GOOGLE_CLIENT_SECRET/);
    expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: 'short' })).toThrow(/openssl rand -base64 32/);
  });

  it("reads Otterflo Cloud's settings, and refuses the fake in production", () => {
    expect(parseEnv(valid)).toMatchObject({ OTTERFLO_CLOUD: 'live', OTTERFLO_CLOUD_URL: 'https://cloud.otterflo.com', OTTERFLO_CLOUD_WEB_URL: 'https://app.otterflo.com', IMAP_PLUGIN: 'direct', SERVER_ADMIN_EMAILS: [] });
    expect(parseEnv({ ...valid, SERVER_ADMIN_EMAILS: 'alex@acme.example, dana@acme.example' }).SERVER_ADMIN_EMAILS).toEqual(['alex@acme.example', 'dana@acme.example']);
    expect(() => parseEnv({ ...valid, NODE_ENV: 'production', OTTERFLO_CLOUD: 'fake' })).toThrow(/OTTERFLO_CLOUD: the fake Otterflo Cloud/);
    expect(() => parseEnv({ ...valid, OTTERFLO_CLOUD_KEY: 'pa_live_old_key_0000' })).toThrow(/OTTERFLO_CLOUD_KEY/);
    expect(() => parseEnv({ ...valid, OTTERFLO_CLOUD_KEY: 'ofck_live_abcd1234', OTTERFLO_CLOUD_SERVICE_TOKEN: 'x'.repeat(32) })).toThrow(/not both/);
    expect(() => parseEnv({ ...valid, IMAP_PLUGIN: 'primaryapi' })).toThrow(/IMAP_PLUGIN/);
    // Hosted Otterflo names its server admins: never the oldest workspace's owners.
    expect(() => parseEnv({ ...valid, OTTERFLO_CLOUD_SERVICE_TOKEN: 'x'.repeat(32) })).toThrow(/SERVER_ADMIN_EMAILS: hosted Otterflo/);
    expect(parseEnv({ ...valid, OTTERFLO_CLOUD_SERVICE_TOKEN: 'x'.repeat(32), SERVER_ADMIN_EMAILS: 'dana@otterflo.example' }).SERVER_ADMIN_EMAILS).toEqual(['dana@otterflo.example']);
  });

  it('turns Turnstile on with both of its keys, never one alone', () => {
    const off = parseEnv(valid);
    expect([off.TURNSTILE_SITE_KEY, off.TURNSTILE_SECRET_KEY, off.TURNSTILE_VERIFY_URL]).toEqual([undefined, undefined, 'https://challenges.cloudflare.com/turnstile/v0/siteverify']);
    expect(parseEnv({ ...valid, TURNSTILE_SITE_KEY: '0x4AAAAAAA', TURNSTILE_SECRET_KEY: '0x4AAAAAAA-secret' })).toMatchObject({ TURNSTILE_SITE_KEY: '0x4AAAAAAA', TURNSTILE_SECRET_KEY: '0x4AAAAAAA-secret' });
    expect(() => parseEnv({ ...valid, TURNSTILE_SITE_KEY: '0x4AAAAAAA' })).toThrow(/both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY/);
    expect(() => parseEnv({ ...valid, TURNSTILE_SECRET_KEY: '0x4AAAAAAA-secret' })).toThrow(/both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY/);
  });

  it("takes a web service of the server's own with both its address and token, and prices web calls (contracts/web-tools.md)", () => {
    const none = parseEnv(valid);
    expect([none.WEB_SERVICE_URL, none.WEB_SERVICE_TOKEN, none.WEB_SEARCH_PRICE_CENTS, none.WEB_FETCH_PRICE_CENTS]).toEqual([undefined, undefined, 0.2, 0.2]);
    expect(parseEnv({ ...valid, WEB_SERVICE_URL: 'https://web.acme.example/v1/', WEB_SERVICE_TOKEN: 'web-token-0123456789', WEB_FETCH_PRICE_CENTS: '0' })).toMatchObject({
      WEB_SERVICE_URL: 'https://web.acme.example/v1',
      WEB_SERVICE_TOKEN: 'web-token-0123456789',
      WEB_FETCH_PRICE_CENTS: 0,
    });
    expect(() => parseEnv({ ...valid, WEB_SERVICE_URL: 'https://web.acme.example' })).toThrow(/WEB_SERVICE_URL: Set WEB_SERVICE_URL and WEB_SERVICE_TOKEN together, or neither/);
    expect(() => parseEnv({ ...valid, WEB_SERVICE_TOKEN: 'web-token-0123456789' })).toThrow(/WEB_SERVICE_URL and WEB_SERVICE_TOKEN together/);
    expect(() => parseEnv({ ...valid, WEB_SERVICE_URL: 'https://web.acme.example', WEB_SERVICE_TOKEN: 'short' })).toThrow(/WEB_SERVICE_TOKEN: must be at least 16 characters/);
    expect(() => parseEnv({ ...valid, WEB_SEARCH_PRICE_CENTS: '-1' })).toThrow(/WEB_SEARCH_PRICE_CENTS/);
  });

  it('reads who may sign up: open by default, invite with its lists', () => {
    expect(parseEnv(valid)).toMatchObject({ SIGNUP_MODE: 'open', SIGNUP_ALLOWED_EMAILS: [], SIGNUP_ALLOWED_DOMAINS: [] });
    expect(parseEnv({ ...valid, SIGNUP_MODE: 'invite', SIGNUP_ALLOWED_DOMAINS: 'acme.example, salesrevv.example', SIGNUP_WAITLIST_URL: 'https://otterflo.example/waitlist/' })).toMatchObject({
      SIGNUP_MODE: 'invite',
      SIGNUP_ALLOWED_DOMAINS: ['acme.example', 'salesrevv.example'],
      SIGNUP_WAITLIST_URL: 'https://otterflo.example/waitlist',
    });
    expect(() => parseEnv({ ...valid, SIGNUP_MODE: 'closed' })).toThrow(/SIGNUP_MODE/);
    expect(parseEnv(valid).AUTH_RATE_LIMIT).toBeUndefined();
    expect(() => parseEnv({ ...valid, AUTH_RATE_LIMIT: 'yes' })).toThrow(/AUTH_RATE_LIMIT/);
  });

  it('reads IAM database auth, which needs a region', () => {
    expect(parseEnv(valid).DATABASE_IAM_AUTH).toBe(false);
    expect(parseEnv({ ...valid, DATABASE_IAM_AUTH: 'true', AWS_REGION: 'us-east-2' })).toMatchObject({ DATABASE_IAM_AUTH: true, AWS_REGION: 'us-east-2' });
    expect(() => parseEnv({ ...valid, DATABASE_IAM_AUTH: 'true' })).toThrow(/DATABASE_IAM_REGION: IAM database auth needs a region/);
    expect(() => parseEnv({ ...valid, DATABASE_IAM_AUTH: 'true', DATABASE_IAM_REGION: 'Ohio' })).toThrow(/an AWS region/);
  });

  it('reads the encryption keys, newest first, and stops on a bad entry naming only the entry', () => {
    expect(parseEnv(valid).ENCRYPTION_KEYS).toEqual([]);
    const a = Buffer.alloc(32, 1).toString('base64');
    const wrapped = Buffer.from('ciphertext').toString('base64');
    const env = parseEnv({ ...valid, ENCRYPTION_KEYS: `k2:kms:${wrapped},k1:${a}`, ENCRYPTION_KMS_KEY_ID: 'alias/otterflo/encryption-keys', AWS_REGION: 'us-east-2' });
    expect(env.ENCRYPTION_KEYS.map((spec) => [spec.kid, 'kms' in spec ? 'kms' : 'key'])).toEqual([
      ['k2', 'kms'],
      ['k1', 'key'],
    ]);
    expect(env.ENCRYPTION_KMS_KEY_ID).toBe('alias/otterflo/encryption-keys');
    let message = '';
    try {
      parseEnv({ ...valid, ENCRYPTION_KEYS: `k1:${a},k2:c2hvcnQ=` });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/ENCRYPTION_KEYS: entry #2 \(k2\): the key must be 32 random bytes in base64/);
    expect(message).not.toContain(a);
    expect(message).not.toContain('c2hvcnQ=');
    expect(() => parseEnv({ ...valid, ENCRYPTION_KEYS: `k1:kms:${wrapped}` })).toThrow(/kms: entries need AWS_REGION/);
  });

  it("reads the operator's workspace lists and the sandbox limit", () => {
    expect(parseEnv(valid)).toMatchObject({ MACHINES_WORKSPACES: [], SANDBOX_EGRESS_WORKSPACES: [] });
    expect(parseEnv(valid).WORKSPACE_SANDBOX_LIMIT).toBeUndefined();
    expect(parseEnv({ ...valid, MACHINES_WORKSPACES: 'acme, salesrevv', WORKSPACE_SANDBOX_LIMIT: '2' })).toMatchObject({ MACHINES_WORKSPACES: ['acme', 'salesrevv'], WORKSPACE_SANDBOX_LIMIT: 2 });
    expect(() => parseEnv({ ...valid, WORKSPACE_SANDBOX_LIMIT: '-1' })).toThrow(/WORKSPACE_SANDBOX_LIMIT/);
    expect(parseEnv({ ...valid, PERSON_SANDBOX_LIMIT: '2', WORKSPACES_PER_PERSON: '3' })).toMatchObject({ PERSON_SANDBOX_LIMIT: 2, WORKSPACES_PER_PERSON: 3 });
  });

  it('trusts the web app and CORS origins', () => {
    expect(trustedOrigins(parseEnv(valid))).toEqual(['http://localhost:4301', 'http://app.otterflo.localhost:4300']);
  });
});

describe('trustProxySetting', () => {
  it('maps TRUST_PROXY to what Express expects', () => {
    expect(trustProxySetting('true')).toBe(true);
    expect(trustProxySetting('false')).toBe(false);
    expect(trustProxySetting('2')).toBe(2);
    expect(trustProxySetting('uniquelocal')).toBe('uniquelocal');
  });
});
