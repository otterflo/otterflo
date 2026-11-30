import { betterAuth } from 'better-auth';
import { getAuthTables } from 'better-auth/db';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { apiKeyFromHeaders } from '../api-key-header.js';
import { AUTH_TABLES, authRateLimitOn, BROWSER_ROUTES, buildAuthOptions } from '../auth.options.js';

const depsFor = (NODE_ENV: 'development' | 'test' | 'production') => ({
  env: parseEnv({
    NODE_ENV,
    API_PUBLIC_URL: 'http://localhost:4302',
    WEB_URL: 'http://localhost:4301',
    DATABASE_URL: 'postgres://user:pass@localhost:1/none',
    REDIS_URL: 'redis://localhost:1',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    STORAGE_INTERNAL_URL: 'http://localhost:4303',
    STORAGE_PUBLIC_URL: 'http://localhost:4303',
    STORAGE_SERVICE_TOKEN: 't',
  }),
  pool: new pg.Pool({ connectionString: 'postgres://user:pass@localhost:1/none', max: 1 }),
  mailer: { sendVerifyEmail: async () => {}, sendResetPassword: async () => {}, sendInvitation: async () => {}, sendSignInCode: async () => {} },
});
const optionsFor = (NODE_ENV: 'development' | 'test' | 'production') => buildAuthOptions(depsFor(NODE_ENV));

const options = optionsFor('development');
type OrganizationPlugin = Extract<ReturnType<typeof optionsFor>['plugins'][number], { id: 'organization' }>;
const organizationOptions = (built: ReturnType<typeof optionsFor>) =>
  (built.plugins.find((plugin) => plugin.id === 'organization') as OrganizationPlugin).options;

describe('Better Auth schema', () => {
  // Columns are snake_case (SnakeNamingStrategy). An unmapped camelCase field would make
  // Better Auth write to a column the migrations never created.
  it('maps every field to a snake_case column', () => {
    const camelCase: string[] = [];
    for (const [model, table] of Object.entries(getAuthTables(options))) {
      for (const [field, attribute] of Object.entries(table.fields)) {
        const column = (attribute as { fieldName?: string }).fieldName ?? field;
        if (/[A-Z]/.test(column)) camelCase.push(`${model}.${field} -> ${column}`);
      }
    }
    expect(camelCase).toEqual([]);
  });

  it('uses the tables the migrations create', () => {
    const tables = Object.values(getAuthTables(options)).map((table) => table.modelName);
    expect(tables.sort()).toEqual(Object.values(AUTH_TABLES).sort());
  });
});

describe('production flags', () => {
  it('requires verified emails in production only: to sign in and to answer invitations', () => {
    const production = optionsFor('production');
    expect(production.emailAndPassword.requireEmailVerification).toBe(true);
    expect(production.emailVerification.sendOnSignUp).toBe(true);
    expect(organizationOptions(production).requireEmailVerificationOnInvitation).toBe(true);

    for (const env of ['development', 'test'] as const) {
      const local = optionsFor(env);
      expect(local.emailAndPassword.requireEmailVerification).toBe(false);
      expect(local.emailVerification.sendOnSignUp).toBe(false);
      expect(organizationOptions(local).requireEmailVerificationOnInvitation).toBe(false);
    }
  });
});

describe('rate limits', () => {
  it('count in production only, unless AUTH_RATE_LIMIT says', () => {
    expect(authRateLimitOn({ NODE_ENV: 'production' })).toBe(true);
    expect(authRateLimitOn({ NODE_ENV: 'development' })).toBe(false);
    expect(authRateLimitOn({ NODE_ENV: 'test', AUTH_RATE_LIMIT: 'on' })).toBe(true);
    expect(authRateLimitOn({ NODE_ENV: 'production', AUTH_RATE_LIMIT: 'off' })).toBe(false);
    expect(optionsFor('production').rateLimit.enabled).toBe(true);
  });

  it('use the storage they are given: Redis, from the auth module', () => {
    const customStorage = { consume: async () => ({ allowed: true, retryAfter: null }) };
    const built = buildAuthOptions({ ...depsFor('production'), rateLimitStorage: customStorage });
    expect(built.rateLimit).toMatchObject({ enabled: true, customStorage });
  });
});

