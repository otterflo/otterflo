// Run locations, the API's side (contracts/run-locations.md, stream 1): a person's run order, the
// workspace's bounds, the places for the picker, placing a start (`where: "auto"`, called as the
// runs module's hook will call it), the reroute sweep, `move` and the Inbox's `run_place` cards.
// The test plays the Otterflo app on a Mac over HTTP with its runner token.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/auth/lib/actor.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const AVAILABLE = 'otterflo:agents:available';
const CLAUDE = { version: '2.1.323', plan: 'max', email: 'sam@acme.example' };

describe('run locations (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let engineering: { id: string };

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (token: string) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: CLAUDE });
  const newMac = async (person: Person, name: string) => {
    const created = (await person.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name }).expect(201)).body as Json;
    expect((await heartbeat(created.token)).status).toBe(200);
    return created as Json & { id: string; token: string };
  };
  const sleepMac = (id: string) => t.db.query(`UPDATE runners SET serves = serves || '{"state":"sleeping"}'::jsonb WHERE id = $1`, [id]);
  const wakeMac = (id: string) => t.db.query(`UPDATE runners SET serves = serves - 'state', last_seen_at = now() WHERE id = $1`, [id]);
  const cloudCanRun = () => t.redis.hset(AVAILABLE, 'claude-code|e2e-worker', String(Date.now() + 600_000), 'sandbox:docker|e2e-worker', String(Date.now() + 600_000));
  const services = async () => {
    const { RunLocationsService } = await import('../src/run-locations/services/run-locations.service.js');
    const { RunReroutesService } = await import('../src/run-locations/moves/services/run-reroutes.service.js');
    return { locations: t.app.get(RunLocationsService), reroutes: t.app.get(RunReroutesService) };
  };
  const actorOf = (person: Person, name: string, extra: Partial<Actor> = {}): Actor => ({
    userId: person.userId,
    name,
    email: person.email,
    image: null,
    apiKey: null,
    activeWorkspaceId: ws,
    run: null,
    desktop: null,
    ...extra,
  });
  const apiKey = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
  const newTask = async (person: Person, title: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    await t.redis.del(AVAILABLE);
  });

  afterAll(async () => {
    await t?.redis.del(AVAILABLE);
    await t?.close();
  });

  it("keeps each person's order, with their own places and the team servers open to them", async () => {
    // The default: Otterflo cloud, waiting when a fallback would cost, moving after two minutes.
    const fresh = (await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body as Json;
    expect(fresh).toMatchObject({ whenItCosts: 'wait', whenAway: 'move', moveAfterSeconds: 120, order: [{ where: 'cloud', kind: 'cloud', name: 'Otterflo cloud', billing: { model: 'keys', compute: 'own' } }] });
    // The order is the person's: never with an API key.
    const key = await apiKey(sam);
    expect((await call(key, 'GET', `/v1/workspaces/${ws}/run-order/mine`)).status).toBe(403);
    expect((await call(key, 'GET', `/v1/workspaces/${ws}/places`)).status).toBe(403);

    const mac = await newMac(sam, "Sam's MacBook Pro");
    const alexMac = await newMac(alex, "Alex's MacBook Pro");
    // A Mac turned on joins its person's order, before Otterflo cloud.
    const joined = (await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body as Json;
    expect(joined.order.map((place: Json) => place.where)).toEqual([`mac:${mac.id}`, 'cloud']);
    const places = (await sam.agent.get(`/v1/workspaces/${ws}/places?agent=claude-code`).expect(200)).body as Json[];
    expect(places.map((place) => [place.where, place.state])).toEqual([
      [`mac:${mac.id}`, 'ready'],
      ['cloud', 'unavailable'],
    ]);
    expect(places[0]).toMatchObject({ kind: 'mac', name: "Sam's MacBook Pro", billing: { model: 'plan', compute: 'own' }, agents: ['claude-code'] });
    expect(places[1].reason).toBe("Claude Code can't start in Otterflo cloud right now.");

    const put = (body: Json) => sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send(body);
    const set = (await put({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], whenItCosts: 'ask' }).expect(200)).body as Json;
    expect(set).toMatchObject({ whenItCosts: 'ask', whenAway: 'move', order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }] });
    // Someone else's Mac, a repeat, junk and a cloud machine (not built) are refused.
    expect((await put({ order: [{ where: `mac:${alexMac.id}` }] }).expect(400)).body.error.message).toBe(
      'You can add your own Macs and servers, your cloud machine, Otterflo cloud and the team servers Acme opened to members.',
    );
    expect((await put({ order: [{ where: 'cloud' }, { where: 'cloud' }] }).expect(400)).body.error.message).toBe('cloud is in the order twice.');
    await put({ order: [{ where: 'auto' }] }).expect(400);
    await put({ order: [{ where: 'machine' }] }).expect(400);
    await put({ order: [{ where: 'cloud' }], moveAfterSeconds: 30 }).expect(400);

    // A team server: only once it is open to members.
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Acme build box' }).expect(201)).body as Json;
    await put({ order: [{ where: `runner:${shop.id}` }] }).expect(400);
    await t.db.query(`UPDATE runners SET members = true WHERE id = $1`, [shop.id]);
    expect((await put({ order: [{ where: `mac:${mac.id}` }, { where: `runner:${shop.id}` }, { where: 'cloud' }] }).expect(200)).body.order[1]).toMatchObject({
      kind: 'runner',
      name: 'Acme build box',
      billing: { model: 'keys', compute: 'own' },
      state: 'unavailable',
    });
    // An owner may name a team server that isn't open to members; members' lists leave it out.
    await t.db.query(`UPDATE runners SET members = false WHERE id = $1`, [shop.id]);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body.order as Json[]).map((place) => place.kind)).toEqual(['mac', 'cloud']);
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/places`).expect(200)).body as Json[]).map((place) => place.kind)).toEqual(['mac', 'runner', 'cloud']);
    // A place the person took out stays out; one set up later joins once.
    await put({ order: [{ where: 'cloud' }] }).expect(200);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body.order as Json[]).map((place) => place.where)).toEqual(['cloud']);
    await put({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }] }).expect(200);
  });

  it('lets owners and admins bound where runs go', async () => {
    const get = (person: Person) => person.agent.get(`/v1/workspaces/${ws}/run-locations`).expect(200);
    expect((await get(sam)).body).toEqual({ allow: { mac: true, server: true, machine: true }, keysFallback: 'within_budget', otterfloStarts: { where: 'cloud', then: null }, defaultOrder: [{ where: 'cloud' }] });
    await sam.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ keysFallback: 'never' }).expect(403);
    const patched = (await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { mac: false }, keysFallback: 'never' }).expect(200)).body as Json;
    expect(patched).toMatchObject({ allow: { mac: false, server: true, machine: true }, keysFallback: 'never' });
    // Macs turned off: they drop out of every order, gray in the picker, and can't be added.
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body.order as Json[]).map((place) => place.kind)).toEqual(['cloud']);
    const places = (await sam.agent.get(`/v1/workspaces/${ws}/places`).expect(200)).body as Json[];
    expect(places[0]).toMatchObject({ kind: 'mac', state: 'off', reason: "Acme doesn't allow runs on people's own Macs." });
    const mac = places[0]!.where as string;
    expect((await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: mac }] }).expect(400)).body.error.message).toBe(
      "Acme doesn't allow runs on people's own Macs.",
    );
    // Otterflo's own starts go to a team server only, and the default order holds only shared places.
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ otterfloStarts: { where: mac.replace('mac:', 'runner:') } }).expect(400);
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ defaultOrder: [{ where: mac }] }).expect(400);
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { mac: true }, keysFallback: 'within_budget' }).expect(200);
  });

  it('places a start with auto: the first ready place, a free fallback, or a wait with what could take it', async () => {
    const { locations } = await services();
    const macId = (((await sam.agent.get(`/v1/workspaces/${ws}/places`).expect(200)).body as Json[])[0]!.where as string).slice(4);
    const start = (extra: Partial<Parameters<typeof locations.place>[0]> = {}) =>
      locations.place({ workspaceId: ws, startedBy: actorOf(sam, 'Sam Taylor'), agentId: 'claude-code', where: 'auto', routine: false, ...extra });

    // The Mac is awake: it takes the run, no fallback.
    expect(await start()).toMatchObject({ where: `mac:${macId}`, placement: { auto: true, personal: true, fallback: null, waiting: null, location: { kind: 'mac', name: "Sam's MacBook Pro" } } });

    // Asleep, and the cloud would cost (Sam's plan to Acme's keys): it waits, and Sam said ask, so a card.
    await sleepMac(macId);
    await cloudCanRun();
    const asked = await start();
    expect(asked).toMatchObject({
      where: `mac:${macId}`,
      placement: { waiting: { for: { where: `mac:${macId}`, name: "Sam's MacBook Pro" }, reason: 'asleep', offers: [{ where: 'cloud', costs: true, billing: { model: 'keys' } }] }, ask: true },
    });

    // Allowed: it falls onto the cloud, recorded as Sam's setting; an admin blocking keys keeps it waiting.
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `mac:${macId}` }, { where: 'cloud' }], whenItCosts: 'allow' }).expect(200);
    expect(await start()).toMatchObject({ where: null, placement: { location: { kind: 'cloud' }, fallback: { from: { name: "Sam's MacBook Pro" }, reason: 'asleep', billingChanged: true, allowedBy: 'setting' } } });
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ keysFallback: 'never' }).expect(200);
    expect(await start()).toMatchObject({ where: `mac:${macId}`, placement: { waiting: { offers: [] }, ask: false } });
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ keysFallback: 'within_budget' }).expect(200);

    // An API key's start, a routine's, never reaches a personal place: Otterflo's own starts go to the cloud.
    const keyed = await start({ startedBy: actorOf(sam, 'Sam Taylor', { apiKey: { id: 'k', name: 'Tests', workspaceId: ws } }) });
    expect(keyed).toMatchObject({ where: null, placement: { personal: false, location: { kind: 'cloud' }, fallback: null } });
    expect(await start({ routine: true })).toMatchObject({ where: null, placement: { personal: false } });

    // An agent no place in the order runs: 400, saying why.
    await t.redis.del(AVAILABLE);
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: 'cloud' }] }).expect(200);
    await expect(start()).rejects.toMatchObject({ message: "None of the places in your run order can run Claude Code now. Claude Code can't start in Otterflo cloud right now." });
    // A named place is that place only, and cloud is the deployment's own runners.
    expect(await start({ where: `mac:${macId}` })).toMatchObject({ where: `mac:${macId}`, placement: { auto: false, location: { kind: 'mac' } } });
    expect(await start({ where: 'cloud' })).toMatchObject({ where: null, placement: { auto: false, location: { kind: 'cloud' } } });
    await wakeMac(macId);
  });

  it('reroutes an auto run its asleep Mac did not take, keeping its id, and moves a run for its person', async () => {
    const { locations, reroutes } = await services();
    // The test sweeps by itself: the app's own sweep waits.
    await t.redis.set('otterflo:run-locations:sweep', '1', 'PX', 120_000);
    const mac = await newMac(sam, "Sam's Mac mini");
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], whenItCosts: 'allow' }).expect(200);
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-local-only' }).expect(201);
    await cloudCanRun();

    // A run placed on the Mac by auto (as the start hook will record it), which the Mac never claims.
    const task = await newTask(sam, 'Reroute me');
    const queued = (await sam.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body as Json;
    const placed = await locations.place({ workspaceId: ws, startedBy: actorOf(sam, 'Sam Taylor'), agentId: 'claude-code', where: 'auto', routine: false });
    await locations.record({ id: queued.id, workspaceId: ws, startedBy: sam.userId }, placed.placement);
    await sleepMac(mac.id);
    // Not yet: the Mac has CLAIM_WITHIN_SECONDS to claim it.
    expect((await reroutes.sweep()).rerouted).not.toContain(queued.id);
    await t.db.query(`UPDATE run_placements SET placed_at = now() - interval '1 minute' WHERE run_id = $1`, [queued.id]);
    expect((await reroutes.sweep()).rerouted).toContain(queued.id);

    const rerouted = (await t.db.query(`SELECT status, runner_id, sandbox, model FROM runs WHERE id = $1`, [queued.id])).rows[0];
    expect(rerouted).toMatchObject({ status: 'queued', runner_id: null, sandbox: { kind: 'docker' }, model: { provider: 'anthropic' } });
    expect((await t.db.query(`SELECT money FROM run_spend WHERE run_id = $1`, [queued.id])).rows[0].money).toBe(true);
    const fields = (await locations.fieldsFor([{ id: queued.id, sandbox: rerouted.sandbox, runnerId: null }])).get(queued.id)!;
    expect(fields).toMatchObject({ location: { kind: 'cloud' }, fallback: { from: { where: `mac:${mac.id}` }, reason: 'asleep', allowedBy: 'setting' }, waiting: null });
    // The Mac can't claim it any more: it left the Mac first (409 once RunnersService.claim knows reroutes, 404 before).
    expect([404, 409]).toContain((await call(mac.token, 'POST', `/v1/runner/runs/${queued.id}/claim`)).status);
    await sam.agent.post(`/v1/runs/${queued.id}/stop`).expect(202);

    // Moving: a run waiting on the Mac carries on in the cloud, with a note of what it did.
    await wakeMac(mac.id);
    const task2 = await newTask(sam, 'Move me');
    const waiting = (await sam.agent.post(`/v1/tasks/${task2}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body as Json;
    const key = await apiKey(sam);
    expect((await call(key, 'POST', `/v1/runs/${waiting.id}/move`, { where: 'cloud' })).status).toBe(403);
    expect((await alex.agent.post(`/v1/runs/${waiting.id}/move`).send({ where: 'cloud' }).expect(403)).body.error.message).toBe('Only the person this run works for can move it.');
    expect((await sam.agent.post(`/v1/runs/${waiting.id}/move`).send({ where: `mac:${mac.id}` }).expect(400)).body.error.message).toBe("This run is on Sam's Mac mini already.");
    await sam.agent.post(`/v1/runs/${waiting.id}/move`).send({ where: 'machine' }).expect(400);
    const moved = (await sam.agent.post(`/v1/runs/${waiting.id}/move`).send({ where: 'cloud' }).expect(201)).body as Json;
    expect(moved).toMatchObject({ kind: 'task', taskId: task2, agent: { id: 'claude-code' }, sandbox: { kind: 'docker' }, model: { provider: 'anthropic' } });
    expect((await t.db.query(`SELECT status FROM runs WHERE id = $1`, [waiting.id])).rows[0].status).toBe('stopped');
    const instruction = (await t.db.query(`SELECT instruction FROM runs WHERE id = $1`, [moved.id])).rows[0].instruction as string;
    expect(instruction).toContain("Claude Code started this on Sam's Mac mini and was moved before it finished.");
    const movedFields = (await locations.fieldsFor([{ id: moved.id, sandbox: { kind: 'docker' }, runnerId: null }])).get(moved.id)!;
    expect(movedFields).toMatchObject({ movedFrom: { runId: waiting.id }, fallback: { reason: 'moved', billingChanged: true, allowedBy: 'person' }, location: { kind: 'cloud' } });
    expect((await sam.agent.post(`/v1/runs/${moved.id}/move`).send({ where: `mac:${mac.id}` }).expect(409)).body.error.message).toBe("This run isn't waiting for a place.");
    await sam.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
    await t.redis.del(AVAILABLE, 'otterflo:run-locations:sweep');
  });

  it("shows a run's ask card in its person's Inbox until they keep waiting", async () => {
    const { locations } = await services();
    const mac = await newMac(sam, "Sam's iMac");
    const task = await newTask(sam, 'Ask me');
    const run = (await sam.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body as Json;
    await locations.record(
      { id: run.id, workspaceId: ws, startedBy: sam.userId },
      {
        auto: true,
        location: { where: `mac:${mac.id}`, kind: 'mac', name: "Sam's iMac", billing: { model: 'plan', compute: 'own' } },
        fallback: null,
        waiting: { for: { where: `mac:${mac.id}`, name: "Sam's iMac" }, since: new Date().toISOString(), reason: 'asleep', offers: [{ where: 'cloud', name: 'Otterflo cloud', billing: { model: 'keys', compute: 'own' }, costs: true }] },
        ask: true,
      },
    );
    const cards = (await sam.agent.get(`/v1/workspaces/${ws}/inbox/run-places`).expect(200)).body as Json[];
    expect(cards).toEqual([
      expect.objectContaining({ runId: run.id, kind: 'run_place', runKind: 'task', taskId: task, working: false, message: "Sam's iMac is asleep. Run this in Otterflo cloud on Acme's keys?" }),
    ]);
    // Nobody else sees it.
    expect((await alex.agent.get(`/v1/workspaces/${ws}/inbox/run-places`).expect(200)).body).toEqual([]);
    await alex.agent.post(`/v1/runs/${run.id}/keep-waiting`).expect(403);
    await sam.agent.post(`/v1/runs/${run.id}/keep-waiting`).expect(204);
    expect((await sam.agent.get(`/v1/workspaces/${ws}/inbox/run-places`).expect(200)).body).toEqual([]);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/inbox/run-places?status=all`).expect(200)).body as Json[])[0].keptWaitingAt).toEqual(expect.any(String));
    await sam.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });
});
