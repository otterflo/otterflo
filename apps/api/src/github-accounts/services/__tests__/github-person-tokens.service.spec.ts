import { hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Keyring } from '../../../encryption/lib/keyring.js';
import type { PersonActor } from '../../../github/lib/github-actor.js';
import { FakeGithubProvider } from '../../../github/services/fake-github.provider.js';
import type { GithubPersonLink } from '../../entities/github-person-link.entity.js';
import { GithubPersonTokensService } from '../github-person-tokens.service.js';

const SECRET = 'a-better-auth-secret-of-enough-length';

/** The few Redis commands the tokens use, in memory: a lock that expires, and its release. */
class MemoryRedis {
  readonly values = new Map<string, { value: string; until: number }>();
  async set(key: string, value: string, _px: 'PX', ms: number, _nx: 'NX'): Promise<'OK' | null> {
    const kept = this.values.get(key);
    if (kept && kept.until > Date.now()) return null;
    this.values.set(key, { value, until: Date.now() + ms });
    return 'OK';
  }
  async exists(key: string): Promise<number> {
    const kept = this.values.get(key);
    return kept && kept.until > Date.now() ? 1 : 0;
  }
  async eval(_script: string, _keys: number, key: string, owner: string): Promise<number> {
    if (this.values.get(key)?.value !== owner) return 0;
    this.values.delete(key);
    return 1;
  }
}

/** The links table, in memory: what the tokens service reads and writes of it. */
class MemoryLinks {
  readonly rows = new Map<string, GithubPersonLink>();
  createQueryBuilder() {
    let id = '';
    const builder = {
      addSelect: () => builder,
      where: (_sql: string, params: { id?: string }) => {
        id = params.id ?? '';
        return builder;
      },
      getOne: async () => {
        const row = this.rows.get(id);
        return row ? { ...row } : null;
      },
    };
    return builder;
  }
  async update(where: { id: string }, values: Partial<GithubPersonLink>) {
    const row = this.rows.get(where.id);
    if (row) Object.assign(row, values);
  }
  async query(_sql: string, [id, reason]: [string, string]) {
    const row = this.rows.get(id);
    if (!row || row.status !== 'active') return [[], 0];
    Object.assign(row, { status: 'needs_reconnect', statusReason: reason, accessTokenSealed: null, refreshTokenSealed: null });
    return [[{ user_id: row.userId }], 1];
  }
}

function setUp() {
  const github = new FakeGithubProvider({ GITHUB_PROVIDER: 'fake', GITHUB_URL: 'https://github.fake.invalid' } as never);
  const links = new MemoryLinks();
  const redis = new MemoryRedis();
  const published: Array<{ userId: string; status: unknown }> = [];
  const hub = { publish: async (_type: string, deliveries: Array<{ userId: string; data: { status: unknown } }>) => void published.push(...deliveries.map((d) => ({ userId: d.userId, status: d.data.status }))) };
  const keyring = new Keyring([{ kid: 'a', key: Buffer.alloc(32, 7) }], SECRET);
  const tokens = new GithubPersonTokensService(links as never, github, { GITHUB_PROVIDER: 'fake' } as never, { client: redis } as never, hub as never, keyring);
  tokens.onModuleInit();
  return { github, links, redis, published, keyring, tokens };
}

