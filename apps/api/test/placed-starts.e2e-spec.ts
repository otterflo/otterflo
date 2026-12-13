// Run locations wired into starts (contracts/run-locations.md): `where: "auto"` through the real
// start routes, a person's own server (`server:<id>`), team servers open to members, the new
// heartbeat fields, the runner release, routines with `auto`, and Otterflo's sandbox time at the
// door and in Usage. The test plays a Mac and a server over HTTP with their runner tokens.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const AVAILABLE = 'otterflo:agents:available';
const SWEEP_LOCK = 'otterflo:run-locations:sweep';
const SHA = 'b'.repeat(64);

describe('placed starts (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let team: string;

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const macBeat = (token: string, extra: Json = {}) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: { plan: 'max' }, ...extra });
  const newTask = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team, title }).expect(201)).body.id as string;
  const startTask = (person: Person, task: string, body: Json) => person.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', ...body });
  const apiKey = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
  /** A personal server, signed in with a code as the CLI does, and its first heartbeat. */
  const newServer = async (person: Person, name: string, beat: Json = {}) => {
    const codes = (await call('none', 'POST', '/v1/runner/device-codes', { name, os: 'linux', arch: 'x86_64', version: '0.4.0' })).body;
    await person.agent.post(`/v1/runner/device-codes/${codes.userCode}/approve`).send({ workspaceId: ws, kind: 'server', name }).expect(204);
    const got = await call('none', 'POST', '/v1/runner/device-codes/token', { deviceCode: codes.deviceCode });
    expect(got.status).toBe(200);
    const token = got.body.token as string;
    const sent = await call(token, 'POST', '/v1/runner/heartbeat', {
      version: '0.4.0',
      agents: ['claude-code', 'opencode'],
      models: ['anthropic'],
      sandbox: true,
      sources: [],
      runs: [],
      accounts: { 'claude-code': { version: '2.1.323', plan: 'Max', email: 'sam@acme.example', method: 'claude.ai' } },
      health: { docker: 'ok', runtime: 'runsc', view: 'fuse', sessions: true, diskFreeMb: 20480, memoryFreeMb: 1500, images: { 'claude-code': 'ready' } },
      ...beat,
    });
    expect(sent.status).toBe(200);
    return { id: got.body.runner.id as string, token, heartbeat: sent.body };
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    team = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body.id;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${team}/members`).send({ userId: sam.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-local-only' }).expect(201);
    await t.redis.hset(AVAILABLE, 'claude-code|e2e-worker', String(Date.now() + 600_000), 'sandbox:docker|e2e-worker', String(Date.now() + 600_000));
    await t.redis.set(SWEEP_LOCK, '1', 'PX', 600_000);
  });

  afterAll(async () => {
    delete process.env.SANDBOX_TIME;
    delete process.env.RUNNER_RELEASES_URL;
    await t?.redis.del(AVAILABLE, SWEEP_LOCK);
    await t?.close();
  });

  it('places auto starts through the real routes, shows where on the run, and moves and reroutes them', async () => {
    const mac = (await sam.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Sam's Mac" }).expect(201)).body as Json;
    expect(mac.kind).toBe('mac');
    await macBeat(mac.token);
    const run = (await startTask(sam, await newTask(sam, 'Auto'), { where: 'auto' }).expect(201)).body as Json;
    expect(run.sandbox).toMatchObject({ kind: 'mac', runnerId: mac.id });
    expect((await sam.agent.get(`/v1/runs/${run.id}`).expect(200)).body).toMatchObject({ location: { kind: 'mac', name: "Sam's Mac" }, fallback: null, waiting: null, movedFrom: null });
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me`).expect(200)).body as Json[])[0]).toMatchObject({ location: { kind: 'mac' } });

    // A move: the old run's run.stopped says where it went.
    const moved = (await sam.agent.post(`/v1/runs/${run.id}/move`).send({ where: 'cloud' }).expect(201)).body as Json;
    const stopped = await eventually(async () => (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [run.id])).rows[0]?.data as Json | undefined);
    expect(stopped).toMatchObject({ reason: 'moved', movedTo: { where: 'cloud', name: 'Otterflo cloud' } });
    expect((await sam.agent.get(`/v1/runs/${moved.id}`).expect(200)).body).toMatchObject({ location: { kind: 'cloud' }, movedFrom: { runId: run.id }, fallback: { reason: 'moved' } });
    await sam.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);

    // The Mac says it sleeps: an auto start waits for it (run.waiting), then the sweep reroutes it once Sam allows that.
    expect((await macBeat(mac.token, { state: 'sleeping', power: { source: 'battery', batteryPercent: 30, keepingAwake: false }, repoRuns: [] })).status).toBe(200);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[])[0]).toMatchObject({ state: 'sleeping', kind: 'mac' });
    const waits = (await startTask(sam, await newTask(sam, 'Auto 2'), { where: 'auto' }).expect(201)).body as Json;
    expect(waits.sandbox.kind).toBe('mac');
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_events WHERE run_id = $1 AND type = 'run.waiting'`, [waits.id])).rows.length ? true : undefined));
    expect((await sam.agent.get(`/v1/runs/${waits.id}`).expect(200)).body.waiting).toMatchObject({ reason: 'asleep', offers: [{ where: 'cloud' }] });
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], whenItCosts: 'allow' }).expect(200);
    await t.db.query(`UPDATE run_placements SET placed_at = now() - interval '1 minute' WHERE run_id = $1`, [waits.id]);
    const { RunReroutesService } = await import('../src/run-locations/moves/services/run-reroutes.service.js');
    expect((await t.app.get(RunReroutesService).sweep()).rerouted).toContain(waits.id);
    expect((await call(mac.token, 'POST', `/v1/runner/runs/${waits.id}/claim`)).status).toBe(409);
    expect((await sam.agent.get(`/v1/runs/${waits.id}`).expect(200)).body).toMatchObject({ sandbox: { kind: 'docker' }, location: { kind: 'cloud' }, fallback: { reason: 'asleep', allowedBy: 'setting' } });
    await sam.agent.post(`/v1/runs/${waits.id}/stop`).expect(202);
    await macBeat(mac.token, { state: 'awake' });

    // A chat message with auto, and one with cloud.
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Auto chat' }).expect(201)).body.id;
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: 'cloud' }] }).expect(200);
    const sent = (await sam.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hi', agent: { id: 'claude-code', where: 'auto' } }).expect(201)).body as Json;
    expect((await sam.agent.get(`/v1/runs/${sent.runId}`).expect(200)).body.location.kind).toBe('cloud');
    await sam.agent.post(`/v1/runs/${sent.runId}/stop`).expect(202);
  });

  it("keeps a run that plans first off a person's own places: auto skips them, a named one is refused, and moves and reroutes go elsewhere", async () => {
    // contracts/agent-runs.md, "Plan first": their agents apply the rules themselves and can't switch them at approval.
    const elsewhere = "Plan first runs on Otterflo's runners and remote runners only, for now: not on a person's own Mac, server or cloud machine.";
    const mac = (await sam.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Sam's Air" }).expect(201)).body as Json;
    await macBeat(mac.token);
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], whenItCosts: 'allow' }).expect(200);

    // auto: the Mac comes first in Sam's order, but a run that plans first goes on to the cloud.
    const plain = (await startTask(sam, await newTask(sam, 'Auto, no plan'), { where: 'auto' }).expect(201)).body as Json;
    expect(plain.sandbox.kind).toBe('mac');
    await sam.agent.post(`/v1/runs/${plain.id}/stop`).expect(202);
    const planned = (await startTask(sam, await newTask(sam, 'Auto, plan first'), { where: 'auto', planFirst: true }).expect(201)).body as Json;
    expect(planned).toMatchObject({ planFirst: true, planStatus: 'planning', sandbox: { kind: 'docker' } });
    expect((await sam.agent.get(`/v1/runs/${planned.id}`).expect(200)).body.location.kind).toBe('cloud');
    await sam.agent.post(`/v1/runs/${planned.id}/stop`).expect(202);
    // Named: refused before anything is looked up.
    const refused = (await startTask(sam, await newTask(sam, 'On the Air, plan first'), { where: `mac:${mac.id}`, planFirst: true }).expect(400)).body.error;
    expect(refused).toEqual({ code: 'invalid', message: elsewhere, reason: 'plan_first_not_here' });

    // A team runner, open to members.
    const box = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Plan box' }).expect(201)).body as Json;
    const beat = { version: '0.4.0', agents: ['claude-code'], models: ['anthropic'], sandbox: true, sources: [], runs: [], health: { docker: 'ok', runtime: 'runc' } };
    expect((await call(box.token, 'POST', '/v1/runner/heartbeat', beat)).status).toBe(200);
    await alex.agent.patch(`/v1/runners/${box.id}`).send({ members: true }).expect(200);

    // Moving a run that plans first: to a person's Mac is refused before the run stops; to the cloud it carries on, still planning.
    const alexMac = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Alex's Mini" }).expect(201)).body as Json;
    await macBeat(alexMac.token);
    const onBox = (await startTask(alex, await newTask(alex, 'On the box, plan first'), { where: `runner:${box.id}`, planFirst: true }).expect(201)).body as Json;
    expect(onBox).toMatchObject({ planStatus: 'planning', sandbox: { kind: 'runner', runnerId: box.id } });
    expect((await alex.agent.post(`/v1/runs/${onBox.id}/move`).send({ where: `mac:${alexMac.id}` }).expect(400)).body.error.message).toBe(elsewhere);
    expect((await alex.agent.get(`/v1/runs/${onBox.id}`).expect(200)).body.status).toBe('queued');
    const moved = (await alex.agent.post(`/v1/runs/${onBox.id}/move`).send({ where: 'cloud' }).expect(201)).body as Json;
    expect(moved).toMatchObject({ planFirst: true, planStatus: 'planning' });
    expect((await alex.agent.get(`/v1/runs/${moved.id}`).expect(200)).body.location.kind).toBe('cloud');
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);

    // Rerouting: Sam's run that plans first, placed on the box, which goes away before it claims the run. The
    // Mac is next in Sam's order, but the run goes on to the cloud.
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `runner:${box.id}` }, { where: `mac:${mac.id}` }, { where: 'cloud' }], whenItCosts: 'allow' }).expect(200);
    const waits = (await startTask(sam, await newTask(sam, 'Auto on the box, plan first'), { where: 'auto', planFirst: true }).expect(201)).body as Json;
    expect(waits.sandbox).toMatchObject({ kind: 'runner', runnerId: box.id });
    await t.db.query(`UPDATE runners SET last_seen_at = now() - interval '10 minutes' WHERE id = $1`, [box.id]);
    await t.db.query(`UPDATE run_placements SET placed_at = now() - interval '1 minute' WHERE run_id = $1`, [waits.id]);
    const { RunReroutesService } = await import('../src/run-locations/moves/services/run-reroutes.service.js');
    expect((await t.app.get(RunReroutesService).sweep()).rerouted).toContain(waits.id);
    expect((await sam.agent.get(`/v1/runs/${waits.id}`).expect(200)).body).toMatchObject({ planStatus: 'planning', sandbox: { kind: 'docker' }, location: { kind: 'cloud' } });
    await sam.agent.post(`/v1/runs/${waits.id}/stop`).expect(202);
    await sam.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: 'cloud' }] }).expect(200);
  });

  it("runs Ask on a person's own Mac too, and keeps it when the run moves", async () => {
    // contracts/agent-runs.md, "Ask": it only sets the run's rules, which a Mac's app applies from the start.
    const mac = (await sam.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Sam's Studio" }).expect(201)).body as Json;
    await macBeat(mac.token);
    const onMac = (await startTask(sam, await newTask(sam, 'On the Studio, asking'), { where: `mac:${mac.id}`, permissionMode: 'ask' }).expect(201)).body as Json;
    expect(onMac).toMatchObject({ permissionMode: 'ask', sandbox: { kind: 'mac' } });
    const moved = (await sam.agent.post(`/v1/runs/${onMac.id}/move`).send({ where: 'cloud' }).expect(201)).body as Json;
    expect(moved).toMatchObject({ permissionMode: 'ask' });
    expect(moved.id).not.toBe(onMac.id);
    await sam.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
  });

  it("sends a person's own runs to their own server, on their own plan, and nothing else", async () => {
    const server = await newServer(sam, 'sam-server');
    const mine = ((await sam.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).find((runner) => runner.id === server.id)!;
    expect(mine).toMatchObject({ kind: 'server', whenAway: null, state: null, health: { docker: 'ok', runtime: 'runsc', images: { 'claude-code': 'ready' } } });
    expect(mine.serves).toEqual({ agents: ['claude-code'], models: [], sandbox: true, sources: [] });
    expect(mine.accounts).toEqual({ 'claude-code': { version: '2.1.323', plan: 'Max', email: 'sam@acme.example', method: 'claude.ai' } });

    const run = (await startTask(sam, await newTask(sam, 'On my server'), { where: `server:${server.id}` }).expect(201)).body as Json;
    expect(run).toMatchObject({ sandbox: { kind: 'server', runnerId: server.id, name: 'sam-server' }, model: { provider: 'anthropic', id: 'default' } });
    expect((await t.db.query(`SELECT money FROM run_spend WHERE run_id = $1`, [run.id])).rows[0].money).toBe(false);
    expect((await call(server.token, 'GET', '/v1/runner/work?wait=0')).body.items).toEqual(expect.arrayContaining([{ type: 'run', runId: run.id }]));
    await sam.agent.post(`/v1/runs/${run.id}/stop`).expect(202);

    // Nobody else's runs, no keys, no agents, no other agents, and not signed out.
    const task = await newTask(sam, 'Not there');
    expect((await startTask(alex, task, { where: `server:${server.id}` }).expect(403)).body.error.message).toBe('You can send work only to your own server.');
    const key = await apiKey(sam);
    expect((await call(key, 'POST', `/v1/tasks/${task}/runs?workspaceId=${ws}`, { agent: 'claude-code', where: `server:${server.id}` })).body.error.message).toBe(
      'Only you can send work to your server, from Otterflo itself.',
    );
    expect((await startTask(sam, task, { agent: 'otterflo', where: `server:${server.id}` }).expect(400)).body.error.message).toContain('Only agents signed in on your server run there');
    await call(server.token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: ['claude-code'], sandbox: true, accounts: {} });
    expect((await startTask(sam, task, { where: `server:${server.id}` }).expect(400)).body.error.message).toBe(
      "Claude Code on sam-server isn't signed in. Run `sudo otterflo-runner sign-in claude` there.",
    );
    // A routine never runs there.
    const routine = await sam.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Nightly', folder: { teamId: team }, instruction: 'Tidy up.', triggers: [{ kind: 'schedule', cron: '0 3 * * *', timeZone: 'UTC' }], agent: { id: 'claude-code', where: `server:${server.id}` } });
    expect(routine.status, JSON.stringify(routine.body)).toBe(403);
    expect(routine.body.error.message).toBe("Routines never run on someone's own server. They run in Otterflo cloud or on one of the workspace's runners.");
    // The workspace turns personal servers off: starts there are 403.
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { server: false } }).expect(200);
    expect((await startTask(sam, task, { where: `server:${server.id}` }).expect(403)).body.error.message).toBe("Acme doesn't allow runs on personal servers.");
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { server: true } }).expect(200);
  });

  it('lets members name a team server once it is open to them', async () => {
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Acme build box' }).expect(201)).body as Json;
    expect(shop).toMatchObject({ kind: 'workspace', members: false });
    await call(shop.token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: ['claude-code'], models: ['anthropic'], sandbox: true, sources: [], runs: [], health: { docker: 'ok', runtime: 'runc' } });
    const task = await newTask(sam, 'On the build box');
    expect((await startTask(sam, task, { where: `runner:${shop.id}` }).expect(403)).body.error.message).toBe('Only owners and admins can send runs to a runner.');
    await sam.agent.patch(`/v1/runners/${shop.id}`).send({ members: true }).expect(403);
    expect((await alex.agent.patch(`/v1/runners/${shop.id}`).send({ members: true }).expect(200)).body).toMatchObject({ members: true, health: { docker: 'ok', runtime: 'runc' } });
    const run = (await startTask(sam, task, { where: `runner:${shop.id}` }).expect(201)).body as Json;
    expect(run.sandbox).toEqual({ kind: 'runner', runnerId: shop.id });
    await sam.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
    // A Mac's setting isn't a team server's, nor members a Mac's.
    await alex.agent.patch(`/v1/runners/${shop.id}`).send({ whenAway: 'wait' }).expect(400);
  });

  it("lets a Mac's own person keep it awake for runs, and nobody else", async () => {
    const mac = (await sam.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Sam's Studio" }).expect(201)).body as Json;
    expect(mac.keepAwake).toBe('running_on_power');
    for (const keepAwake of ['running', 'on_power', 'never', 'running_on_power']) {
      expect((await sam.agent.patch(`/v1/runners/${mac.id}`).send({ keepAwake }).expect(200)).body.keepAwake).toBe(keepAwake);
    }
    await sam.agent.patch(`/v1/runners/${mac.id}`).send({ keepAwake: 'on_power' }).expect(200);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).find((runner) => runner.id === mac.id)!.keepAwake).toBe('on_power');
    await sam.agent.patch(`/v1/runners/${mac.id}`).send({ keepAwake: 'sometimes' }).expect(400);
    // Someone else, owners and admins included, learns nothing of it; an API key gets 403.
    await alex.agent.patch(`/v1/runners/${mac.id}`).send({ keepAwake: 'never' }).expect(404);
    expect((await call(await apiKey(sam), 'PATCH', `/v1/runners/${mac.id}`, { keepAwake: 'never' })).status).toBe(403);
    // A team server and a personal server have none.
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Awake box' }).expect(201)).body as Json;
    expect(shop.keepAwake).toBeNull();
    expect((await alex.agent.patch(`/v1/runners/${shop.id}`).send({ keepAwake: 'never' }).expect(400)).body.error.message).toBe("keepAwake is a Mac's setting: this runner has none.");
    const server = await newServer(sam, 'sam-awake-server');
    await sam.agent.patch(`/v1/runners/${server.id}`).send({ keepAwake: 'never' }).expect(400);
  });

  it('names the runner release from its feed, in the release route and in heartbeat answers', async () => {
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Release box' }).expect(201)).body as Json;
    delete process.env.RUNNER_RELEASES_URL;
    const folder = mkdtempSync(join(tmpdir(), 'otterflo-release-'));
    const file = join(folder, 'latest.json');
    writeFileSync(file, JSON.stringify({ version: '0.5.0', minVersion: '0.4.0', assets: [{ arch: 'x86_64', url: 'https://releases.acme.example/otterflo-runner-x86_64', sha256: SHA }], signature: 'c2lnbmF0dXJlLW9mLXRoZS1yZWxlYXNl' }));
    process.env.RUNNER_RELEASES_URL = file;
    const res = await fetch(`${t.url}/v1/runner/release`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: '0.5.0', assets: [{ arch: 'x86_64', url: 'https://releases.acme.example/otterflo-runner-x86_64', sha256: SHA }], signature: 'c2lnbmF0dXJlLW9mLXRoZS1yZWxlYXNl' });
    expect((await call(shop.token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: [], sandbox: true })).body).toMatchObject({ latestVersion: '0.5.0', minVersion: '0.4.0' });
    // At the oldest release it takes work from, a runner polls as before; below it, it gets no work and is told how to update.
    expect((await call(shop.token, 'GET', '/v1/runner/work?wait=0')).status).toBe(200);
    const old = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Old box' }).expect(201)).body as Json;
    expect((await call(old.token, 'POST', '/v1/runner/heartbeat', { version: '0.3.2', agents: [], sandbox: true })).status).toBe(200);
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body as Json[]).find((runner) => runner.id === old.id)).toMatchObject({ version: '0.3.2', needsUpdate: true });
    const refused = await call(old.token, 'GET', '/v1/runner/work?wait=0');
    expect(refused.status).toBe(426);
    expect(refused.body.error).toEqual({
      code: 'upgrade_required',
      message: 'Old box runs otterflo-runner 0.3.2, and this Otterflo server gives work only to 0.4.0 or later. Update it: run `sudo otterflo-runner update` there.',
      version: '0.3.2',
      minVersion: '0.4.0',
    });
    // Updated, it takes work again.
    await call(old.token, 'POST', '/v1/runner/heartbeat', { version: '0.5.0', agents: [], sandbox: true });
    expect((await call(old.token, 'GET', '/v1/runner/work?wait=0')).status).toBe(200);
  });

  it('keeps auto on a routine, and checks it against where Otterflo sends its own starts', async () => {
    const created = await alex.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Weekly notes', folder: { teamId: team }, instruction: 'Write the notes.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }], agent: { id: 'claude-code', where: 'auto' } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.agent).toMatchObject({ id: 'claude-code', where: 'auto' });
    // Other suites fire every due schedule in the database: leave none behind.
    await alex.agent.delete(`/v1/routines/${created.body.id}`).expect(204);
  });

  it("checks Otterflo's sandbox time at a start in the cloud, and adds it to run usage and Usage", async () => {
    process.env.SANDBOX_TIME = 'on';
    const { SandboxTimeService } = await import('../src/sandbox-time/services/sandbox-time.service.js');
    const time = t.app.get(SandboxTimeService);
    const run = (await startTask(sam, await newTask(sam, 'Timed'), { where: 'cloud' }).expect(201)).body as Json;
    await time.record({ records: [{ ref: 'isbx_e:1', workspaceId: ws, kind: 'run', size: { vcpus: 2, memoryMb: 2048 }, provider: 'e2b', runId: run.id, seconds: 45, at: new Date().toISOString() }] });
    expect((await sam.agent.get(`/v1/runs/${run.id}`).expect(200)).body.usage.sandboxSeconds).toBe(45);
    const usage = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
    expect(usage.sandbox).toEqual({ includedSeconds: null, usedSeconds: 45, overageSeconds: 0 });
    expect(usage.totals.sandboxSeconds).toBe(45);
    expect(usage.byPerson.find((group: Json) => group.person.userId === sam.userId).sandboxSeconds).toBe(45);
    await sam.agent.post(`/v1/runs/${run.id}/stop`).expect(202);

    // Used up with extra time off: a start in the cloud is refused at the door.
    await (time as unknown as { usageLimit: (event: Json) => Promise<void> }).usageLimit({
      id: 'e-spent',
      seq: 1,
      type: 'usage.limit',
      workspaceId: ws,
      at: new Date().toISOString(),
      data: { service: 'sandboxes', meter: 'sandbox_seconds', state: 'reached', resetsAt: new Date(Date.now() + 86_400_000).toISOString() },
    });
    const refused = await startTask(sam, await newTask(sam, 'Too late'), { where: 'cloud' }).expect(403);
    // Before billing: nothing to buy, so when it resets (contracts/plans-and-billing.md, "The alpha's spend guard").
    expect(refused.body.error).toMatchObject({ code: 'sandbox_time_spent' });
    expect(refused.body.error.message).toMatch(/^This workspace has used this month's Otterflo cloud time\. It resets on [A-Z][a-z]{2} \d{1,2}, or run on your own runner\.$/);
    delete process.env.SANDBOX_TIME;
  });
});
