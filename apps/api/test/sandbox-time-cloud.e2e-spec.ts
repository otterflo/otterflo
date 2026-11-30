// Otterflo's sandbox time on its way to Otterflo Cloud's billing (contracts/run-locations.md,
// "Usage records"; contracts/cloud-services.md, "Billing hooks"), on hosted Otterflo with the fake
// cloud: the reporter sends what the runners counted on the service token, each minute and meter
// once; a record the cloud refuses is left out; an unreachable cloud keeps them for later; and
// billing's `usage.limit` for a hosted workspace's plan reaches the check at the door.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;

describe('sandbox time, reported to Otterflo Cloud (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let reporter: import('../src/sandbox-time/services/sandbox-time-reporter.service.js').SandboxTimeReporter;
  let time: import('../src/sandbox-time/services/sandbox-time.service.js').SandboxTimeService;

  const send = async (body: unknown) => {
    const res = await fetch(`${t.url}/internal/sandbox-time/records`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const minuteRef = (sandbox: string, offset = 0) => `${sandbox}:${Math.floor(Date.now() / 60_000) - offset}`;
  const minute = (ref: string, extra: Json = {}) => ({
    ref,
    workspaceId: ws,
    kind: 'run',
    size: { vcpus: 2, memoryMb: 2048 },
    provider: 'e2b',
    region: 'us-east-1',
    seconds: 60,
    at: new Date().toISOString(),
    ...extra,
  });
  const unsent = async () => Number((await t.db.query(`SELECT count(*) AS n FROM sandbox_usage_records WHERE workspace_id = $1 AND sent_at IS NULL`, [ws])).rows[0].n);

  beforeAll(async () => {
    process.env.SANDBOX_TIME = 'on';
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token', SERVER_ADMIN_EMAILS: 'operator@otterflo.example' } });
    cloud = await cloudOf(t);
    const alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    const { SandboxTimeReporter } = await import('../src/sandbox-time/services/sandbox-time-reporter.service.js');
    const { SandboxTimeService } = await import('../src/sandbox-time/services/sandbox-time.service.js');
    reporter = t.app.get(SandboxTimeReporter);
    time = t.app.get(SandboxTimeService);
    await t.db.query(`UPDATE sandbox_usage_records SET sent_at = now() WHERE sent_at IS NULL`);
  });

  afterAll(async () => {
    delete process.env.SANDBOX_TIME;
    await t?.close();
  });

  it("sends each minute's three meters once, on hosted's service token, and marks them sent", async () => {
    expect((await send({ records: [minute(minuteRef('isbx_r1', 2)), minute(minuteRef('isbx_r1', 1), { seconds: 30, size: { vcpus: 4, memoryMb: 4096 } })] })).status).toBe(202);
    expect(await unsent()).toBe(6);
    expect(await reporter.flush()).toEqual({ sent: 6, duplicates: 0, refused: 0 });
    expect(await unsent()).toBe(0);
    const stored = reporter.fake!.records.filter((record) => record.workspaceId === ws);
    const byRef = (sandbox: string) =>
      stored
        .filter((record) => record.ref.startsWith(`${sandbox}:`))
        .map((record) => [record.instanceId, record.meter, record.quantity, record.ref])
        .sort((a, b) => String(a[3]).localeCompare(String(b[3])) || String(a[1]).localeCompare(String(b[1])));
    expect(byRef('isbx_r1')).toEqual([
      ['hosted', 'memory_gib_seconds', 120, minuteRef('isbx_r1', 2)],
      ['hosted', 'sandbox_seconds', 60, minuteRef('isbx_r1', 2)],
      ['hosted', 'vcpu_seconds', 120, minuteRef('isbx_r1', 2)],
      ['hosted', 'memory_gib_seconds', 120, minuteRef('isbx_r1', 1)],
      ['hosted', 'sandbox_seconds', 60, minuteRef('isbx_r1', 1)],
      ['hosted', 'vcpu_seconds', 120, minuteRef('isbx_r1', 1)],
    ]);
    expect(stored.find((record) => record.ref === minuteRef('isbx_r1', 2))!.dimensions).toEqual({ kind: 'run', vcpus: 2, memoryMb: 2048, provider: 'e2b', region: 'us-east-1' });
    expect(cloud.fake.requests.filter((request) => request.path === '/v1/instance/usage/sandboxes').at(-1)).toMatchObject({ method: 'POST' });
    // Nothing waits: nothing goes.
    expect(await reporter.flush()).toEqual({ sent: 0, duplicates: 0, refused: 0 });
  });

  it('sends a batch again after a lost answer, and the cloud counts it once', async () => {
    const before = reporter.fake!.records.length;
    await t.db.query(`UPDATE sandbox_usage_records SET sent_at = NULL WHERE workspace_id = $1`, [ws]);
    expect(await reporter.flush()).toEqual({ sent: 6, duplicates: 6, refused: 0 });
    expect(reporter.fake!.records).toHaveLength(before);
    expect(await unsent()).toBe(0);
  });

  it('leaves out a record the cloud refuses, and sends the rest', async () => {
    await send({ records: [minute(minuteRef('isbx_r2', 1))] });
    // A minute far ahead of the cloud's clock (a runner's clock gone wrong).
    await t.db.query(
      `INSERT INTO sandbox_usage_records (workspace_id, meter, quantity, unit, dimensions, at, ref) VALUES ($1, 'sandbox_seconds', 60, 'seconds', '{}', now() + interval '1 hour', 'isbx_r3:1')`,
      [ws],
    );
    expect(await reporter.flush()).toEqual({ sent: 3, duplicates: 0, refused: 1 });
    expect(await unsent()).toBe(0);
    expect(reporter.fake!.records.some((record) => record.ref === 'isbx_r3:1')).toBe(false);
  });

  it('keeps everything while the cloud is out of reach, and sends it once it answers', async () => {
    await send({ records: [minute(minuteRef('isbx_r4', 1))] });
    cloud.fake.down = true;
    expect(await reporter.flush()).toEqual({ sent: 0, duplicates: 0, refused: 0 });
    expect(await unsent()).toBe(3);
    cloud.fake.down = false;
    expect(await reporter.flush()).toEqual({ sent: 3, duplicates: 0, refused: 0 });
  });

  it("follows billing's usage.limit for the hosted workspace's plan", async () => {
    await cloud.events.pollOnce();
    expect(await time.state(ws)).toBe('included');
    reporter.fake!.limit('hosted', ws, { state: 'reached', resetsAt: new Date(Date.now() + 86_400_000).toISOString(), includedSeconds: 3_600 });
    await cloud.events.pollOnce();
    expect((await t.db.query(`SELECT state, overage, cap_reached, included_seconds FROM sandbox_time_limits WHERE scope = $1`, [ws])).rows[0]).toMatchObject({ state: 'reached', overage: false, cap_reached: false });
    await expect(time.check(ws)).rejects.toMatchObject({ code: 'sandbox_time_spent' });
  });
});
