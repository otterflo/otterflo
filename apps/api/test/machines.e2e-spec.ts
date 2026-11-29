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
    expect(await mine()).toBeNull();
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
      (await report(machineId, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: '2026-12-28T12:00:00Z' }, claudeCodeVersion: '2.1.330' })).status,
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
      account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: '2026-12-28T12:00:00.000Z' },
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
    expect(await mine()).toBeNull();
    await alex.agent.post(`/v1/machines/${machineId}/sign-in`).expect(409);

    // A new one can be set up.
    const next = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(201);
    expect(next.body.id).not.toBe(machineId);
    machineId = next.body.id;
    await controls();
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
    expect(await mine()).toBeNull();
    const closed = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(400);
    expect(closed.body.error).toMatchObject({ code: 'claude_code_unavailable', message: 'This workspace turned Claude Code off.' });
    await runnerReports(false);
  });
});
