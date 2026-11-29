// Signing a runner in with a code (contracts/run-locations.md, "Signing the runner in: a code"):
// the runner asks and polls with no sign-in; a person approves at /runner in a browser, for
// themselves (a personal server) or, as an owner or admin, for the workspace (a team server).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const SERVER = { name: 'alex-server', os: 'linux', arch: 'x86_64', version: '0.4.0' };

describe('runner sign-in codes (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;

  const post = async (path: string, body: unknown, bearer?: string) => {
    const res = await fetch(`${t.url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const ask = (body: Json = SERVER) => post('/v1/runner/device-codes', body);
  const poll = (deviceCode: string) => post('/v1/runner/device-codes/token', { deviceCode });
  /** Lets the runner poll again at once, as if it waited its interval. */
  const waited = (userCode: string) =>
    t.db.query(`UPDATE runner_device_codes SET last_polled_at = NULL WHERE user_code_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [userCode.replace('-', '')]);
  /** A new minute for the rate limits. */
  const freshLimits = async () => {
    const keys = await t.redis.keys('otterflo:runner-codes:*');
    if (keys.length) await t.redis.del(...keys);
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    await freshLimits();
  });

  afterAll(async () => {
    await t?.close();
  });

  it("signs a person's own server in once they approve its code, and never shows the token anywhere else", async () => {
    const asked = await ask();
    expect(asked.status).toBe(200);
    const codes = asked.body;
    expect(codes).toMatchObject({ verificationUri: 'http://localhost:4301/runner', expiresIn: 600, interval: 5 });
    expect(codes.userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(codes.deviceCode).toMatch(/^ofdc_[A-Za-z0-9_-]{43}$/);
    expect(codes.verificationUriComplete).toBe(`http://localhost:4301/runner?code=${codes.userCode}`);
    // Only hashes are stored.
    const stored = JSON.stringify((await t.db.query(`SELECT * FROM runner_device_codes`)).rows);
    expect(stored).not.toContain(codes.deviceCode);
    expect(stored).not.toContain(codes.userCode.replace('-', ''));

    // Polling before an answer: pending, then too soon.
    expect((await poll(codes.deviceCode)).body.error.code).toBe('authorization_pending');
    expect((await poll(codes.deviceCode)).body.error.code).toBe('slow_down');

    // The page: what asked, for someone signed in, typed in any case.
    const seen = (await sam.agent.get(`/v1/runner/device-codes/${codes.userCode.toLowerCase()}`).expect(200)).body as Json;
    expect(seen).toMatchObject({ ...SERVER, askedFrom: expect.stringContaining('127.0.0.1'), status: 'pending' });
    await t.browser().get(`/v1/runner/device-codes/${codes.userCode}`).expect(401);
    const key = (await sam.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    const keyed = await fetch(`${t.url}/v1/runner/device-codes/${codes.userCode}`, { headers: { authorization: `Bearer ${key}` } });
    expect(keyed.status).toBe(403);

    // A member can't add a team server, only one of their own.
    const approve = (person: Person, body: Json) => person.agent.post(`/v1/runner/device-codes/${codes.userCode}/approve`).send({ workspaceId: ws, ...body });
    expect((await approve(sam, { kind: 'workspace', name: 'sam-server' }).expect(403)).body.error.message).toBe(
      'Only owners and admins can add a server for the whole workspace. Pick Just me to run your own work on it.',
    );
    await approve(sam, { kind: 'server', name: 'sam-server' }).expect(204);
    await approve(sam, { kind: 'server', name: 'sam-server' }).expect(409);
    await sam.agent.post(`/v1/runner/device-codes/${codes.userCode}/deny`).expect(409);

    await waited(codes.userCode);
    const got = await poll(codes.deviceCode);
    expect(got.status).toBe(200);
    expect(got.body.token).toMatch(/^ofrn_[A-Za-z0-9_-]{43}$/);
    expect(got.body.runner).toEqual({ id: expect.any(String), workspaceId: ws, workspace: { id: ws, name: 'Acme' }, name: 'sam-server', kind: 'server' });
    // Once: the code is used up.
    await waited(codes.userCode);
    expect((await poll(codes.deviceCode)).body.error.code).toBe('expired_token');
    await sam.agent.get(`/v1/runner/device-codes/${codes.userCode}`).expect(404);

    // The token is a runner token for Sam's own server, and the server joined Sam's run order before the cloud.
    expect((await post('/v1/runner/heartbeat', { version: '0.4.0', agents: ['claude-code'], models: [], sandbox: true, sources: [], runs: [] }, got.body.token)).status).toBe(200);
    const row = (await t.db.query(`SELECT kind, personal_user_id, token_hash FROM runners WHERE id = $1`, [got.body.runner.id])).rows[0];
    expect(row).toMatchObject({ kind: 'server', personal_user_id: sam.userId });
    const order = (await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body as Json;
    expect(order.order.map((place: Json) => place.where)).toEqual([`server:${got.body.runner.id}`, 'cloud']);
    expect((await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body).toEqual([]);
    const me = (await (await fetch(`${t.url}/v1/runner/me`, { headers: { authorization: `Bearer ${got.body.token}` } })).json()) as Json;
    expect(me.runner).toMatchObject({ kind: 'server', person: { userId: sam.userId, name: 'Sam Taylor' }, version: '0.4.0' });

    // otterflo-runner logout: the token stops working, and the server leaves Sam's order.
    const out = await fetch(`${t.url}/v1/runner/me`, { method: 'DELETE', headers: { authorization: `Bearer ${got.body.token}` } });
    expect(out.status).toBe(204);
    expect((await fetch(`${t.url}/v1/runner/me`, { headers: { authorization: `Bearer ${got.body.token}` } })).status).toBe(401);
    expect((await post('/v1/runner/heartbeat', { version: '0.4.0', agents: [], models: [], sandbox: true, sources: [], runs: [] }, got.body.token)).status).toBe(401);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body.order as Json[]).map((place) => place.where)).toEqual(['cloud']);
  });

  it("serves the install script for this deployment's API", async () => {
    const res = await fetch(`${t.url}/install/runner`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/x-shellscript');
    const script = await res.text();
    expect(script.startsWith('#!/bin/sh')).toBe(true);
    expect(script).toContain('\nDEFAULT_API_URL="http://api.otterflo.test"\n');
    expect(script).not.toContain('DEFAULT_API_URL="https://api.otterflo.com"');
  });

  it('adds a team server for an owner, refuses a denied or expired code, and a server where personal ones are off', async () => {
    const team = (await ask({ ...SERVER, name: 'acme-build' })).body;
    await alex.agent.post(`/v1/runner/device-codes/${team.userCode}/approve`).send({ workspaceId: ws, kind: 'workspace', name: 'Acme build box' }).expect(204);
    const got = await poll(team.deviceCode);
    expect(got.body.runner).toMatchObject({ name: 'Acme build box', kind: 'workspace', workspace: { id: ws, name: 'Acme' } });
    // Who the token is, read only: it doesn't mark the runner online.
    const me = await fetch(`${t.url}/v1/runner/me`, { headers: { authorization: `Bearer ${got.body.token}` } });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      runner: { id: got.body.runner.id, name: 'Acme build box', kind: 'workspace', workspaceId: ws, workspace: { id: ws, name: 'Acme' }, person: null, version: null },
    });
    expect((await t.db.query(`SELECT last_seen_at FROM runners WHERE id = $1`, [got.body.runner.id])).rows[0].last_seen_at).toBeNull();
    expect((await fetch(`${t.url}/v1/runner/me`, { headers: { authorization: 'Bearer ofrn_not-a-token' } })).status).toBe(401);
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body as Json[]).map((runner) => runner.name)).toEqual(['Acme build box']);
    // The same name again is taken.
    const again = (await ask({ ...SERVER, name: 'acme-build' })).body;
    await alex.agent.post(`/v1/runner/device-codes/${again.userCode}/approve`).send({ workspaceId: ws, kind: 'workspace', name: 'acme build box' }).expect(409);

    const denied = (await ask()).body;
    await sam.agent.post(`/v1/runner/device-codes/${denied.userCode}/deny`).expect(204);
    expect((await poll(denied.deviceCode)).body.error.code).toBe('access_denied');

    const late = (await ask()).body;
    await t.db.query(`UPDATE runner_device_codes SET expires_at = now() - interval '1 second' WHERE user_code_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [late.userCode.replace('-', '')]);
    await sam.agent.get(`/v1/runner/device-codes/${late.userCode}`).expect(404);
    expect((await poll(late.deviceCode)).body.error.code).toBe('expired_token');
    expect((await poll('ofdc_not-a-real-code')).body.error.code).toBe('expired_token');

    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { server: false } }).expect(200);
    const off = (await ask()).body;
    expect((await sam.agent.post(`/v1/runner/device-codes/${off.userCode}/approve`).send({ workspaceId: ws, kind: 'server', name: 'sam-2' }).expect(403)).body.error.message).toBe(
      "Acme doesn't allow runs on personal servers.",
    );
    await alex.agent.patch(`/v1/workspaces/${ws}/run-locations`).send({ allow: { server: true } }).expect(200);
    // A workspace the person isn't in: 404, as everywhere.
    const other = await t.createWorkspace(alex.agent, 'Globex');
    await sam.agent.post(`/v1/runner/device-codes/${off.userCode}/approve`).send({ workspaceId: other.id, kind: 'server', name: 'sam-2' }).expect(404);
  });

  it('rate limits asking by address and trying codes by person', async () => {
    await freshLimits();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await ask()).status);
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
    const tries: number[] = [];
    for (const code of ['BBBB-BBBB', 'BBBB-BBBC', 'BBBB-BBBD', 'BBBB-BBBF', 'BBBB-BBBG', 'BBBB-BBBH']) {
      tries.push((await alex.agent.get(`/v1/runner/device-codes/${code}`)).status);
    }
    expect(tries).toEqual([404, 404, 404, 404, 404, 429]);
    // Junk that can't be a code isn't a try.
    await sam.agent.get(`/v1/runner/device-codes/not-a-code`).expect(404);
    await freshLimits();
  });
});
