// `chat.messages.updated` on `GET /v1/me/events` (contracts/agents-anywhere.md, "Keeping them
// current"): someone wrote in a chat that has other people. It goes to the people of the chat, on
// the streams that asked for it (`only=chats`), with no words in it. The app on a person's Mac and
// a web app from before it hear what they always did.
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

interface Frame {
  id: string | null;
  event: string | null;
  data: Json | null;
  at: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** An event for one chat goes out at most this often. */
const EVERY_MS = 1_000;

describe('someone wrote in a chat (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  /** Owner of the workspace, and of most chats here. */
  let alex: Person;
  let sam: Person;
  let dana: Person;
  /** In the workspace, and in none of these chats. */
  let casey: Person;
  const cookies = new Map<Person, string>();
  const streams: Array<() => void> = [];

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const cookieOf = async (person: Person) => {
    const known = cookies.get(person);
    if (known) return known;
    const signIn = await fetch(`${t.url}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:4301' }, body: JSON.stringify({ email: person.email, password: PASSWORD }) });
    const cookie = signIn.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    cookies.set(person, cookie);
    return cookie;
  };
  /** Sign-in on a person's Mac, as the app does it. */
  const macOf = async (person: Person) => {
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const granted = await person.agent.post('/v1/desktop/grants').set('X-Forwarded-For', '10.89.0.3').send({ challenge, device: 'A Mac' }).expect(201);
    const token = await request(t.url).post('/v1/desktop/token').set('User-Agent', 'Otterflo/0.33.0 (macOS)').set('X-Forwarded-For', '10.89.0.4').send({ code: granted.body.code, verifier }).expect(200);
    return token.body.token as string;
  };
  /** A stream of someone's events, collected as they come, once it has said where it starts. */
  const open = async (headers: Record<string, string>, query = '') => {
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/me/events${query}`, { headers, signal: controller.signal });
    expect(res.status, query).toBe(200);
    const frames: Frame[] = [];
    const reader = res.body!.getReader();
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
            frames.push({ id: field('id'), event: field('event'), data: data ? JSON.parse(data) : null, at: Date.now() });
          }
        }
      } catch {
        // Closed.
      }
    })();
    const close = () => controller.abort();
    streams.push(close);
    await eventually(async () => (frames.length ? true : undefined));
    return { frames, close, last: frames[0]!.id!, events: () => frames.filter((frame) => frame.event) };
  };
  const browser = async (person: Person, only = 'github,chats') => open({ cookie: await cookieOf(person) }, `?only=${only}`);

  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const share = (owner: Person, chatId: string, access: 'view' | 'reply', ...people: Person[]) =>
    owner.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map((person) => ({ userId: person.userId, access })) }).expect(200);
  /** A message no agent answers. */
  const say = async (person: Person, chatId: string, content: string) => (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content }).expect(201)).body as Json;
  const wrote = (chatId: string) => ({ id: null, event: 'chat.messages.updated', data: { workspaceId: ws, chatId }, at: expect.any(Number) });
  /** What a stream heard about a chat; the branch it worked on has events of its own. */
  const heard = (stream: { events: () => Frame[] }, chatId: string) => stream.events().filter((frame) => frame.event === 'chat.messages.updated' && frame.data?.chatId === chatId);
  const hears = (stream: { events: () => Frame[] }, chatId: string, times: number) => eventually(async () => (heard(stream, chatId).length >= times ? true : undefined), 5_000);

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    [sam, dana, casey] = [await t.signUp('Sam Taylor'), await t.signUp('Dana Brooks'), await t.signUp('Casey Reed')];
    for (const person of [sam, dana, casey]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api']);
    // Only messages that name an agent start one.
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ defaultAgent: null }).expect(200);
  });
  afterAll(async () => {
    for (const close of streams) close();
    await work?.stop();
    await t?.close();
  });

  it('is asked for by name, and any other name is refused', async () => {
    const [cookie, mac] = [await cookieOf(sam), await macOf(sam)];
    const status = async (headers: Record<string, string>, query: string) => {
      const controller = new AbortController();
      const res = await fetch(`${t.url}/v1/me/events${query}`, { headers, signal: controller.signal });
      const answer = res.status === 200 ? 200 : [res.status, ((await res.json()) as Json).error.code];
      controller.abort();
      return answer;
    };
    for (const only of ['github', 'chats', 'github,chats', 'chats,github', 'github,%20chats']) {
      for (const headers of [{ cookie }, bearer(mac)]) expect(await status(headers, `?only=${only}`), only).toBe(200);
    }
    for (const query of ['?only=tasks', '?only=github,tasks', '?only=github,', '?only=GitHub', '?only=github&only=chats']) {
      for (const headers of [{ cookie }, bearer(mac)]) expect(await status(headers, query), query).toEqual([403, 'forbidden']);
    }
    // Without a name: the app's own stream, which a browser never gets.
    for (const query of ['', '?only=']) {
      expect(await status({ cookie }, query)).toEqual([403, 'forbidden']);
      expect(await status(bearer(mac), query)).toBe(200);
    }
    const key = (await sam.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    expect(await status(bearer(key), '?only=chats')).toEqual([403, 'forbidden']);
    expect(await status({}, '?only=chats')).toEqual([401, 'unauthorized']);
  });

  it('reaches everyone in the chat and nobody else, with no words in it', async () => {
    const chatId = await newChat(alex, 'Spring launch');
    await share(alex, chatId, 'reply', sam);
    await share(alex, chatId, 'view', dana);
    const [toAlex, toSam, toDana, toCasey] = [await browser(alex), await browser(sam, 'chats'), await browser(dana), await browser(casey)];
    // Its sender too: they may have it open elsewhere.
    await say(sam, chatId, 'Could we move the launch up?');
    for (const stream of [toAlex, toSam, toDana]) await hears(stream, chatId, 1);
    await sleep(300);
    for (const stream of [toAlex, toSam, toDana]) expect(stream.events()).toEqual([wrote(chatId)]);
    expect(toCasey.events()).toEqual([]);

    // Taken out a moment ago: that person hears nothing of what comes after.
    await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    await say(alex, chatId, 'Only for the two of us');
    for (const stream of [toAlex, toDana]) await hears(stream, chatId, 2);
    await sleep(300);
    expect(toSam.events()).toHaveLength(1);
    expect(toCasey.events()).toEqual([]);

    // The words are read as ever, by who may read them.
    expect(((await dana.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).map((message) => message.content)).toEqual(['Could we move the launch up?', 'Only for the two of us']);
    await sam.agent.get(`/v1/chats/${chatId}/messages`).expect(403);

    // Sent with a person's API key: a message like any other.
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Nightly script' }).expect(201)).body.key as string;
    await request(t.url).post(`/v1/chats/${chatId}/messages`).set(bearer(key)).send({ content: 'The build is green' }).expect(201);
    for (const stream of [toAlex, toDana]) await hears(stream, chatId, 3);
    expect(toSam.events()).toHaveLength(1);
    expect(toCasey.events()).toEqual([]);
  });

  it('is never about a chat nobody else is in', async () => {
    const alone = await newChat(alex, 'Just me');
    const both = await newChat(alex, 'Sam and me');
    await share(alex, both, 'view', sam);
    const stream = await browser(alex);
    await say(alex, alone, 'Note to self');
    await say(alex, both, 'Hello Sam');
    await hears(stream, both, 1);
    // Someone is let in, and out again.
    await share(alex, alone, 'view', sam);
    await alex.agent.delete(`/v1/chats/${alone}/members/${sam.userId}`).expect(204);
    await say(alex, alone, 'Still a note to self');
    await sleep(EVERY_MS + 300);
    expect(stream.events()).toEqual([wrote(both)]);
  });

  it("leaves out a chat's creator who left the workspace", async () => {
    const jordan = await t.signUp('Jordan Hayes');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, jordan.userId]);
    const chatId = await newChat(jordan, 'Handover');
    await share(jordan, chatId, 'reply', dana);
    const [toJordan, toDana] = [await browser(jordan), await browser(dana)];
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${jordan.userId}`).expect(204);
    await say(dana, chatId, 'Taking it from here');
    await hears(toDana, chatId, 1);
    await sleep(300);
    expect(toJordan.events()).toEqual([]);
  });

  it('comes for a message to an agent at work, one taken back and an ask to fix, never for what an agent says', async () => {
    const chatId = await newChat(alex, 'Rate limits');
    await share(alex, chatId, 'view', dana);
    const stream = await browser(dana);
    const run = await work.ask(alex, chatId, 'Add a Retry-After header');
    await hears(stream, chatId, 1);
    // Each step after the last event's second, so each has one of its own.
    const next = async (times: number, step: () => Promise<unknown>) => {
      await sleep(EVERY_MS + 100);
      expect(heard(stream, chatId)).toHaveLength(times - 1);
      await step();
      await hears(stream, chatId, times);
    };
    let waiting: Json = {};
    await next(2, async () => (waiting = (await alex.agent.post(`/v1/runs/${run}/messages`).send({ content: 'And a test for it', delivery: 'follow_up' }).expect(201)).body));
    await next(3, () => alex.agent.delete(`/v1/chats/${chatId}/messages/${waiting.id}`).expect(204));
    const api = await work.mount('acme/api', '/General/api');
    await work.say(run, 'It is in.');
    await work.end(run);
    let following = '';
    await next(4, async () => (following = await work.ask(alex, chatId, 'Push it')));
    const branch = await work.branch(following, api);
    await work.end(following);
    const { ConversationAskService } = await import('../src/github/services/conversation-ask.service.js');
    const branchId = (await t.db.query(`SELECT id FROM github_task_branches WHERE chat_id = $1 AND branch = $2`, [chatId, branch])).rows[0].id as string;
    const person = { userId: alex.userId, name: 'Alex Morgan', apiKey: null };
    await next(5, async () => expect(await t.app.get(ConversationAskService).ask({ branchId, person, kind: 'check_failed', text: 'Fix the failing check "lint" on #212 and push.', data: null })).toMatchObject({ delivered: 'new_run' }));
    expect(heard(stream, chatId)).toEqual(Array.from({ length: 5 }, () => wrote(chatId)));
  });

  it('comes at most once a second for one chat, and after its last message', async () => {
    const [busy, quiet] = [await newChat(alex, 'Busy'), await newChat(alex, 'Quiet')];
    for (const chatId of [busy, quiet]) await share(alex, chatId, 'view', sam);
    const stream = await browser(sam);
    const started = Date.now();
    for (let n = 1; n <= 20; n += 1) await say(alex, busy, `Message ${n}`);
    const saved = Date.now();
    // Another chat doesn't wait for this one.
    await say(alex, quiet, 'Hello');
    await hears(stream, quiet, 1);
    await eventually(async () => (heard(stream, busy).at(-1)!.at >= saved ? true : undefined));
    await sleep(EVERY_MS + 300);
    const times = heard(stream, busy).map((frame) => frame.at);
    expect(times.length).toBeGreaterThanOrEqual(2);
    expect(times.length).toBeLessThanOrEqual(2 + Math.ceil((saved - started) / EVERY_MS));
    expect(heard(stream, quiet)).toHaveLength(1);
  });

  it("leaves the app on a person's Mac and an older web app as they were", async () => {
    const chatId = await newChat(alex, 'Quarter plan');
    await share(alex, chatId, 'reply', sam);
    // What the setup changed for Sam's Mac has gone out.
    await sleep(2_500);
    const token = await macOf(sam);
    const [mac, older, asked] = [await open(bearer(token)), await browser(sam, 'github'), await open(bearer(token), '?only=chats')];
    await say(alex, chatId, 'Where are we?');
    await hears(asked, chatId, 1);
    await sleep(300);
    expect(mac.events()).toEqual([]);
    expect(older.events()).toEqual([]);
    mac.close();
    // It reconnects after more was said while it was away: nothing missed, so nothing to rebuild.
    await say(alex, chatId, 'Anyone?');
    await hears(asked, chatId, 2);
    const back = await open({ ...bearer(token), 'last-event-id': mac.last });
    await sleep(300);
    expect(back.last).toBe(mac.last);
    expect(back.events()).toEqual([]);
  });
});
