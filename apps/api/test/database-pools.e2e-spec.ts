// The API's Postgres pools under pressure: more sign-ups at once than Better Auth's pool has
// connections, a pool with every connection taken, and the server ending the API's connections
// mid-run (database/lib/pg-pool.ts; contracts/product-api.md, "Errors").
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_POOL_SIZE } from '../src/auth/lib/auth-pool.js';
import { AUTH_PG_POOL } from '../src/auth/lib/auth.tokens.js';
import { E2E_DATABASE_URL } from './setup/test-env.js';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

describe('Database pools (e2e)', () => {
  let t: TestApp;
  let authPool: pg.Pool;

  beforeAll(async () => {
    t = await startTestApp();
    authPool = t.app.get<pg.Pool>(AUTH_PG_POOL, { strict: false });
  });
  afterAll(async () => {
    await t?.close();
  });

  /** Ends every connection the API holds (both pools and the run-events client), as a database restart would. */
  async function terminateApiConnections(): Promise<number> {
    const admin = new pg.Client({ connectionString: E2E_DATABASE_URL });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ ended: boolean }>(
        `SELECT pg_terminate_backend(pid) AS ended FROM pg_stat_activity
         WHERE datname = current_database() AND application_name LIKE 'otterflo-api%' AND pid <> pg_backend_pid()`,
      );
      return rows.filter((row) => row.ended).length;
    } finally {
      await admin.end();
    }
  }

  it(`finishes ${AUTH_POOL_SIZE * 2 + 5} sign-ups at once, more than the pool's ${AUTH_POOL_SIZE} connections`, async () => {
    const count = AUTH_POOL_SIZE * 2 + 5;
    const started = Date.now();
    const people = await Promise.all(Array.from({ length: count }, (_, i) => t.signUp(`Rowan Vale ${i}`)));
    expect(people).toHaveLength(count);
    expect(new Set(people.map((person) => person.userId)).size).toBe(count);
    expect(Date.now() - started).toBeLessThan(20_000);
    // Nothing was left inside a transaction.
    const { rows } = await t.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`,
    );
    expect(rows[0]!.n).toBe(0);

    // The session hook still starts a new session in the person's latest workspace.
    const someone = people[0]!;
    const ws = await t.createWorkspace(someone.agent, 'Fernway');
    const browsers = await Promise.all(
      Array.from({ length: AUTH_POOL_SIZE + 3 }, async () => {
        const browser = t.browser();
        await browser.post('/api/auth/sign-in/email').send({ email: someone.email, password: PASSWORD }).expect(200);
        return browser;
      }),
    );
    for (const browser of browsers) expect((await browser.get('/v1/me').expect(200)).body.activeWorkspaceId).toBe(ws.id);
  });

  it('answers 503 unavailable within seconds when every connection is taken, then serves again', async () => {
    const someone = await t.signUp('Rowan Vale');
    const held = await Promise.all(Array.from({ length: AUTH_POOL_SIZE }, () => authPool.connect()));
    try {
      const started = Date.now();
      const busy = await request(t.url).post('/api/auth/sign-in/email').set('Origin', 'http://localhost:4301').send({ email: someone.email, password: PASSWORD });
      // Better Auth's routes answer in their own shape, as for every error of theirs.
      expect([busy.status, busy.body.code]).toEqual([503, 'UNAVAILABLE']);
      const me = await someone.agent.get('/v1/me');
      expect([me.status, me.body.error?.code]).toEqual([503, 'unavailable']);
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      for (const client of held) client.release();
    }
    await someone.agent.get('/v1/me').expect(200);
  });

  it('keeps serving when the server ends its connections mid-run', async () => {
    const someone = await t.signUp('Rowan Vale');
    const ws = await t.createWorkspace(someone.agent, 'Fernway');
    // A connection checked out inside a transaction (as a sign-up holds one), and requests in flight.
    const stuck = await authPool.connect();
    await stuck.query('BEGIN');
    const inFlight = Array.from({ length: 6 }, (_, i) => t.browser().post('/api/auth/sign-up/email').send({ name: `Ash Moor ${i}`, email: `ash.${Date.now()}.${i}@fernway.example`, password: PASSWORD }).then((res) => res.status));

    expect(await terminateApiConnections()).toBeGreaterThan(0);

    // The held connection fails like any query on a dead connection, and is dropped when released.
    await expect(stuck.query('SELECT 1')).rejects.toThrow();
    stuck.release(true);
    // What was in flight finishes, one way or the other: nothing hangs.
    for (const status of await Promise.all(inFlight)) expect([200, 500, 503]).toContain(status);

    // The API is still up, on new connections: health, Better Auth, the guard and TypeORM.
    await request(t.url).get('/health').expect(200);
    await t.signUp('Ash Moor');
    await someone.agent.get('/v1/me').expect(200);
    await someone.agent.get(`/v1/workspaces/${ws.id}/members`).expect(200);
    await t.createWorkspace(someone.agent, 'Larkspur');

    // And again, with nothing in flight: idle connections in both pools end too.
    expect(await terminateApiConnections()).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await someone.agent.get(`/v1/workspaces/${ws.id}/members`).expect(200);
    await t.signUp('Ash Moor');
  });
});
