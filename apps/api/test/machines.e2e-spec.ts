// People's cloud machines end to end (contracts/agent-runs.md, "A person's cloud machine"), with
// the test playing the runner: it reads otterflo:machine-control, reports the machine's state and
// relays the sign-in terminal through the internal streams. No E2B, no Claude sign-in.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
interface Frame {
  event: string | null;
  data: Json | null;
}

describe('cloud machines (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let workspaceId: string;
  let alexCookie: string;
  let machineId: string;
  // Well past the days before a sign-in's end when the person may already sign in again.
  const signInEnds = new Date(Date.now() + 90 * 24 * 60 * 60_000).toISOString();
  const aborts: Array<() => void> = [];

  const internal = (path: string, init: RequestInit = {}, token = AGENTS_TOKEN) =>
    fetch(`${t.url}/internal/machines/${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const report = (id: string, body: Json, token = AGENTS_TOKEN) =>
    internal(`${id}/state`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, token);
  const mine = async (who: Person = alex): Promise<Json | null> => (await who.agent.get(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200)).body.machine;
  /** The control entries the runner would read, as objects, after the ones seen so far. */
  let seen = '0';
  const controls = async (): Promise<Json[]> => {
    const entries = (await t.redis.xrange('otterflo:machine-control', `(${seen}`, '+')) as Array<[string, string[]]>;
    if (entries.length) seen = entries.at(-1)![0];
    return entries.map(([, fields]) => Object.fromEntries(fields.reduce<string[][]>((pairs, value, i) => (i % 2 ? pairs : [...pairs, [value, fields[i + 1]!]]), [])));
  };
  const runnerReports = async (live: boolean) => {
    const until = String(Date.now() + (live ? 90_000 : -1));
    await t.redis.hset('otterflo:agents:available', 'claude-code|runner-e2e', until, 'sandbox:machines|runner-e2e', until);
  };
  const cookieOf = async (email: string) => {
    const res = await fetch(`${t.url}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: WEB_ORIGIN },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    return res.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
  };
  /** The person's stream of a terminal, collected as it comes. */
  const watch = async (terminalId: string) => {
    const controller = new AbortController();
    aborts.push(() => controller.abort());
    const res = await fetch(`${t.url}/v1/machines/${machineId}/terminals/${terminalId}`, { headers: { cookie: alexCookie, origin: WEB_ORIGIN }, signal: controller.signal });
    const frames: Frame[] = [];
    let done = false;
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      void (async () => {
        try {
          for (;;) {
            const { value, done: ended } = await reader.read();
            if (ended) break;
            buffer += decoder.decode(value, { stream: true });
            for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
              const lines = buffer.slice(0, at).split('\n').filter((line) => line && !line.startsWith(':'));
              buffer = buffer.slice(at + 2);
              const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
              const data = field('data');
              if (lines.length) frames.push({ event: field('event'), data: data ? JSON.parse(data) : null });
            }
          }
        } catch {
          // Aborted.
        }
        done = true;
      })();
    }
    const screen = () =>
      frames
        .filter((frame) => frame.event === 'output')
        .map((frame) => Buffer.from(frame.data!.data, 'base64').toString())
        .join('');
    return { res, frames, screen, done: () => done };
  };
  /** The runner's side of a terminal: its output stream, and the keystrokes it reads. */
  const runnerTerminal = async (terminalId: string) => {
    const controller = new AbortController();
    aborts.push(() => controller.abort());
    const input = await internal(`${machineId}/terminals/${terminalId}/input`, { signal: controller.signal });
    expect(input.status).toBe(200);
    expect(input.headers.get('content-type')).toContain('application/x-ndjson');
    const lines: Json[] = [];
    let inputEnded = false;
    void (async () => {
      const reader = input.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
            lines.push(JSON.parse(buffer.slice(0, at)));
            buffer = buffer.slice(at + 1);
          }
        }
      } catch {
        // Aborted.
      }
      inputEnded = true;
    })();
    let push: (bytes: string) => void = () => undefined;
    let finish: () => void = () => undefined;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        push = (bytes) => stream.enqueue(new TextEncoder().encode(bytes));
        finish = () => stream.close();
      },
    });
    const output = fetch(`${t.url}/internal/machines/${machineId}/terminals/${terminalId}/output`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/octet-stream' },
      body,
      duplex: 'half',
    } as RequestInit);
    return { lines, inputEnded: () => inputEnded, push, finish: async () => (finish(), (await output).status) };
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { MACHINES: 'true', MACHINE_RETENTION_DAYS: '30', API_INSTANCE_URL: 'http://api-1.otterflo.internal:4302' } });
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    workspaceId = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, sam.userId]);
    alexCookie = await cookieOf(alex.email);
    await t.redis.del('otterflo:agents:available');
    await controls();
  });
  afterAll(async () => {
    for (const abort of aborts) abort();
    await t?.redis.del('otterflo:agents:available');
    await t?.close();
  });

  it('sets a machine up only when a runner takes machines, once per person', async () => {
    expect((await alex.agent.get(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200)).body).toEqual({ machine: null, offered: true });
    const refused = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(400);
    expect(refused.body.error.code).toBe('claude_code_unavailable');

    await runnerReports(true);
    const made = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(201);
    machineId = made.body.id;
    expect(made.body).toEqual({
      id: expect.any(String),
      workspaceId,
      person: { userId: alex.userId, name: 'Alex Morgan' },
      state: 'creating',
      signIn: 'signed_out',
      account: null,
      claudeCodeVersion: null,
      runs: [],
      lastUsedAt: expect.any(String),
      expiresAt: expect.any(String),
      createdAt: expect.any(String),
      off: null,
      endedAt: null,
      endReason: null,
    });
    expect(Date.parse(made.body.expiresAt) - Date.parse(made.body.lastUsedAt)).toBe(30 * 24 * 3_600_000);
    expect(await controls()).toEqual([{ machineId, type: 'create' }]);
    const again = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200);
    expect(again.body.id).toBe(machineId);
    expect(await controls()).toEqual([]);
  });

  it("is its person's alone: 404 for a teammate, 403 for an API key", async () => {
    expect(await mine(sam)).toBeNull();
    await sam.agent.post(`/v1/machines/${machineId}/sign-in`).expect(404);
    await sam.agent.delete(`/v1/machines/${machineId}`).expect(404);
    const key = (await alex.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key as string;
    const byKey = await fetch(`${t.url}/v1/workspaces/${workspaceId}/machines/mine`, { headers: { authorization: `Bearer ${key}` } });
    expect(byKey.status).toBe(403);
    expect(((await byKey.json()) as Json).error.message).toBe('Only you can set up your cloud machine, from Otterflo itself.');
    const signInByKey = await fetch(`${t.url}/v1/machines/${machineId}/sign-in`, { method: 'POST', headers: { authorization: `Bearer ${key}` } });
    expect(signInByKey.status).toBe(403);
  });

  it("takes the runner's reports: its state, its version, and a sign-out keeps no account", async () => {
    expect((await report(machineId, { state: 'ready' }, 'wrong-token-wrong-token')).status).toBe(401);
    expect((await report('6f1c3d20-0000-4000-8000-0000000000ff', { state: 'ready' })).status).toBe(404);
    expect((await report(machineId, { state: 'ready', signIn: 'signed_out', account: null, claudeCodeVersion: '2.1.330' })).status).toBe(204);
    expect(await mine()).toMatchObject({ state: 'ready', signIn: 'signed_out', account: null, claudeCodeVersion: '2.1.330' });
    expect((await report(machineId, { state: 'paused' })).status).toBe(204);
    expect((await mine())!.state).toBe('paused');
  });

  it('relays the sign-in terminal between the person and the runner, and keeps nothing', async () => {
    const opened = await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(201);
    const terminalId = opened.body.terminal.id as string;
    expect(Date.parse(opened.body.terminal.expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(await controls()).toEqual([{ machineId, type: 'terminal.open', terminalId, apiInstance: 'http://api-1.otterflo.internal:4302' }]);
    expect((await mine())!.signIn).toBe('signing_in');
    const twice = await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(409);
    expect(twice.body.error).toMatchObject({ code: 'terminal_open', terminalId });
    await sam.agent.get(`/v1/machines/${machineId}/terminals/${terminalId}`).expect(404);

    const runner = await runnerTerminal(terminalId);
    runner.push('Opening browser to sign in… Paste code here if prompted > ');
    const stream = await watch(terminalId);
    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(stream.res.headers.get('cache-control')).toBe('no-store');
    await eventually(async () => (stream.screen().includes('Paste code here') ? true : undefined));

    await alex.agent.post(`/v1/machines/${machineId}/terminals/${terminalId}/input`).send({ cols: 120, rows: 40 }).expect(204);
    await alex.agent.post(`/v1/machines/${machineId}/terminals/${terminalId}/input`).send({ data: 'code-from-claude-ai\r' }).expect(204);
    await alex.agent.post(`/v1/machines/${machineId}/terminals/${terminalId}/input`).send({ data: 'x'.repeat(4097) }).expect(400);
    await eventually(async () => (runner.lines.length >= 2 ? true : undefined));
    expect(runner.lines).toEqual([{ cols: 120, rows: 40 }, { data: Buffer.from('code-from-claude-ai\r').toString('base64') }]);

    runner.push('Login successful.');
    expect(await runner.finish()).toBe(204);
    expect(
      (await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: signInEnds }, claudeCodeVersion: '2.1.330' })).status,
    ).toBe(204);
    await eventually(async () => (stream.done() ? true : undefined));
    expect(stream.frames.at(-1)).toEqual({ event: 'ended', data: { reason: 'exited', signIn: 'signed_in' } });
    expect(stream.screen()).toBe('Opening browser to sign in… Paste code here if prompted > Login successful.');
    await eventually(async () => (runner.inputEnded() ? true : undefined));
    expect(runner.lines.at(-1)).toEqual({ close: true });

    await alex.agent.post(`/v1/machines/${machineId}/terminals/${terminalId}/input`).send({ data: 'late' }).expect(409);
    expect(await mine()).toMatchObject({
      state: 'ready',
      signIn: 'signed_in',
      account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: signInEnds },
    });
    // Signed in, far from the sign-in's end: sign out first.
    const signedIn = await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(409);
    expect(signedIn.body.error.code).toBe('signed_in');
  });

  it('closes a terminal when the person does, and tells the runner', async () => {
    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    await controls();
    const terminalId = (await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(201)).body.terminal.id as string;
    await controls();
    const runner = await runnerTerminal(terminalId);
    const stream = await watch(terminalId);
    await alex.agent.delete(`/v1/machines/${machineId}/terminals/${terminalId}`).expect(204);
    expect(await controls()).toEqual([{ machineId, type: 'terminal.close', terminalId }]);
    await eventually(async () => (runner.inputEnded() ? true : undefined));
    expect(runner.lines).toEqual([{ close: true }]);
    expect(await runner.finish()).toBe(204);
    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    await eventually(async () => (stream.done() ? true : undefined));
    expect(stream.frames.at(-1)).toEqual({ event: 'ended', data: { reason: 'closed', signIn: 'signed_out' } });
  });

  it('signs out through the runner, and forgets the machine for good', async () => {
    await alex.agent.post(`/v1/machines/${machineId}/sign-out`).expect(202);
    expect(await controls()).toEqual([{ machineId, type: 'sign-out' }]);
    const forgotten = await alex.agent.delete(`/v1/machines/${machineId}`).expect(202);
    expect(forgotten.body).toMatchObject({ state: 'gone', endReason: 'forgotten', expiresAt: null, endedAt: expect.any(String) });
    expect(await controls()).toEqual([{ machineId, type: 'forget' }]);
    // The runner's own report of it, after, changes nothing: a gone machine stays gone.
    expect((await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai' } })).status).toBe(204);
    const row = (await t.db.query(`SELECT state, sign_in, end_reason FROM machines WHERE id = $1`, [machineId])).rows[0];
    expect(row).toEqual({ state: 'gone', sign_in: 'signed_out', end_reason: 'forgotten' });
    // The card still shows the one that went, and why, until a new one is set up.
    expect(await mine()).toMatchObject({ id: machineId, state: 'gone', endReason: 'forgotten', runs: [], off: null });
    await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(409);

    // A new one can be set up.
    const next = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(201);
    expect(next.body.id).not.toBe(machineId);
    machineId = next.body.id;
    await controls();
  });

  it("keeps a chat's session where its latest run went, and forgetting ends the machine's runs, then its sessions", async () => {
    await alex.agent.post(`/v1/workspaces/${workspaceId}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    const chatId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Draft the launch plan.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const cloud = (await alex.agent.get(`/v1/chats/${chatId}/session`).expect(200)).body.session;
    expect(cloud.id).toEqual(expect.any(String));
    // The run as the runs step will make it on the machine: its sandbox, going, and the machine's own session.
    await t.db.query(`UPDATE runs SET sandbox = $2, status = 'running' WHERE id = $1`, [runId, JSON.stringify({ kind: 'machine', machineId })]);
    const onMachine = (
      await t.db.query(
        `INSERT INTO agent_sessions (workspace_id, kind, key, chat_id, user_id, agent, state) VALUES ($1, 'chat', $2, $3, $4, '{"id":"claude-code","name":"Claude Code"}', 'ready') RETURNING id`,
        [workspaceId, `machine:${machineId}:chat:${chatId}`, chatId, alex.userId],
      )
    ).rows[0].id as string;
    expect((await alex.agent.get(`/v1/chats/${chatId}/session`).expect(200)).body.session.id).toBe(onMachine);
    // Start fresh waits for the run, wherever it works.
    await alex.agent.delete(`/v1/chats/${chatId}/session`).expect(409);

    await alex.agent.delete(`/v1/machines/${machineId}`).expect(202);
    expect(await controls()).toEqual([{ machineId, type: 'forget' }]);
    const control = (await t.redis.xrange('otterflo:run-control', '-', '+')) as Array<[string, string[]]>;
    expect(control.some(([, fields]) => fields.join(' ') === `runId ${runId} type stop`)).toBe(true);
    // The run-events consumer stores it; on a busy test database that can take a few seconds.
    const failed = await eventually(async () => {
      const run = (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
      return run.status === 'failed' ? run : undefined;
    }, 30_000);
    expect(failed.error).toBe('Your cloud machine was forgotten, so this run ended.');
    const ended = (await t.db.query(`SELECT end_reason FROM agent_sessions WHERE id = $1`, [onMachine])).rows[0];
    expect(ended.end_reason).toBe('machine_gone');
    expect(await t.redis.zscore('otterflo:sessions:ended', onMachine)).not.toBeNull();

    // Start fresh then ends the session in Otterflo cloud too.
    await alex.agent.delete(`/v1/chats/${chatId}/session`).expect(204);
    expect((await t.db.query(`SELECT end_reason FROM agent_sessions WHERE id = $1`, [cloud.id])).rows[0].end_reason).toBe('start_fresh');
    expect((await alex.agent.get(`/v1/chats/${chatId}/session`).expect(200)).body.session).toBeNull();

    machineId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(201)).body.id;
    await controls();
  });

  it("checks a run sent to the machine in the contract's order", async () => {
    const { MachinesService } = await import('../src/machines/services/machines.service.js');
    const machines = t.app.get(MachinesService);
    const claude = { harness: 'claude-code', name: 'Claude Code' };
    const person = { userId: alex.userId, apiKey: null, run: null };
    const refusal = async (start: Promise<unknown>) => {
      try {
        await start;
        return null;
      } catch (error) {
        const e = error as { getStatus(): number; code: string; message: string };
        return { status: e.getStatus(), code: e.code, message: e.message };
      }
    };
    expect(await refusal(machines.forRun(person, workspaceId, claude, { routine: true }))).toMatchObject({ status: 403, message: expect.stringContaining('Routines never run') });
    expect(await refusal(machines.forRun({ ...person, apiKey: { id: 'k', name: 'Scripts', workspaceId } }, workspaceId, claude, { routine: false }))).toMatchObject({
      status: 403,
      message: 'Only you can send work to your cloud machine, from Otterflo itself: not with an API key, and not from an agent.',
    });
    expect(await refusal(machines.forRun(person, workspaceId, { harness: 'opencode', name: 'OpenCode' }, { routine: false }))).toMatchObject({
      status: 400,
      message: 'Only Claude Code runs on your cloud machine, with your own Claude plan. Pick Claude Code, or run OpenCode in Otterflo cloud.',
    });
    expect(await refusal(machines.forRun({ ...person, userId: sam.userId }, workspaceId, claude, { routine: false }))).toMatchObject({ status: 400, code: 'no_machine' });
    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    expect(await refusal(machines.forRun(person, workspaceId, claude, { routine: false }))).toMatchObject({ status: 400, code: 'machine_signed_out' });
    await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } });
    const allowed = await machines.forRun(person, workspaceId, claude, { routine: false });
    expect(allowed.sandbox).toEqual({ kind: 'machine', machineId });
    expect(allowed.model).toEqual({ provider: 'anthropic', id: 'default' });
  });

  it("is one of the person's places, in their run order before Otterflo cloud, for Claude Code only", async () => {
    const places = async (agent: string) => (await alex.agent.get(`/v1/workspaces/${workspaceId}/places?agent=${agent}`).expect(200)).body as Json[];
    const machine = (list: Json[]) => list.find((place) => place.kind === 'machine');
    expect(machine(await places('claude-code'))).toEqual({
      where: 'machine',
      kind: 'machine',
      name: 'Your cloud machine',
      billing: { model: 'plan', compute: 'otterflo' },
      state: 'ready',
      agents: ['claude-code'],
      reason: null,
    });
    expect(machine(await places('opencode'))).toMatchObject({ state: 'unavailable', reason: expect.stringContaining('Only Claude Code runs on your cloud machine') });
    const order = (await alex.agent.get(`/v1/workspaces/${workspaceId}/run-order/mine`).expect(200)).body as Json;
    expect(order.order.map((place: Json) => place.where)).toEqual(['machine', 'cloud']);
    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    expect(machine(await places('claude-code'))).toMatchObject({ state: 'signed_out', reason: 'Sign in to Claude in your cloud machine first.' });
    // A teammate has none: never listed for them.
    expect(machine((await sam.agent.get(`/v1/workspaces/${workspaceId}/places?agent=claude-code`).expect(200)).body)).toBeUndefined();
    await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } });
  });

  it("moves a working run onto the person's cloud machine, as a start would, and says why not otherwise", async () => {
    await runnerReports(true);
    const runner = async (token: string, path: string, body: Json) =>
      fetch(`${t.url}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const team = (await alex.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Engineering', color: 'indigo' }).expect(201)).body.id as string;
    const task = (await alex.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: team, title: 'Fix the login page' }).expect(201)).body.id as string;
    const mac = (await alex.agent.post(`/v1/workspaces/${workspaceId}/runners/mine`).send({ name: "Alex's Mac" }).expect(201)).body as Json;
    const beat = await runner(mac.token, '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: { plan: 'max' } });
    expect(beat.status).toBe(200);
    const onMac = (await alex.agent.post(`/v1/tasks/${task}/runs?workspaceId=${workspaceId}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body as Json;
    expect(onMac.sandbox).toMatchObject({ kind: 'mac', runnerId: mac.id });

    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    const signedOut = await alex.agent.post(`/v1/runs/${onMac.id}/move`).send({ where: 'machine' }).expect(400);
    expect(signedOut.body.error.message).toBe('Sign in to Claude in your cloud machine first.');
    await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } });

    const moved = (await alex.agent.post(`/v1/runs/${onMac.id}/move`).send({ where: 'machine' }).expect(201)).body as Json;
    expect(moved).toMatchObject({ sandbox: { kind: 'machine', machineId }, model: { provider: 'anthropic', id: 'default' } });
    expect((await alex.agent.get(`/v1/runs/${moved.id}`).expect(200)).body).toMatchObject({ location: { where: 'machine', kind: 'machine', name: 'Your cloud machine' }, movedFrom: { runId: onMac.id } });
    const stopped = await eventually(async () => (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [onMac.id])).rows[0]?.data as Json | undefined);
    expect(stopped).toMatchObject({ reason: 'moved', movedTo: { where: 'machine', name: 'Your cloud machine' } });
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
  });

  it("never saves a routine that would run on someone's Claude plan", async () => {
    const team = (await alex.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body.id as string;
    const routine = await alex.agent.post(`/v1/workspaces/${workspaceId}/routines`).send({
      name: 'Nightly',
      folder: { teamId: team },
      instruction: 'Tidy up.',
      triggers: [{ kind: 'schedule', cron: '0 3 * * *', timeZone: 'UTC' }],
      agent: { id: 'claude-code', where: 'machine' },
    });
    expect(routine.status, JSON.stringify(routine.body)).toBe(403);
    expect(routine.body.error.message).toBe(
      "Routines never run on someone's Claude plan. They run in Otterflo cloud on the workspace's keys, or on one of the workspace's runners.",
    );
  });

  it("runs Claude Code on the person's own plan: the machine's sandbox and session, no key, no money, no plan-breaking secret", async () => {
    // The machine signed in (the previous test), a chat, and a secret for chats. Names that would
    // take Claude Code off the person's plan can't be saved at all (ANTHROPIC_, CLAUDE_ are reserved);
    // the context leaves them out anyway (machineSecrets).
    await alex.agent.post(`/v1/workspaces/${workspaceId}/secrets`).send({ name: 'DEPLOY_TOKEN', value: 'value-for-the-test', scope: { kind: 'workspace' }, uses: ['chats'] }).expect(201);
    await alex.agent.post(`/v1/workspaces/${workspaceId}/secrets`).send({ name: 'ANTHROPIC_API_KEY', value: 'value-for-the-test', scope: { kind: 'workspace' }, uses: ['chats'] }).expect(400);
    const chatId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    const send = (who: Person, agent: Json) => who.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write the launch note.', agent });
    const sent = await send(alex, { id: 'claude-code', where: 'machine' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const runId = sent.body.runId as string;
    const run = (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
    expect(run).toMatchObject({ sandbox: { kind: 'machine', machineId, plan: 'Your Claude plan' }, model: { provider: 'anthropic', id: 'default' } });
    expect((await mine())!.runs).toEqual([runId]);

    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    expect(context.machine).toEqual({ id: machineId });
    expect(context.model).toMatchObject({ provider: 'anthropic', id: 'default', apiKey: null, baseUrl: null, providerId: null });
    expect(context.fastModel).toEqual({ provider: 'anthropic', id: 'default' });
    expect(context.spend).toBeNull();
    expect(context.secrets.map((secret: Json) => secret.name)).toEqual(['DEPLOY_TOKEN']);
    expect(context.session.key).toBe(`machine:${machineId}:chat:${chatId}`);
    expect((await alex.agent.get(`/v1/chats/${chatId}/session`).expect(200)).body.session.id).toBe(context.session.id);

    // The plan's limit, and its tokens at no cost.
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', '{}');
    await t.redis.xadd(
      'otterflo:run-events',
      '*',
      'runId',
      runId,
      'type',
      'run.failed',
      'data',
      JSON.stringify({ error: "Your Claude plan's 5-hour limit ran out. It resets in 2 hours 10 minutes.", usage: { inputTokens: 1200, outputTokens: 300, costCents: 4.2 }, planLimit: { window: 'five_hour', resetsAt: '2026-11-28T15:40:00Z' } }),
    );
    const failed = await eventually(async () => {
      const now = (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
      return now.status === 'failed' ? now : undefined;
    });
    expect(failed.usage).toMatchObject({ inputTokens: 1200, outputTokens: 300, costCents: 0 });
    const stored = (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.failed'`, [runId])).rows[0].data;
    expect(stored.planLimit).toEqual({ window: 'five_hour', resetsAt: '2026-11-28T15:40:00.000Z' });

    // Refused: another agent, an API key, a signed-out machine, an off one, and a teammate without one.
    expect((await send(alex, { id: 'opencode', where: 'machine' })).status).toBeGreaterThanOrEqual(400);
    const key = (await alex.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Runs' }).expect(201)).body.key as string;
    const byKey = await fetch(`${t.url}/v1/chats/${chatId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Go.', agent: { id: 'claude-code', where: 'machine' } }),
    });
    expect(byKey.status).toBe(403);
    await report(machineId, { state: 'ready', signIn: 'signed_out', account: null });
    expect((await send(alex, { id: 'claude-code', where: 'machine' }).expect(400)).body.error.code).toBe('machine_signed_out');
    await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } });
    await t.db.query(`UPDATE machines SET off_since = now(), off_reason = 'workspace' WHERE id = $1`, [machineId]);
    expect((await send(alex, { id: 'claude-code', where: 'machine' }).expect(409)).body.error.message).toMatch(/^Your cloud machine is off because/);
    await t.db.query(`UPDATE machines SET off_since = NULL, off_reason = NULL WHERE id = $1`, [machineId]);
  });

  it('forgets the machines of people who left at once', async () => {
    const { MachinesService } = await import('../src/machines/services/machines.service.js');
    const sams = (await sam.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(201)).body.id as string;
    await controls();
    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, sam.userId]);
    // Counts take in what other runs of this suite left in the shared database too.
    expect((await t.app.get(MachinesService).sweep()).accessLost).toBeGreaterThanOrEqual(1);
    expect(await controls()).toContainEqual({ machineId: sams, type: 'forget' });
    expect((await t.db.query(`SELECT state, end_reason FROM machines WHERE id = $1`, [sams])).rows[0]).toEqual({ state: 'gone', end_reason: 'access_lost' });
  });

  it('turns machines off for 7 days when the workspace turns Claude Code off, and back on as they were', async () => {
    const { MachinesService } = await import('../src/machines/services/machines.service.js');
    const sweep = () => t.app.get(MachinesService).sweep();
    await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } });

    await alex.agent.patch(`/v1/workspaces/${workspaceId}/agents/claude-code`).send({ enabled: false }).expect(200);
    expect((await sweep()).turnedOff).toBeGreaterThanOrEqual(1);
    expect(await controls()).toEqual([]);
    const off = (await mine())!;
    expect(off).toMatchObject({ id: machineId, state: 'ready', signIn: 'signed_in', off: { reason: 'workspace', since: expect.any(String), deletesAt: expect.any(String) } });
    expect(Date.parse(off.off.deletesAt) - Date.parse(off.off.since)).toBe(7 * 24 * 3_600_000);
    expect(off.off.message).toMatch(/^Your cloud machine is off because this workspace turned Claude Code off\. It's deleted on [A-Z][a-z]+ \d{1,2}, \d{4} unless it's turned back on\.$/);
    const refused = await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(409);
    expect(refused.body.error.message).toBe(off.off.message);
    // A new one can't be set up while it is off; the one there is answered.
    expect((await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200)).body.id).toBe(machineId);
    const since = (await t.db.query(`SELECT off_since FROM machines WHERE id = $1`, [machineId])).rows[0].off_since as Date;
    await sweep();
    expect((await t.db.query(`SELECT off_since FROM machines WHERE id = $1`, [machineId])).rows[0].off_since).toEqual(since);

    // Turned back on within the 7 days: as it was, sign-in and all.
    await alex.agent.patch(`/v1/workspaces/${workspaceId}/agents/claude-code`).send({ enabled: true }).expect(200);
    expect((await sweep()).turnedOn).toBeGreaterThanOrEqual(1);
    expect(await mine()).toMatchObject({ id: machineId, state: 'ready', signIn: 'signed_in', off: null, endReason: null });

    // Off again, and still off 7 days later: forgotten, with the runner's sign-out first.
    await alex.agent.patch(`/v1/workspaces/${workspaceId}/agents/claude-code`).send({ enabled: false }).expect(200);
    expect((await sweep()).turnedOff).toBeGreaterThanOrEqual(1);
    await t.db.query(`UPDATE machines SET off_since = now() - interval '7 days 1 minute' WHERE id = $1`, [machineId]);
    expect((await sweep()).forgotten).toBeGreaterThanOrEqual(1);
    expect(await controls()).toContainEqual({ machineId, type: 'forget' });
    expect((await t.db.query(`SELECT state, end_reason FROM machines WHERE id = $1`, [machineId])).rows[0]).toEqual({ state: 'gone', end_reason: 'turned_off' });
    expect(await mine()).toMatchObject({ id: machineId, state: 'gone', endReason: 'turned_off' });
    const closed = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(400);
    expect(closed.body.error).toMatchObject({ code: 'claude_code_unavailable', message: 'This workspace turned Claude Code off.' });
    await runnerReports(false);
  });
});
