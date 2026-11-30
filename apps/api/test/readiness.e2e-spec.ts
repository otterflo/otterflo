// `/ready` (docs/development.md, "Health and readiness"): the instance serves only with Postgres up and
// every migration of this build applied, Better Auth's schema whole, Redis and the storage service up.
// `/health` answers whatever they do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

/** Answers are reused for a second: wait it out. */
const nextAnswer = () => new Promise((resolve) => setTimeout(resolve, 1_100));

describe('readiness (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('is ready when everything it needs answers', async () => {
    const res = await t.browser().get('/ready').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      status: 'ready',
      checks: { database: 'ok', migrations: 'ok', auth: 'ok', redis: 'ok', storage: 'ok' },
      pendingMigrations: 0,
    });
  });

  it("isn't while a migration of this build hasn't run", async () => {
    const { rows } = await t.db.query(`SELECT "id", "timestamp", "name" FROM "migrations" ORDER BY "timestamp" DESC LIMIT 1`);
    const last = rows[0] as { id: number; timestamp: string; name: string };
    await nextAnswer();
    await t.db.query(`DELETE FROM "migrations" WHERE "id" = $1`, [last.id]);
    try {
      const res = await t.browser().get('/ready').expect(503);
      expect(res.body).toMatchObject({ status: 'not_ready', checks: { database: 'ok', migrations: 'failing', auth: 'ok' }, pendingMigrations: 1 });
      // Nothing about which, or why, to the public.
      expect(JSON.stringify(res.body)).not.toContain(last.name);
    } finally {
      await t.db.query(`INSERT INTO "migrations" ("id", "timestamp", "name") VALUES ($1, $2, $3)`, [last.id, last.timestamp, last.name]);
    }
    await nextAnswer();
    await t.browser().get('/ready').expect(200);
  });

  it("isn't while the storage service is down, and is still alive", async () => {
    await t.storage.stop();
    await nextAnswer();
    const res = await t.browser().get('/ready').expect(503);
    expect(res.body).toMatchObject({ status: 'not_ready', checks: { database: 'ok', migrations: 'ok', redis: 'ok', storage: 'failing' } });
    await t.browser().get('/health').expect(200, { status: 'ok' });
  });
});
