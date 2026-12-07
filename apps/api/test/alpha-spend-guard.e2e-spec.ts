// The alpha's spend guard on hosted Otterflo (contracts/plans-and-billing.md, "The alpha's spend
// guard"), with the fake cloud: a run on Otterflo Cloud's models refused at each of its caps (the
// workspace's month, the person's own month across their workspaces, the workspace's share of the
// day, the deployment's day) in the words that say when it resets, the paid plans' words only once
// billing is on; and Otterflo's sandbox time refused at the door for a person whose own time is
// used up, while the workspace's other people still start. The test plays the runner; no model is
// called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const OWN_KEY = 'or add your own model key in Settings › Models.';
/** "Jan 1": the next month's first day in UTC, as the words say it. */
const nextMonth = () => {
  const now = new Date();
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
};

describe("the alpha's spend guard on hosted Otterflo (e2e)", () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let models: import('../src/model-providers/services/cloud-models.service.js').CloudModelsService;
  let time: import('../src/sandbox-time/services/sandbox-time.service.js').SandboxTimeService;
  let reporter: import('../src/sandbox-time/services/sandbox-time-reporter.service.js').SandboxTimeReporter;
  let alex: Person;
  let sam: Person;
  let ws: string;

  const contextOf = async (runId: string) => {
    const res = await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  /** A chat run on the workspace's default, Otterflo Cloud's models: its start's answer. */
  const chatRun = async (person: Person) => {
    const chat = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    return person.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'What did we sell last week?', agent: { id: 'otterflo' } });
  };
  /** A run started, then its context read as the runner does: the mint's refusal comes back there. */
  const refusedAtContext = async (person: Person) => {
    const started = await chatRun(person);
    expect(started.status).toBe(201);
    const context = await contextOf(started.body.runId);
    await emit(started.body.runId, 'run.failed', { error: 'refused', summary: 'refused' });
    return context;
  };
  const verified = async (person: Person) => {
    await t.db.query(`UPDATE users SET email_verified = true WHERE id = $1`, [person.userId]);
    return person;
  };

  beforeAll(async () => {
    process.env.SANDBOX_TIME = 'on';
    // No hold on runs at once (hosted's 2 a person and a workspace): each test's runs are its own.
    t = await startTestApp({
      env: {
        OTTERFLO_CLOUD: 'fake',
        OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token',
        SERVER_ADMIN_EMAILS: 'operator@otterflo.example',
        PERSON_SANDBOX_LIMIT: '0',
        WORKSPACE_SANDBOX_LIMIT: '0',
      },
    });
    cloud = await cloudOf(t);
    const { CloudModelsService } = await import('../src/model-providers/services/cloud-models.service.js');
    const { SandboxTimeService } = await import('../src/sandbox-time/services/sandbox-time.service.js');
    const { SandboxTimeReporter } = await import('../src/sandbox-time/services/sandbox-time-reporter.service.js');
    models = t.app.get(CloudModelsService);
    time = t.app.get(SandboxTimeService);
    reporter = t.app.get(SandboxTimeReporter);
    models.fake!.reset();
    models.forget();
    alex = await verified(await t.signUp('Alex Morgan'));
    sam = await verified(await t.signUp('Sam Taylor'));
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    // Hosted is linked from the start, with Otterflo Cloud's models on.
    await eventually(async () => ((await alex.agent.get('/v1/server/cloud').expect(200)).body.status === 'linked' ? true : undefined));
  });
  afterAll(async () => {
    models?.fake?.reset();
    delete process.env.SANDBOX_TIME;
    await cloud?.events.stop();
    await t?.close();
  });

  describe("Otterflo Cloud's models", () => {
    it('runs while no cap is reached, its token naming its starter', async () => {
      const started = await chatRun(alex);
      expect(started.status).toBe(201);
      const context = await contextOf(started.body.runId);
      expect(context.status).toBe(200);
      expect(context.body.model).toMatchObject({ providerId: 'cloud' });
      await emit(started.body.runId, 'run.finished', { status: 'finished', summary: 'Answered.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    });

    it("refuses at the workspace's month, saying when it resets", async () => {
      models.fake!.reset();
      models.fake!.refuse({ scope: 'payer', workspaceId: ws });
      const refused = await refusedAtContext(alex);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({
        code: 'plan_limit',
        message: `This workspace has used this month's included AI. It resets on ${nextMonth()}, ${OWN_KEY}`,
        service: 'models',
        scope: 'payer',
        mode: 'alpha',
      });
    });

    it("refuses at the person's own month across their workspaces, and only them", async () => {
      models.fake!.reset();
      models.fake!.refuse({ scope: 'person', userId: alex.userId });
      const refused = await refusedAtContext(alex);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({
        code: 'plan_limit',
        message: `You've used this month's included AI across your workspaces. It resets on ${nextMonth()}, ${OWN_KEY}`,
        scope: 'person',
        mode: 'alpha',
      });
      // Someone else in the same workspace still runs.
      const other = await chatRun(sam);
      expect((await contextOf(other.body.runId)).status).toBe(200);
      await emit(other.body.runId, 'run.failed', { error: 'done', summary: 'done' });
    });

    it("refuses at the workspace's share of the day, back at midnight UTC", async () => {
      models.fake!.reset();
      models.fake!.refuse({ scope: 'share', workspaceId: ws });
      const refused = await refusedAtContext(sam);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({
        code: 'plan_limit',
        message: `This workspace has used its share of today's included AI. It resets at midnight UTC, ${OWN_KEY}`,
        scope: 'share',
        mode: 'alpha',
      });
    });

    it("refuses at the deployment's day, for everyone", async () => {
      models.fake!.reset();
      models.fake!.refuse({ scope: 'deployment' });
      const refused = await refusedAtContext(alex);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({
        code: 'plan_limit',
        message: `Otterflo's included AI has reached today's limit for everyone. It resets at midnight UTC, ${OWN_KEY}`,
        scope: 'deployment',
      });
    });

    it('offers credit, or Pro on Free, only once billing is on', async () => {
      models.fake!.reset();
      models.fake!.refuse({ scope: 'payer', workspaceId: ws, mode: 'billing' });
      const paid = await refusedAtContext(alex);
      expect(paid.body.error.message).toBe("This workspace's included AI for this period is used up. Add AI credit, or use a model provider of the workspace's own.");
      await t.db.query(
        `INSERT INTO workspace_plans (workspace_id, plan_id, plan_name, features, status, updated_at) VALUES ($1, 'free', 'Free', '[]', 'free', now())
         ON CONFLICT (workspace_id) DO UPDATE SET plan_id = 'free'`,
        [ws],
      );
      try {
        const free = await refusedAtContext(alex);
        expect(free.body.error.message).toBe("This workspace's included AI for this period is used up. Upgrade to Pro for more, or use a model provider of the workspace's own.");
        // Before billing, Free or not, nobody is sold anything.
        models.fake!.reset();
        models.fake!.refuse({ scope: 'payer', workspaceId: ws, mode: 'alpha' });
        expect((await refusedAtContext(alex)).body.error.message).toMatch(/^This workspace has used this month's included AI\./);
      } finally {
        await t.db.query(`DELETE FROM workspace_plans WHERE workspace_id = $1`, [ws]);
        models.fake!.reset();
      }
    });
  });

  describe("Otterflo's sandbox time", () => {
    const limit = async (data: Json) => {
      reporter.fake!.limit('hosted', ws, { state: 'reached', resetsAt: new Date(Date.UTC(2031, 0, 1)).toISOString(), ...data });
      await cloud.events.pollOnce();
    };

    it("puts the run's starter on each of its minutes, for their own time across workspaces", async () => {
      const run = (await chatRun(alex)).body.runId as string;
      const ref = `isbx_sg1:${Math.floor(Date.now() / 60_000)}`;
      const res = await fetch(`${t.url}/internal/sandbox-time/records`, {
        method: 'POST',
        headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ records: [{ ref, workspaceId: ws, kind: 'run', size: { vcpus: 2, memoryMb: 2048 }, provider: 'e2b', runId: run, seconds: 60, at: new Date().toISOString() }] }),
      });
      expect(res.status).toBe(202);
      const stored = await t.db.query(`SELECT dimensions FROM sandbox_usage_records WHERE ref = $1 AND meter = 'sandbox_seconds'`, [ref]);
      expect(stored.rows[0].dimensions).toMatchObject({ runId: run, userId: alex.userId });
      await reporter.flush();
      expect(reporter.fake!.records.find((record) => record.ref === ref && record.meter === 'sandbox_seconds')?.dimensions).toMatchObject({ runId: run, userId: alex.userId });
      await emit(run, 'run.failed', { error: 'done', summary: 'done' });
    });

    it("refuses a person whose own time is used up at the door, in their words, and lets the others start", async () => {
      await limit({ scope: 'person', userId: alex.userId, includedSeconds: 72_000, mode: 'alpha' });
      expect((await t.db.query(`SELECT state, mode FROM sandbox_time_limits WHERE scope = $1`, [`person:${alex.userId}`])).rows[0]).toEqual({ state: 'reached', mode: 'alpha' });
      // Not the workspace's: its row is untouched, and the server's banners too.
      expect((await t.db.query(`SELECT 1 FROM sandbox_time_limits WHERE scope = $1`, [ws])).rows).toEqual([]);
      const refused = await chatRun(alex);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({
        code: 'sandbox_time_spent',
        message: "You've used this month's Otterflo cloud time across your workspaces. It resets on Jan 1, or run on your own runner.",
      });
      const places = (await alex.agent.get(`/v1/workspaces/${ws}/places`).expect(200)).body as Json[];
      expect(places.find((place) => place.kind === 'cloud')).toMatchObject({ state: 'unavailable', reason: refused.body.error.message });
      const other = await chatRun(sam);
      expect(other.status).toBe(201);
      await emit(other.body.runId, 'run.failed', { error: 'done', summary: 'done' });
      expect(await time.state(ws, sam.userId)).toBe('included');
    });

    it("refuses everyone once the workspace's time is used up, in the workspace's words", async () => {
      await limit({ includedSeconds: 72_000, mode: 'alpha' });
      const refused = await chatRun(sam);
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toBe("This workspace has used this month's Otterflo cloud time. It resets on Jan 1, or run on your own runner.");
      // Both spent: the person's own is named first.
      expect((await chatRun(alex)).body.error.message).toMatch(/^You've used this month's Otterflo cloud time across your workspaces\./);
      // With billing on, the paid plans' words.
      await limit({ includedSeconds: 72_000, mode: 'billing' });
      expect((await chatRun(sam)).body.error.message).toBe("This workspace's Otterflo cloud time for this period is used up. Add credit, or run on your own runner.");
    });
  });
});
