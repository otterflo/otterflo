// A cloud machine's sign-in terminal with two API instances and no sticky routing
// (contracts/agent-runs.md, "Several API instances"): blue and green, as in a deploy's switch, on
// one database and one Redis. The terminal lives in the instance that opened it; the person's
// requests reach the other, which passes them on. The test plays the runner and the person. No E2B,
// no Claude sign-in.
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
const RESTARTED = 'Otterflo restarted during your sign-in, so it stopped. Start again.';

type Json = Record<string, any>;
interface Frame {
  event: string | null;
  data: Json | null;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

describe('sign-in terminals across API instances (e2e)', () => {
  let blue: TestApp;
  let green: TestApp;
  let blueClosed = false;
  let cookie: string;
  let machineId: string;
  const aborts: Array<() => void> = [];

  /** Alex's request to one instance, as the web app sends it. */
  const asAlex = (at: TestApp, method: string, path: string, body?: Json) =>
    fetch(`${at.url}${path}`, {
      method,
      headers: { cookie, origin: WEB_ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  const report = (at: TestApp, body: Json) =>
    fetch(`${at.url}/internal/machines/${machineId}/state`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  let seen = '0';
  const controls = async (): Promise<Json[]> => {
    const entries = (await green.redis.xrange('otterflo:machine-control', `(${seen}`, '+')) as Array<[string, string[]]>;
    if (entries.length) seen = entries.at(-1)![0];
    return entries
      .map(([, fields]) => Object.fromEntries(fields.reduce<string[][]>((pairs, value, i) => (i % 2 ? pairs : [...pairs, [value, fields[i + 1]!]]), [])))
      .filter((entry) => entry.machineId === machineId);
  };

  /** Alex's stream of a terminal, from one instance, collected as it comes. */
  const watch = async (at: TestApp, terminalId: string) => {
    const controller = new AbortController();
    aborts.push(() => controller.abort());
    const res = await fetch(`${at.url}/v1/machines/${machineId}/terminals/${terminalId}`, { headers: { cookie, origin: WEB_ORIGIN }, signal: controller.signal });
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

  /** The runner's side, at the instance the control entry named: its output stream and the keystrokes it reads. */
  const runnerTerminal = async (apiInstance: string, terminalId: string) => {
    const controller = new AbortController();
    aborts.push(() => controller.abort());
    const input = await fetch(`${apiInstance}/internal/machines/${machineId}/terminals/${terminalId}/input`, {
      headers: { authorization: `Bearer ${AGENTS_TOKEN}` },
      signal: controller.signal,
    });
    expect(input.status).toBe(200);
    const lines: Json[] = [];
    let inputEnded = false;
    let push: (bytes: string) => void = () => undefined;
    let finish: () => void = () => undefined;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        push = (bytes) => stream.enqueue(new TextEncoder().encode(bytes));
        finish = () => {
          try {
            stream.close();
          } catch {
            // Closed already.
          }
        };
      },
    });
    const output = fetch(`${apiInstance}/internal/machines/${machineId}/terminals/${terminalId}/output`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/octet-stream' },
      body,
      duplex: 'half',
    } as RequestInit).catch(() => null);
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
      // As the runner does: the terminal's command ends when its input does.
      finish();
    })();
    return { lines, inputEnded: () => inputEnded, push, finish: async () => (finish(), (await output)?.status) };
  };

  // One instance per hook, as every suite boots one: each boot has a hook's time to itself.
  beforeAll(async () => {
    const port = await freePort();
    blue = await startTestApp({ port, env: { MACHINES: 'true', API_INSTANCE_URL: `http://127.0.0.1:${port}` } });
  });
  beforeAll(async () => {
    const port = await freePort();
    green = await startTestApp({ port, env: { MACHINES: 'true', API_INSTANCE_URL: `http://127.0.0.1:${port}` } });
  });
  beforeAll(async () => {
    const alex = await blue.signUp('Alex Morgan');
    const workspaceId = (await blue.createWorkspace(alex.agent, 'Acme')).id;
    const signedIn = await fetch(`${green.url}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: WEB_ORIGIN },
      body: JSON.stringify({ email: alex.email, password: PASSWORD }),
    });
    expect(signedIn.status).toBe(200);
    cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const until = String(Date.now() + 10 * 60_000);
    await blue.redis.hset('otterflo:agents:available', 'claude-code|runner-instances', until, 'sandbox:machines|runner-instances', until);
    const made = await asAlex(blue, 'POST', `/v1/workspaces/${workspaceId}/machines/mine`);
    expect(made.status).toBe(201);
    machineId = ((await made.json()) as Json).id;
    expect((await report(green, { state: 'ready', signIn: 'signed_out', account: null })).status).toBe(204);
    await controls();
  });
  afterAll(async () => {
    for (const abort of aborts) abort();
    await green?.redis.hdel('otterflo:agents:available', 'claude-code|runner-instances', 'sandbox:machines|runner-instances');
    if (!blueClosed) await blue?.close();
    await green?.close();
  });

  it("serves a terminal blue opened to the person's requests on green, and the runner's report to green ends it at once", async () => {
    const opened = await asAlex(blue, 'POST', `/v1/machines/${machineId}/sign-in`);
    expect(opened.status).toBe(201);
    const terminalId = ((await opened.json()) as Json).terminal.id as string;
    // The runner connects to the instance that holds it.
    expect(await controls()).toEqual([{ machineId, type: 'terminal.open', terminalId, apiInstance: blue.url }]);

    // Green knows it's open: no second terminal for the machine.
    const twice = await asAlex(green, 'POST', `/v1/machines/${machineId}/sign-in`);
    expect(twice.status).toBe(409);
    expect(((await twice.json()) as Json).error).toMatchObject({ code: 'terminal_open', terminalId });
    expect(((await (await asAlex(green, 'GET', `/v1/workspaces/${(await blue.db.query('SELECT workspace_id FROM machines WHERE id = $1', [machineId])).rows[0].workspace_id}/machines/mine`)).json()) as Json).machine.signIn).toBe('signing_in');

    const runner = await runnerTerminal(blue.url, terminalId);
    runner.push('Opening browser to sign in… Paste code here if prompted > ');
    const stream = await watch(green, terminalId);
    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    await eventually(async () => (stream.screen().includes('Paste code here') ? true : undefined));

    expect((await asAlex(green, 'POST', `/v1/machines/${machineId}/terminals/${terminalId}/input`, { cols: 120, rows: 40 })).status).toBe(204);
    expect((await asAlex(green, 'POST', `/v1/machines/${machineId}/terminals/${terminalId}/input`, { data: 'code-from-claude-ai\r' })).status).toBe(204);
    await eventually(async () => (runner.lines.length >= 2 ? true : undefined));
    expect(runner.lines).toEqual([{ cols: 120, rows: 40 }, { data: Buffer.from('code-from-claude-ai\r').toString('base64') }]);

    runner.push('Login successful.');
    await eventually(async () => (stream.screen().endsWith('Login successful.') ? true : undefined));
    expect(await runner.finish()).toBe(204);
    // The runner reports to whichever instance it reaches: green passes it on, and blue ends the
    // terminal now rather than after waiting for the account probe (20 seconds).
    const reported = Date.now();
    // Well past the days before a sign-in's end when the person may already sign in again.
    const signInEnds = new Date(reported + 90 * 24 * 60 * 60_000).toISOString();
    expect(
      (await report(green, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: signInEnds } })).status,
    ).toBe(204);
    await eventually(async () => (stream.done() ? true : undefined), 5_000);
    expect(Date.now() - reported).toBeLessThan(5_000);
    expect(stream.frames.at(-1)).toEqual({ event: 'ended', data: { reason: 'exited', signIn: 'signed_in' } });
    expect(stream.screen()).toBe('Opening browser to sign in… Paste code here if prompted > Login successful.');
    expect((await asAlex(green, 'POST', `/v1/machines/${machineId}/terminals/${terminalId}/input`, { data: 'late' })).status).toBe(409);
    // Someone else's terminal id is no one's on either instance.
    expect((await asAlex(green, 'GET', `/v1/machines/${machineId}/terminals/6f1c3d20-0000-4000-8000-0000000000ff`)).status).toBe(404);
  });

  it('closes through green: blue stops the sign-in and tells the runner', async () => {
    expect((await report(green, { signIn: 'signed_out', account: null })).status).toBe(204);
    const opened = await asAlex(blue, 'POST', `/v1/machines/${machineId}/sign-in`);
    expect(opened.status).toBe(201);
    const terminalId = ((await opened.json()) as Json).terminal.id as string;
    await controls();
    const runner = await runnerTerminal(blue.url, terminalId);
    const stream = await watch(green, terminalId);
    expect((await asAlex(green, 'DELETE', `/v1/machines/${machineId}/terminals/${terminalId}`)).status).toBe(204);
    await eventually(async () => (runner.inputEnded() ? true : undefined));
    expect(runner.lines).toEqual([{ close: true }]);
    expect(await controls()).toEqual([{ machineId, type: 'terminal.close', terminalId }]);
    // The runner ends the command, reads the account and reports it, to green.
    expect(await runner.finish()).toBe(204);
    expect((await report(green, { state: 'ready', signIn: 'signed_out', account: null })).status).toBe(204);
    await eventually(async () => (stream.done() ? true : undefined), 5_000);
    expect(stream.frames.at(-1)).toEqual({ event: 'ended', data: { reason: 'closed', signIn: 'signed_out' } });
  });

  it('a switch mid-sign-in: blue stops, the person is told to start again, and green opens the next one', async () => {
    const opened = await asAlex(blue, 'POST', `/v1/machines/${machineId}/sign-in`);
    expect(opened.status).toBe(201);
    const terminalId = ((await opened.json()) as Json).terminal.id as string;
    await controls();
    const runner = await runnerTerminal(blue.url, terminalId);
    runner.push('Paste code here if prompted > ');
    const stream = await watch(green, terminalId);
    await eventually(async () => (stream.screen().includes('Paste code here') ? true : undefined));

    // The deploy stops the old color.
    await blue.close();
    blueClosed = true;
    await eventually(async () => (stream.done() ? true : undefined));
    expect(stream.frames.at(-1)).toEqual({ event: 'ended', data: { reason: 'closed', signIn: 'signed_out', message: RESTARTED } });
    expect(runner.lines.at(-1)).toEqual({ close: true });

    // Nothing answers at blue's address now: the keystroke hears the same.
    const late = await asAlex(green, 'POST', `/v1/machines/${machineId}/terminals/${terminalId}/input`, { data: 'code\r' });
    expect(late.status).toBe(409);
    expect(((await late.json()) as Json).error.message).toBe(RESTARTED);

    const next = await asAlex(green, 'POST', `/v1/machines/${machineId}/sign-in`);
    expect(next.status).toBe(201);
    const nextId = ((await next.json()) as Json).terminal.id as string;
    expect(await controls()).toEqual([{ machineId, type: 'terminal.open', terminalId: nextId, apiInstance: green.url }]);
    expect((await asAlex(green, 'DELETE', `/v1/machines/${machineId}/terminals/${nextId}`)).status).toBe(204);
  });
});
