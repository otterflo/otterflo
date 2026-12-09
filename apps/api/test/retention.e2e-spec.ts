// The daily retention sweep (contracts/product-api.md, "Data retention"): sign-in session records
// deleted 90 days after they end, and company lookups' email and client address after 30 days
// (the row deleted when no workspace was made from it). Once a day across instances.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SWEEP_LOCK_KEY } from '../src/retention/lib/retention.js';
import { RetentionService } from '../src/retention/services/retention.service.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const DAY = 24 * 60 * 60_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describe('retention (e2e)', () => {
  let t: TestApp;
  let retention: RetentionService;

  beforeAll(async () => {
    t = await startTestApp();
    retention = t.app.get(RetentionService);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('deletes session records by 90 days after they end (a day early, as the sweep runs daily), and keeps the rest', async () => {
    const alex = await t.signUp('Alex Morgan');
    const session = async (expiresAt: Date) =>
      (
        await t.db.query(
          `INSERT INTO sessions (token, expires_at, ip_address, user_agent, user_id) VALUES ($1, $2, '203.0.113.7', 'Firefox', $3) RETURNING id`,
          [randomUUID(), expiresAt, alex.userId],
        )
      ).rows[0].id as string;
    const old = await session(daysAgo(91));
    const almost = await session(daysAgo(89.5));
    const recent = await session(daysAgo(88));
    const active = await session(new Date(Date.now() + 7 * DAY));

    const result = await retention.sweep();
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    const left = (await t.db.query(`SELECT id FROM sessions WHERE id = ANY($1::uuid[])`, [[old, almost, recent, active]])).rows.map((row) => row.id);
    expect(left.sort()).toEqual([recent, active].sort());
    // The person's own session, made when they signed up, still works.
    await alex.agent.get('/v1/me').expect(200);
  });

  it("clears a lookup's email and client address after 30 days, and deletes it when no workspace was made from it", async () => {
    const alex = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(alex.agent, 'Acme');
    const lookup = async (createdAt: Date, extra: { workspaceId?: string } = {}) =>
      (
        await t.db.query(
          `INSERT INTO onboarding_lookups (email, user_id, client_ip, domain, website, status, workspace_id, created_at)
           VALUES ($1, $2, '203.0.113.7', 'acme.example', 'https://acme.example/', 'done', $3, $4) RETURNING id`,
          [alex.email, alex.userId, extra.workspaceId ?? null, createdAt],
        )
      ).rows[0].id as string;
    const unused = await lookup(daysAgo(31));
    const madeWorkspace = await lookup(daysAgo(31), { workspaceId });
    const inOnboarding = await lookup(daysAgo(31));
    await t.db.query(
      `INSERT INTO workspace_onboarding (workspace_id, lookup_id, step, steps, company, signed_up_at) VALUES ($1, $2, 'teams', '{}', '{}', now())`,
      [workspaceId, inOnboarding],
    );
    const young = await lookup(daysAgo(28));

    const result = await retention.sweep();
    expect(result).toMatchObject({ lookupsDeleted: expect.any(Number), lookupsCleared: expect.any(Number) });
    const rows = new Map(
      (await t.db.query(`SELECT id, email, client_ip, domain, workspace_id FROM onboarding_lookups WHERE id = ANY($1::uuid[])`, [[unused, madeWorkspace, inOnboarding, young]])).rows.map((row) => [row.id, row]),
    );
    expect(rows.has(unused)).toBe(false);
    expect(rows.get(madeWorkspace)).toMatchObject({ email: null, client_ip: null, domain: 'acme.example', workspace_id: workspaceId });
    expect(rows.get(inOnboarding)).toMatchObject({ email: null, client_ip: null });
    expect(rows.get(young)).toMatchObject({ email: alex.email, client_ip: '203.0.113.7' });
    expect((await t.db.query(`SELECT lookup_id FROM workspace_onboarding WHERE workspace_id = $1`, [workspaceId])).rows[0].lookup_id).toBe(inOnboarding);

    // A cleared lookup is no one's: its findings stay held, even from the person who started it.
    const polled = (await alex.agent.get(`/v1/onboarding/lookups/${madeWorkspace}`).expect(200)).body;
    expect(polled).toMatchObject({ id: madeWorkspace, held: true, findings: null });
    // Sweeping again changes nothing more.
    expect(await retention.sweep()).toEqual({ sessions: 0, lookupsDeleted: 0, lookupsCleared: 0, pluginActions: 0, pluginAsks: 0, memory: 0, skills: 0 });
  });

  it("deletes plugin actions 90 days after their call (contracts/plugins.md, \"Actions\")", async () => {
    const alex = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(alex.agent, 'Acme');
    const action = async (createdAt: Date) =>
      (
        await t.db.query(
          `INSERT INTO plugin_calls (workspace_id, account_handle, provider, user_id, agent, api, ability, writes, summary, outcome, created_at)
           VALUES ($1, 'hello@acme.example', 'imap', $2, '{"id":"otterflo","name":"Otterflo"}', 'imap.search', 'read', false, 'Read 14 new emails', 'ran', $3) RETURNING id`,
          [workspaceId, alex.userId, createdAt],
        )
      ).rows[0].id as string;
    const old = await action(daysAgo(91));
    const young = await action(daysAgo(88));
    const result = await retention.sweep();
    expect(result.pluginActions).toBeGreaterThanOrEqual(1);
    const left = (await t.db.query(`SELECT id FROM plugin_calls WHERE id = ANY($1::uuid[])`, [[old, young]])).rows.map((row) => row.id);
    expect(left).toEqual([young]);
  });

  it('sweeps once a day, on the instance that takes the lock', async () => {
    await t.redis.del(SWEEP_LOCK_KEY);
    expect(await retention.runIfDue()).toEqual({
      sessions: expect.any(Number),
      lookupsDeleted: expect.any(Number),
      lookupsCleared: expect.any(Number),
      pluginActions: expect.any(Number),
      pluginAsks: expect.any(Number),
      memory: expect.any(Number),
      skills: expect.any(Number),
    });
    expect(await retention.runIfDue()).toBeNull();
    const ttl = await t.redis.pttl(SWEEP_LOCK_KEY);
    expect(ttl).toBeGreaterThan(22 * 60 * 60_000);
    expect(ttl).toBeLessThanOrEqual(23 * 60 * 60_000);
  });
});