/** Alex signed in on the fake GitHub: a link with their sealed tokens. */
async function signIn(env: ReturnType<typeof setUp>) {
  const people = env.github.people;
  const code = people.authorize({ login: 'alexmorgan', challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', redirectUri: 'cb' });
  const tokens = await people.exchange({ code, verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', redirectUri: 'cb' });
  const id = '7f9a7a40-0000-4000-8000-000000000001';
  env.links.rows.set(id, {
    id,
    userId: 'u1',
    provider: 'fake',
    githubUserId: '70000',
    login: 'alexmorgan',
    status: 'active',
    statusReason: null,
    ...env.tokens.sealedTokens(id, tokens),
  } as GithubPersonLink);
  const actor: PersonActor = { kind: 'person', userId: 'u1', name: 'Alex Morgan', login: 'alexmorgan', linkId: id };
  return { id, actor, tokens };
}

describe("people's GitHub tokens", () => {
  it('seals each token with github-user-token, bound to its row and field', async () => {
    const env = setUp();
    const { id, tokens } = await signIn(env);
    const row = env.links.rows.get(id)!;
    expect(row.accessTokenSealed).toMatch(/^v2\.a\./);
    expect(row.accessTokenSealed).not.toContain(tokens.accessToken);
    expect(env.tokens.open(id, 'access', row.accessTokenSealed!)).toBe(tokens.accessToken);
    expect(env.tokens.open(id, 'refresh', row.refreshTokenSealed!)).toBe(tokens.refreshToken);
    // Moved to another field or row, it doesn't open.
    expect(() => env.tokens.open(id, 'refresh', row.accessTokenSealed!)).toThrow();
    expect(() => env.tokens.open('another-row', 'access', row.accessTokenSealed!)).toThrow();
    // Another purpose's key doesn't open it.
    expect(() => env.keyring.sealer('secret-value').open(row.accessTokenSealed!, `github-user-token:${id}:access`)).toThrow();
  });

  it("without a keyring, seals with BETTER_AUTH_SECRET's own key for the purpose", () => {
    const keyring = new Keyring([], SECRET);
    const legacy = Buffer.from(hkdfSync('sha256', Buffer.from(SECRET), Buffer.from('otterflo-api'), Buffer.from('otterflo/github-user-token/v1'), 32));
    expect(keyring.legacyKey('github-user-token').equals(legacy)).toBe(true);
    const sealed = keyring.sealer('github-user-token').seal('ghu_x', 'github-user-token:r:access');
    expect(sealed.startsWith('v1.')).toBe(true);
  });

  it('hands the provider’s calls the credential, refreshed first when it has less than 5 minutes left', async () => {
    const env = setUp();
    const { id, actor, tokens } = await signIn(env);
    expect(await env.tokens.credential(actor)).toEqual({ kind: 'token', token: tokens.accessToken });
    env.links.rows.get(id)!.accessExpiresAt = new Date(Date.now() + 60_000);
    const fresh = await env.tokens.credential(actor);
    expect(fresh.kind === 'token' && fresh.token).not.toBe(tokens.accessToken);
    expect(env.github.people.refreshes).toEqual(['alexmorgan']);
  });

  it('refreshes once when two calls find the token refused at the same time', async () => {
    const env = setUp();
    const { actor, tokens } = await signIn(env);
    const used = { kind: 'token' as const, token: tokens.accessToken };
    const [first, second] = await Promise.all([env.tokens.refused(actor, used), env.tokens.refused(actor, used)]);
    expect(env.github.people.refreshes).toHaveLength(1);
    expect(first).toEqual(second);
    expect(first).not.toEqual(used);
  });

  it('marks the link needs_reconnect when GitHub refuses the refresh, and tells the person once', async () => {
    const env = setUp();
    const { id, actor, tokens } = await signIn(env);
    env.github.people.refuseNextRefresh = true;
    expect(await env.tokens.refused(actor, { kind: 'token', token: tokens.accessToken })).toBeNull();
    expect(env.links.rows.get(id)).toMatchObject({ status: 'needs_reconnect', statusReason: 'refresh_failed', accessTokenSealed: null, refreshTokenSealed: null });
    await env.tokens.ended(actor, 'revoked');
    expect(env.published).toEqual([{ userId: 'u1', status: 'needs_reconnect' }]);
    await expect(env.tokens.credential(actor)).rejects.toMatchObject({ status: 401, problem: { code: 'github_reconnect' } });
  });

  it('marks it expired when the refresh token is past its life', async () => {
    const env = setUp();
    const { id, actor, tokens } = await signIn(env);
    env.links.rows.get(id)!.refreshExpiresAt = new Date(Date.now() - 1000);
    expect(await env.tokens.refused(actor, { kind: 'token', token: tokens.accessToken })).toBeNull();
    expect(env.links.rows.get(id)).toMatchObject({ status: 'needs_reconnect', statusReason: 'expired' });
    expect(env.github.people.refreshes).toEqual([]);
  });

  it("refuses someone else's link, or one under another provider", async () => {
    const env = setUp();
    const { id, actor } = await signIn(env);
    await expect(env.tokens.credential({ ...actor, userId: 'u2' })).rejects.toMatchObject({ problem: { code: 'github_reconnect' } });
    env.links.rows.get(id)!.provider = 'direct';
    await expect(env.tokens.credential(actor)).rejects.toMatchObject({ problem: { code: 'github_reconnect' } });
  });
});
