// Keeping generated files current (contracts/agents-anywhere.md, "Keeping them current"): each
// change that alters someone's files raises their generation, a burst sends one `agent-files`
// event per person on `GET /v1/me/events` (desktop sessions only), a reconnect that missed events
// is told to rebuild, and every module's touch point reaches the right people. The test plays the
// desktop app.
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
interface Frame {
  id: string | null;
  event: string | null;
  data: Json | null;
}

const INSTALLATION = '4242';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('agent files: keeping them current (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let samKey: string;
  let samApp: string;
  let marketing: Json;
  const streams: Array<() => void> = [];

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const desktopToken = async (person: Person, device: string) => {
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const granted = await person.agent.post('/v1/desktop/grants').set('X-Forwarded-For', '10.89.0.1').send({ challenge, device }).expect(201);
    const token = await request(t.url).post('/v1/desktop/token').set('User-Agent', 'Otterflo/0.4.0 (macOS)').set('X-Forwarded-For', '10.89.0.2').send({ code: granted.body.code, verifier }).expect(200);
    return token.body.token as string;
  };
  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  /** A person's events as the app reads them, collected as they come. */
  const open = async (token: string, lastEventId?: string) => {
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/me/events`, { headers: { ...bearer(token), ...(lastEventId ? { 'last-event-id': lastEventId } : {}) }, signal: controller.signal });
    const frames: Frame[] = [];
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buffer += decoder.decode(value, { stream: true });
            for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
              const lines = buffer.slice(0, at).split('\n').filter((line) => line && !line.startsWith(':'));
              buffer = buffer.slice(at + 2);
              if (!lines.length) continue;
              const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
              const data = field('data');
              frames.push({ id: field('id'), event: field('event'), data: data ? JSON.parse(data) : null });
            }
          }
        } catch {
          // Aborted.
        }
      })();
    }
    const close = () => controller.abort();
    streams.push(close);
    return { res, frames, close, events: () => frames.filter((frame) => frame.event) };
  };
  const generationOf = async (person: Person) => Number((await t.redis.get(`otterflo:agent-files:gen:${ws}:${person.userId}`)) ?? 0);
  /** Whose generation a change raises. */
  const touches = async (change: () => Promise<unknown>) => {
    const people = [alex, sam, dana];
    const before = await Promise.all(people.map(generationOf));
    await change();
    const after = await Promise.all(people.map(generationOf));
    return people.filter((_, i) => after[i]! > before[i]!).map((person) => person.userId);
  };
  const names = (...people: Person[]) => people.map((person) => person.userId);

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', IMAP_PLUGIN: 'fake', OTTERFLO_CLOUD: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    samKey = (await sam.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    samApp = await desktopToken(sam, "Sam's Mac");
  });
  afterAll(async () => {
    for (const close of streams) close();
    await t?.close();
  });

  it('serves the event stream to desktop sessions only', async () => {
    await sam.agent.get('/v1/me/events').expect(403);
    const key = await request(t.url).get('/v1/me/events').set(bearer(samKey)).expect(403);
    expect(key.body.error.code).toBe('forbidden');
    await request(t.url).get('/v1/me/events').expect(401);
    const stream = await open(samApp);
    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    // It starts with the person's last event number, and no event.
    await eventually(async () => (stream.frames.length ? true : undefined));
    expect(stream.frames[0]).toMatchObject({ id: expect.stringMatching(/^\d+$/), event: null });
    stream.close();
  });

  it('sends one agent-files event per burst of changes, with the generation the files have', async () => {
    // What the setup changed has gone out first.
    await sleep(2_500);
    const stream = await open(samApp);
    await eventually(async () => (stream.frames.length ? true : undefined));
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'allowed', personal: true }).expect(200);
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'restore_version', rule: 'allowed', personal: true }).expect(200);
    await sam.agent.delete(`/v1/workspaces/${ws}/tool-rules/restore_version?personal=true`).expect(204);
    const event = await eventually(async () => stream.events()[0], 8_000);
    expect(event).toMatchObject({ event: 'agent-files', id: expect.stringMatching(/^\d+$/), data: { workspaceId: ws, reasons: ['tool_rules'] } });
    const files = (await request(t.url).get(`/v1/workspaces/${ws}/agent-files`).set(bearer(samApp)).expect(200)).body;
    expect(event.data!.generation).toBe(files.generation);
    await sleep(2_500);
    expect(stream.events()).toHaveLength(1);
    stream.close();
  });

  it('tells a reconnect that missed events to rebuild every workspace once, and one that missed nothing nothing', async () => {
    const first = await open(samApp);
    await eventually(async () => (first.frames.length ? true : undefined));
    const lastSeen = first.frames[0]!.id!;
    first.close();
    // Sam's Mac is away while something changes.
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'accept_edits' }).expect(200);
    await sleep(2_600);
    const back = await open(samApp, lastSeen);
    const missed = await eventually(async () => back.events()[0], 5_000);
    expect(missed).toMatchObject({ event: 'agent-files', data: { workspaceId: ws, reasons: ['missed'], generation: expect.any(Number) } });
    expect(missed.id).toBe(back.frames[0]!.id);
    const current = back.frames[0]!.id!;
    back.close();

    const again = await open(samApp, current);
    await eventually(async () => (again.frames.length ? true : undefined));
    await sleep(300);
    expect(again.events()).toEqual([]);
    again.close();
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: null }).expect(200);
  });

  it('touches the person whose role, team or own rules change, and everyone for workspace-wide changes', async () => {
    expect(await touches(() => alex.agent.patch(`/v1/workspaces/${ws}/members/${dana.userId}`).send({ role: 'admin' }).expect(200))).toEqual(names(dana));
    await alex.agent.patch(`/v1/workspaces/${ws}/members/${dana.userId}`).send({ role: 'member' }).expect(200);
    expect(await touches(() => alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: dana.userId }).expect(204))).toEqual(names(dana));
    expect(await touches(() => alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${dana.userId}`).expect(204))).toEqual(names(dana));
    // A team's change: its members, and the owners and admins, who open every folder.
    expect(await touches(() => alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ color: 'indigo' }).expect(200))).toEqual(names(alex, sam));
    expect(await touches(() => alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Support', color: 'orange' }).expect(201))).toEqual(names(alex));
    expect(await touches(() => sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'query_source', rule: 'allowed', personal: true }).expect(200))).toEqual(names(sam));
    expect(await touches(() => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'query_source', rule: 'ask' }).expect(200))).toEqual(names(alex, sam, dana));
    expect(await touches(() => alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'full_access' }).expect(200))).toEqual(names(alex, sam, dana));
    const secret = { name: 'STRIPE_TEST_KEY', value: 'sk_test_51AcmeExample0123456789', scope: { kind: 'workspace' }, uses: ['tasks_that_change_it'] };
    let secretId = '';
    expect(await touches(async () => (secretId = (await alex.agent.post(`/v1/workspaces/${ws}/secrets`).send(secret).expect(201)).body.id))).toEqual(names(alex, sam, dana));
    expect(await touches(() => alex.agent.patch(`/v1/workspaces/${ws}/secrets/${secretId}`).send({ uses: ['chats'] }).expect(200))).toEqual(names(alex, sam, dana));
    expect(await touches(() => alex.agent.delete(`/v1/workspaces/${ws}/secrets/${secretId}`).expect(204))).toEqual(names(alex, sam, dana));
  });

  it("touches who can query a database when it is added, moved, given audiences or removed", async () => {
    const connection = { host: 'db.acme.example', database: 'acme', user: 'reader' };
    let sourceId = '';
    expect(
      await touches(async () => (sourceId = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/databases`).send({ name: 'Leads', kind: 'postgres', teamId: marketing.id, connection }).expect(201)).body.id)),
    ).toEqual(names(alex, sam));
    expect(await touches(() => alex.agent.put(`/v1/plugins/databases/${sourceId}/audiences`).send({ audiences: [{ name: 'Marketing', teamIds: [marketing.id] }] }).expect(200))).toEqual(names(alex, sam));
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    // Moved to General: both folders' people, which is everyone.
    expect(await touches(() => alex.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ teamId: general.id }).expect(200))).toEqual(names(alex, sam, dana));
    expect(await touches(() => alex.agent.delete(`/v1/plugins/databases/${sourceId}`).expect(204))).toEqual(names(alex, sam, dana));
  });

  it('touches the account\'s person when their own mailbox connects, connects again, changes or goes', async () => {
    const form = { owner: 'me', email: 'sam@acme.example', password: 'correct-app-password', imap: { host: 'imap.acme.example', port: 993, security: 'tls' } };
    let account: Json = {};
    expect(await touches(async () => (account = (await sam.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send(form).expect(201)).body))).toEqual(names(sam));
    // The same mailbox again: connected again, not added twice.
    expect(await touches(() => sam.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send(form).expect(201))).toEqual(names(sam));
    expect(await touches(() => sam.agent.patch(`/v1/plugins/accounts/${account.id}`).send({ rules: { send: 'off' } }).expect(200))).toEqual(names(sam));
    expect(await touches(() => sam.agent.delete(`/v1/plugins/accounts/${account.id}`).expect(200))).toEqual(names(sam));
  });

  it('touches who can open a team folder when a repo is mounted or unmounted there', async () => {
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/site', { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    expect(
      await touches(() => alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302)),
    ).toEqual(names(alex, sam, dana));
    let mountId = '';
    expect(await touches(async () => (mountId = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/site', path: '/Marketing/site' }).expect(201)).body.id))).toEqual(
      names(alex, sam),
    );
    const files = (await request(t.url).get(`/v1/workspaces/${ws}/agent-files`).set(bearer(samApp)).expect(200)).body;
    expect(files.files[0].content).toContain('- Repos: /Marketing/site · acme/site (main). Push with your own git; pull requests through open_pull_request (asks first)');
    expect(await touches(() => alex.agent.delete(`/v1/plugins/repos/${mountId}`).expect(204))).toEqual(names(alex, sam));
  });

  it("touches a team's people when its folder's top AGENTS.md changes", async () => {
    const before = await generationOf(sam);
    const danaBefore = await generationOf(dana);
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${marketing.rootId}&name=AGENTS.md`, {
      method: 'POST',
      headers: { ...bearer(token), 'content-type': 'text/markdown' },
      body: '# Marketing\n\nWrite for people, not search engines.\n',
    });
    expect(res.status).toBeLessThan(300);
    await eventually(async () => ((await generationOf(sam)) > before ? true : undefined), 10_000);
    expect(await generationOf(dana)).toBe(danaBefore);
  });

  it("touches the person who leaves, whose app then stops the folder", async () => {
    const stream = await open(samApp);
    await eventually(async () => (stream.frames.length ? true : undefined));
    expect(await touches(() => alex.agent.delete(`/v1/workspaces/${ws}/members/${sam.userId}`).expect(204))).toEqual(names(sam));
    const event = await eventually(async () => stream.events().find((frame) => frame.data?.reasons?.includes('member_removed')), 8_000);
    expect(event.data).toMatchObject({ workspaceId: ws });
    await request(t.url).get(`/v1/workspaces/${ws}/agent-files`).set(bearer(samApp)).expect(404);
    stream.close();
  });
});
