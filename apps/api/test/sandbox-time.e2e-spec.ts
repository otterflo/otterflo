// Otterflo's sandbox time (contracts/run-locations.md, "Otterflo's sandboxes"): hosted runners'
// usage records, stored once per sandbox, minute and meter; billing's `usage.limit` for
// `sandboxes`; the check at the door; and the sums run usage and Usage show.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('sandbox time (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let runId: string;

  const send = async (body: unknown, token = AGENTS_TOKEN) => {
    const res = await fetch(`${t.url}/internal/sandbox-time/records`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const minute = (ref: string, extra: Json = {}) => ({
    ref,
    workspaceId: ws,
    kind: 'run',
    size: { vcpus: 2, memoryMb: 2048 },
    provider: 'e2b',
    region: 'us-east-1',
    sessionId: null,
    runId,
    seconds: 60,
    at: new Date().toISOString(),
    ...extra,
  });
  const service = async () => {
    const { SandboxTimeService } = await import('../src/sandbox-time/services/sandbox-time.service.js');
    return t.app.get(SandboxTimeService);
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Time' }).expect(201)).body.id as string;
    runId = (await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  });

  afterAll(async () => {
    delete process.env.SANDBOX_TIME;
    await t?.close();
  });

  it('takes no records while this server does not count sandbox time, and only with the service token', async () => {
    delete process.env.SANDBOX_TIME;
    expect((await send({ records: [minute('isbx_a:1')] })).status).toBe(403);
    process.env.SANDBOX_TIME = 'on';
    expect((await send({ records: [minute('isbx_a:1')] }, 'wrong-token-wrong-token')).status).toBe(401);
    expect((await send({ records: [minute('no minute')] })).status).toBe(400);
    expect((await send({ records: [minute('isbx_a:1', { kind: 'warm_pool' })] })).status).toBe(400);
    expect((await send({ records: [minute('isbx_a:1', { seconds: 61 })] })).status).toBe(400);
  });

  it('stores each minute once, in standard seconds, with raw vCPU and GiB seconds beside it', async () => {
    process.env.SANDBOX_TIME = 'on';
    const first = await send({ records: [minute('isbx_a:29765212'), minute('isbx_a:29765213', { seconds: 30, size: { vcpus: 4, memoryMb: 4096 } })] });
    expect(first).toEqual({ status: 202, body: { accepted: 6, duplicates: 0 } });
    // A retry is stored once.
    expect((await send({ records: [minute('isbx_a:29765212')] })).body).toEqual({ accepted: 0, duplicates: 3 });
    const rows = (await t.db.query(`SELECT meter, quantity FROM sandbox_usage_records WHERE ref = 'isbx_a:29765213' ORDER BY meter`)).rows;
    expect(rows.map((row) => [row.meter, Number(row.quantity)])).toEqual([
      ['memory_gib_seconds', 120],
      ['sandbox_seconds', 60],
      ['vcpu_seconds', 120],
    ]);
    // A paused gauge is metered, never counted.
    expect((await send({ paused: [{ ref: 'isbx_a:20261128', workspaceId: ws, gibHours: 1.5, at: new Date().toISOString() }] })).body).toEqual({ accepted: 1, duplicates: 0 });
    // A workspace that doesn't exist: refused whole.
    expect((await send({ records: [minute('isbx_b:1', { workspaceId: '00000000-0000-4000-8000-000000000000', runId: null })] })).status).toBe(400);

    const time = await service();
    expect((await time.runSeconds([runId])).get(runId)).toBe(120);
    const month = await time.month(ws, new Date().toISOString().slice(0, 7));
    expect(month).toMatchObject({ usedSeconds: 120, includedSeconds: null, overageSeconds: 0 });
    expect(month.byPerson.get(alex.userId)).toBe(120);
    expect(month.byAgent.get('otterflo')).toBe(120);
    expect(month.byTeam.get(null)).toBe(120);
  });

  it("follows billing's usage.limit: included, then spent with extra time off, overage with it on", async () => {
    process.env.SANDBOX_TIME = 'on';
    const time = await service();
    const limit = (data: Json) =>
      (time as unknown as { usageLimit: (event: Json) => Promise<void> }).usageLimit({ id: `e-${Math.random()}`, seq: 1, type: 'usage.limit', workspaceId: ws, at: new Date().toISOString(), data });
    const resetsAt = new Date(Date.UTC(2031, 0, 1)).toISOString();
    expect(await time.state(ws)).toBe('included');
    // Before billing (no plan said, or the alpha's): nothing to buy, so when it resets (contracts/plans-and-billing.md, "The alpha's spend guard").
    await limit({ service: 'sandboxes', meter: 'sandbox_seconds', state: 'reached', resetsAt, includedSeconds: 100 });
    expect(await time.state(ws)).toBe('spent');
    const alpha = "This workspace has used this month's Otterflo cloud time. It resets on Jan 1, or run on your own runner.";
    await expect(time.check(ws)).rejects.toMatchObject({ code: 'sandbox_time_spent', message: alpha });
    // The picker grays Otterflo cloud out, saying why.
    const places = (await alex.agent.get(`/v1/workspaces/${ws}/places`).expect(200)).body as Json[];
    expect(places.find((place) => place.kind === 'cloud')).toMatchObject({ state: 'unavailable', billing: { model: 'keys', compute: 'otterflo' }, reason: alpha });
    // With billing on, the paid plans' words.
    await limit({ service: 'sandboxes', meter: 'sandbox_seconds', state: 'reached', resetsAt, includedSeconds: 100, mode: 'billing' });
    await expect(time.check(ws)).rejects.toMatchObject({ code: 'sandbox_time_spent', message: "This workspace's Otterflo cloud time for this period is used up. Add credit, or run on your own runner." });
    await limit({ service: 'sandboxes', meter: 'sandbox_seconds', state: 'reached', resetsAt, overage: true });
    expect(await time.check(ws)).toBe('overage');
    const month = await time.month(ws, new Date().toISOString().slice(0, 7));
    expect(month).toMatchObject({ includedSeconds: 100, usedSeconds: 120, overageSeconds: 20 });
    // Other services' limits change nothing here.
    await limit({ service: 'models', meter: 'cost_micros', state: 'warning', resetsAt });
    expect(await time.state(ws)).toBe('overage');
    // Off on this server: nothing counts, nothing is refused.
    delete process.env.SANDBOX_TIME;
    expect(await time.check(ws)).toBe('off');
  });
});