describe('routes browsers may call', () => {
  it('lists only routes Better Auth has', () => {
    const auth = betterAuth(options);
    const paths = new Set(Object.values(auth.api).map((endpoint) => (endpoint as { path?: string }).path));
    expect([...BROWSER_ROUTES].filter((route) => !paths.has(route))).toEqual([]);
  });

  it('leaves out the routes that would skip the product API', () => {
    for (const route of [
      '/organization/invite-member',
      '/organization/list-invitations',
      '/organization/get-full-organization',
      '/organization/cancel-invitation',
      '/organization/update-member-role',
      '/organization/remove-member',
      '/organization/update',
      '/api-key/create',
      '/get-access-token',
    ]) {
      expect(BROWSER_ROUTES.has(route), route).toBe(false);
    }
  });
});

describe('invitation roles', () => {
  const create = organizationOptions(options).organizationHooks!.beforeCreateInvitation!;
  const invite = (role: string) =>
    create({
      invitation: { email: 'sam@example.com', role, organizationId: 'w', inviterId: 'u' },
      inviter: {} as never,
      organization: {} as never,
    });

  it('accepts exactly admin or member', async () => {
    await expect(invite('admin')).resolves.toBeUndefined();
    await expect(invite('member')).resolves.toBeUndefined();
  });

  it('refuses owner, lists of roles and padded names', async () => {
    for (const role of ['member, owner', 'member,owner', 'owner', ' admin', 'admin,member', '']) {
      await expect(invite(role), role).rejects.toMatchObject({ statusCode: 400 });
    }
  });
});

describe('apiKeyFromHeaders', () => {
  it('finds ofk_ keys in Authorization or X-API-Key, and nothing else', () => {
    expect(apiKeyFromHeaders({ authorization: 'Bearer ofk_abc' })).toBe('ofk_abc');
    expect(apiKeyFromHeaders(new Headers({ authorization: 'bearer   ofk_abc ' }))).toBe('ofk_abc');
    expect(apiKeyFromHeaders({ 'x-api-key': 'ofk_xyz' })).toBe('ofk_xyz');
    expect(apiKeyFromHeaders({ authorization: 'Bearer eyJhbGciOi.session' })).toBeNull();
    expect(apiKeyFromHeaders({ authorization: 'Basic b2ZrX2FiYw==' })).toBeNull();
    expect(apiKeyFromHeaders({})).toBeNull();
  });
});

describe('Google tokens at rest', () => {
  it('has Better Auth encrypt the access and refresh tokens, and encrypts the id token itself', async () => {
    expect(options.account.encryptOAuthTokens).toBe(true);
    const hooks = options.databaseHooks.account;
    const created = await hooks.create.before({ providerId: 'google', accessToken: 'ya29.x', idToken: 'a.b.c' } as never, null);
    expect(created.data).toMatchObject({ providerId: 'google', accessToken: 'ya29.x' });
    expect(created.data.idToken).toMatch(/^[0-9a-f]+$/);
    const updated = await hooks.update.before({ idToken: 'a.b.c', scope: 'openid' } as never, null);
    expect(updated?.data.idToken).toMatch(/^[0-9a-f]+$/);
    // A change without an id token is left as it is.
    expect(await hooks.update.before({ scope: 'openid' } as never, null)).toBeUndefined();
  });
});

describe('sign-ups in the log', () => {
  it("writes one line per person who signs up, with the token the operator's alarm counts and nothing about who", async () => {
    const lines: string[] = [];
    const built = buildAuthOptions({ ...depsFor('production'), log: (line) => lines.push(line) });
    await built.databaseHooks.user.create.after();
    expect(lines).toEqual(['A person signed up metric=signup']);
  });
});
