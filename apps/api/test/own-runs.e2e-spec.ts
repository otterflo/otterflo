// What a person's own run did, with "Use my files" on and files others shared with them (contracts/chat-sharing.md,
// "My files"; contracts/person-shares.md, "Agents"). It reached those by its person's rights, so what it said, asked
// and changed stays theirs to read, wherever it is read and once the sharing has ended too. What somebody else brought
// into their chat stays as it was, and so does what every other reader sees. The test plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { privateRootId } from '../src/chats/lib/chat-files.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

interface SseEvent {
  event: string;
  data: Json;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.some((line) => line.startsWith('event: ')))
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { event: field('event'), data: JSON.parse(field('data')) };
    });
}

/** What a part says to its reader: its words, or what hides them. */
const wordsOf = (data: Json) => {
  if (data.hidden) return { hidden: data.sources ?? data.source };
  return data.text ?? data.content ?? data.title ?? data.message ?? data.summary ?? data.entries?.[0].content ?? data.approval?.sources ?? data.approval?.title ?? null;
};

describe("what a person's own run did, with files others shared with them (e2e)", () => {
  let t: TestApp;
  let ws: string;
  /** The owner: opens every team's folder. */
  let dana: Person;
  /** Members of General and Finance. */
  let alex: Person;
  let casey: Person;
  /** Members of General alone. */
  let sam: Person;
  let riley: Person;
  let finance: Json;
  /** Closes each stream a test left open. */
  const leaves: Array<() => Promise<void>> = [];

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string) => (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const run = async (person: Person, runId: string) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  /** What a run's agent said in its chat, as a person reads it there. */
  const answers = async (person: Person, chatId: string, runId: string) => (await messages(person, chatId)).filter((message) => message.role === 'assistant' && message.runId === runId).map(wordsOf);
  const status = (runId: string, wanted: string) =>
    eventually(async () => ((await t.db.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId])).rows[0].status === wanted ? true : undefined), 15_000);
  /** An ended run's events as a person reads them. */
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  /** A run's events as they come to a person. */
  const listens = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    let text = '';
    const [reader, decoder] = [res.body!.getReader(), new TextDecoder()];
    leaves.push(() => reader.cancel());
    void (async () => {
      for (let read = await reader.read(); !read.done; read = await reader.read()) text += decoder.decode(read.value, { stream: true });
    })().catch(() => undefined);
    // Whole events alone: the last one may still be on its way.
    return () => parseSse(text.slice(0, text.lastIndexOf('\n\n') + 1));
  };
  const key = async (person: Person): Promise<Person> => ({
    ...person,
    key: (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string,
  });
  const join = async (name: string) => {
    const person = { ...(await t.signUp(name)), key: '' };
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    // Everyone has files of their own.
    await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    return key(person);
  };
  const toFinance = (person: Person) => dana.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: person.userId }).expect(204);
  /** A person's new file in their own files, or in a team's folder. */
  const file = async (person: Person, name: string, team?: Json) => {
    const { token, myFilesRootId } = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body;
    const address = `${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${team?.rootId ?? myFilesRootId}&name=${name}`;
    const res = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'Soup.' });
    return { nodeId: ((await res.json()) as Json).node.id as string, rootId: (team?.rootId ?? myFilesRootId) as string };
  };
  /** A person's new file, shared with another. */
  const shared = async (person: Person, name: string, reader: Person) => {
    const made = await file(person, name);
    await person.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: made.nodeId, userId: reader.userId, level: 'view' }).expect(200);
    return made;
  };
  const newChat = async (person: Person, readers: Person[] = []) => {
    const chatId = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    if (readers.length) await person.agent.put(`/v1/chats/${chatId}/members`).send({ people: readers.map(({ userId }) => ({ userId, access: 'reply' })) }).expect(200);
    return chatId;
  };
  /** A person asks their agent in a chat, with "Use my files" on, and it is at work. */
  const asks = async (person: Person, chatId: string, content: string, sent: Json = {}) => {
    const runId = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo', myFiles: true }, ...sent }).expect(201)).body.runId as string;
    await contextOf(runId);
    await emit(runId, 'run.started');
    await status(runId, 'running');
    return runId;
  };
  const says = (runId: string, text: string) => emit(runId, 'message.completed', { text });
  const step = async (runId: string, tool: Json, title: string, input: Json, summary: string) => {
    const stepId = randomUUID();
    await emit(runId, 'step.started', { stepId, tool, title, input });
    await emit(runId, 'step.finished', { stepId, status: 'ok', summary });
  };
  const reads = (runId: string, path: string) => step(runId, { name: 'read_file', server: 'otterflo' }, `Read ${path.split('/').at(-1)}`, { path }, 'Version 1');
  /** A command counts as every folder it could reach: what others shared with the run's person, too. */
  const command = (runId: string, line: string) => step(runId, { name: 'bash', server: 'sandbox' }, `Run ${line}`, { command: line }, 'Exit 0');
  /** The run asks to save a file, and its person says no, with a reason. */
  const refused = async (person: Person, runId: string, path: string, message: string) => {
    const [id, title] = [randomUUID(), `Save ${path.split('/').at(-1)}`];
    await emit(runId, 'approval.requested', { approval: { id, tool: 'write_file', title, details: `Otterflo wants to save ${path}.`, input: { path } } });
    await status(runId, 'waiting_approval');
    await person.agent.post(`/v1/approvals/${id}`).send({ decision: 'deny', message }).expect(200);
    await status(runId, 'running');
  };
  const finish = async (runId: string, data: Json = {}) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [], ...data });
    await status(runId, 'finished');
  };
  const found = async (person: Person, chatId: string, words: string) =>
    ((await person.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent(words)}`).expect(200)).body.results as Json[]).filter((result) => result.chatId === chatId && result.messageId);

  beforeAll(async () => {
    t = await startTestApp();
    const owner = { ...(await t.signUp('Dana Brooks')), key: '' };
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    dana = await key(owner);
    finance = (await dana.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    [alex, casey, sam, riley] = [await join('Alex Morgan'), await join('Casey Reed'), await join('Sam Taylor'), await join('Riley Moore')];
    for (const person of [alex, casey]) await toFinance(person);
  });
  afterEach(async () => {
    for (const leave of leaves.splice(0)) await leave().catch(() => undefined);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('is all theirs to read in a chat of their own, before and after somebody shares a file with them', async () => {
    const read = async () => {
      const chatId = await newChat(sam);
      const runId = await asks(sam, chatId, 'What is in my notes?');
      await command(runId, 'ls');
      await says(runId, 'Two notes, both short.');
      await finish(runId, { summary: 'Two notes.' });
      return { answers: await answers(sam, chatId, runId), summary: (await run(sam, runId)).summary };
    };
    const whole = { answers: ['Two notes, both short.'], summary: 'Two notes.' };
    expect(await read()).toEqual(whole);
    // His agent never touches it.
    await shared(casey, 'recipes.md', sam);
    expect(await read()).toEqual(whole);
  });

  it('is all theirs to read wherever it shows, after the sharing ended too, and nobody else reads a word more', async () => {
    const menu = await shared(riley, 'menu.md', alex);
    const chatId = await newChat(alex, [casey, sam]);
    const runId = await asks(alex, chatId, 'What is for lunch?');
    const live = await listens(alex, runId);
    await reads(runId, '/Shared with you/menu.md');
    await command(runId, 'grep soup');
    await emit(runId, 'thought.delta', { text: 'Soup, then.' });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Order the soup', status: 'pending', priority: 'medium' }] });
    await refused(alex, runId, '/General/soup.md', 'No soup in there.');
    await says(runId, 'It is walrus soup today.');
    const words = [
      ['step.started', 'Read menu.md'],
      ['step.finished', 'Version 1'],
      ['step.started', 'Run grep soup'],
      ['step.finished', 'Exit 0'],
      ['thought.delta', 'Soup, then.'],
      ['plan.updated', 'Order the soup'],
      ['approval.requested', 'Save soup.md'],
      ['approval.resolved', 'No soup in there.'],
      ['message.completed', 'It is walrus soup today.'],
    ];
    const spoken = (all: SseEvent[]) => all.filter(({ event }) => words.some(([type]) => type === event)).map(({ event, data }) => [event, wordsOf(data)]);
    await eventually(async () => live().some(({ event }) => event === 'message.completed') || undefined);
    expect(spoken(live())).toEqual(words);
    const active = (await alex.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[];
    expect(active.find((each) => each.id === runId)).toMatchObject({ title: 'What is for lunch?', currentStep: 'Running grep soup' });
    await finish(runId, { summary: 'Walrus soup.', changedFiles: ['/General/lunch.md'] });
    await eventually(async () => (await found(alex, chatId, 'walrus')).length || undefined, 15_000);

    const read = async (person: Person) => {
      const { summary, changedFiles } = await run(person, runId);
      const ended = (await events(person, runId)).at(-1)!.data;
      return {
        events: spoken(await events(person, runId)),
        ended: [ended.summary, ended.changedFiles],
        run: [summary, changedFiles],
        chat: await answers(person, chatId, runId),
        search: (await found(person, chatId, 'walrus')).length,
      };
    };
    const whole = { events: words, ended: ['Walrus soup.', ['/General/lunch.md']], run: ['Walrus soup.', ['/General/lunch.md']], chat: ['It is walrus soup today.'], search: 1 };
    const others = await Promise.all([casey, sam].map(read));
    for (const seen of others) {
      expect(JSON.stringify({ ...seen, ended: seen.ended[0], run: seen.run[0] })).not.toMatch(/soup|menu/i);
      expect(seen).toMatchObject({ ended: [null, ['/General/lunch.md']], run: [null, ['/General/lunch.md']], chat: [{ hidden: expect.any(Array) }], search: 0 });
    }
    const same = async () => {
      expect(await read(alex)).toEqual(whole);
      expect(await Promise.all([casey, sam].map(read))).toEqual(others);
    };
    await same();
    // Riley takes the menu back, and later leaves the workspace.
    await riley.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${menu.nodeId}`).expect(200);
    await same();
    await dana.agent.delete(`/v1/workspaces/${ws}/members/${riley.userId}`).expect((res) => expect([200, 204]).toContain(res.status));
    expect(await read(alex)).toEqual(whole);
  });

  it('keeps from them what somebody else brought into their chat, as before', async () => {
    await shared(casey, 'team-lunch.md', alex);
    const diary = await file(casey, 'diary.md');
    const chatId = await newChat(alex, [casey]);
    const own = await asks(alex, chatId, 'Look around');
    await command(own, 'ls');
    // Casey writes to it while it works, with a file of her own. Her agent takes that up after it, for her.
    const sent = { content: 'What did I write?', delivery: 'follow_up', attachments: [{ nodeId: diary.nodeId }], agent: { id: 'otterflo', myFiles: true } };
    await casey.agent.post(`/v1/runs/${own}/messages`).send(sent).expect(201);
    await says(own, 'Nothing new here.');
    await finish(own);
    const hers = await eventually(async () => (await messages(casey, chatId)).find((message) => message.content === sent.content && message.runId)?.runId as string | undefined, 15_000);
    await contextOf(hers);
    await emit(hers, 'run.started');
    await status(hers, 'running');
    await reads(hers, '/Private/diary.md');
    await refused(casey, hers, '/General/walrus.md', 'Not the walrus.');
    await says(hers, 'You wrote of a walrus.');
    await finish(hers, { summary: 'A walrus.', changedFiles: ['/Private/diary.md'] });

    const theirs = { hidden: ["Casey Reed's files"] };
    expect(await answers(alex, chatId, own)).toEqual(['Nothing new here.']);
    expect(await answers(alex, chatId, hers)).toEqual([theirs]);
    expect((await messages(alex, chatId)).find((message) => message.content === sent.content)!.attachments).toEqual([{ hidden: true, name: "Casey Reed's files" }]);
    expect(await run(alex, hers)).toMatchObject({ summary: null, changedFiles: [] });
    const all = await events(alex, hers);
    expect(all.filter(({ event }) => event === 'message.completed' || event === 'approval.requested').map(({ data }) => wordsOf(data))).toEqual([theirs.hidden, theirs]);
    expect(JSON.stringify([all, await messages(alex, chatId)])).not.toMatch(/walrus|diary/i);
    expect(await answers(casey, chatId, hers)).toEqual(['You wrote of a walrus.']);
  });

  it('names the files it read and changed in what only they have to them, and to nobody else', async () => {
    const snacks = await shared(casey, 'snacks.md', alex);
    const chatId = await newChat(alex, [casey, sam]);
    const runId = await asks(alex, chatId, 'Plan the week');
    const [stepId, paths] = [randomUUID(), ['/Shared with you/snacks.md', '/Private/week.md']];
    const restored = { tool: 'restore_version', text: 'Restored week.md to version 2', path: '/Private/week.md', undo: null };
    await emit(runId, 'step.started', { stepId, tool: { name: 'bash', server: 'sandbox' }, title: 'Run cat', input: { command: 'cat' }, paths });
    await emit(runId, 'step.finished', { stepId, status: 'ok', summary: 'Exit 0', paths });
    await emit(runId, 'action.done', restored);
    await finish(runId, { changedFiles: ['/Private/week.md', '/General/lunch.md'], conflicts: ['/Private/list.md'] });
    const read = async (person: Person) => {
      const all = await events(person, runId);
      const [named, done, ended] = [all.filter(({ data }) => data.stepId === stepId), all.find(({ event }) => event === 'action.done')!.data, all.at(-1)!.data];
      const { changedFiles, conflicts } = await run(person, runId);
      return { steps: named.map(({ data }) => data.paths), done: done.text, ended: [ended.changedFiles, ended.conflicts], run: [changedFiles, conflicts] };
    };
    const saved = [['/Private/week.md', '/General/lunch.md'], ['/Private/list.md']];
    const whole = { steps: [paths, paths], done: restored.text, ended: saved, run: saved };
    expect(await read(alex)).toEqual(whole);
    const others = [['/General/lunch.md'], []];
    for (const person of [casey, sam]) expect(await read(person)).toEqual({ steps: [undefined, undefined], done: undefined, ended: others, run: others });
    await casey.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${snacks.nodeId}`).expect(200);
    expect(await read(alex)).toEqual(whole);
  });

  it("goes by the teams they are in for a team's folder: what their run used there is hidden once they left", async () => {
    await shared(casey, 'forecast.md', alex);
    // With Sam reading along, the run isn't told of Finance before it reads there.
    const chatId = await newChat(alex, [sam]);
    const runId = await asks(alex, chatId, 'Compare the two');
    await reads(runId, '/Shared with you/forecast.md');
    await says(runId, 'Hers says twelve.');
    await reads(runId, '/Finance/forecast.md');
    await says(runId, 'Ours says ten.');
    await finish(runId, { summary: 'Twelve, not ten.' });
    expect(await answers(alex, chatId, runId)).toEqual(['Hers says twelve.', 'Ours says ten.']);
    await dana.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${alex.userId}`).expect(204);
    expect(await answers(alex, chatId, runId)).toEqual(['Hers says twelve.', { hidden: ['Finance'] }]);
    expect((await run(alex, runId)).summary).toBeNull();
    await toFinance(alex);
  });

  it('takes in the answers to a search they opened as a chat, as long as the chats those quoted are on record', async () => {
    const chatId = await newChat(alex, [sam]);
    const quoted = [await newChat(alex), await newChat(casey)];
    // As the API stores them: no run said them, and each counts as a file of someone's own that it quoted.
    const opened = async (content: string, chats: string[]) =>
      t.db.query(`INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_user_id", "author_name", "source_roots", "source_chats") VALUES ($1, 'assistant', $2, '[]', $3, 'Alex Morgan', $4, $5)`, [
        chatId,
        content,
        alex.userId,
        [privateRootId()],
        chats,
      ]);
    await opened('From my own chat.', [quoted[0]!]);
    await opened("From Casey's, which I can't read any more.", quoted);
    await opened('From before chats were kept.', []);
    const read = async (person: Person) => (await messages(person, chatId)).map((message) => (message.hidden ? 'hidden' : message.content));
    expect(await read(alex)).toEqual(['From my own chat.', 'hidden', 'hidden']);
    expect(await read(sam)).toEqual(['hidden', 'hidden', 'hidden']);
  });

  it('goes on to their next run in a chat nobody else reads, and counts as used by it too', async () => {
    const pies = await shared(casey, 'pies.md', alex);
    /** What the next run in a chat is told was said before. That run has "Use my files" off, and answers. */
    const next = async (chatId: string) => {
      const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'And tomorrow?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const { history } = await contextOf(runId);
      await emit(runId, 'run.started');
      await says(runId, 'More of it.');
      await finish(runId, { summary: 'More of it.' });
      return { runId, told: (history as Json[]).map((message) => message.content) };
    };
    // An agent that says all it writes, and one that posts, whose summary goes on as well.
    for (const posts of [false, true]) {
      await dana.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: posts }).expect(200);
      const first = async (readers: Person[]) => {
        const chatId = await newChat(alex, readers);
        const runId = await asks(alex, chatId, 'What is on today?');
        await reads(runId, '/Shared with you/pies.md');
        if (posts) await emit(runId, 'post.created', { text: 'The walrus pie.', attachments: [], source: 'post' });
        else await says(runId, 'The walrus pie.');
        await finish(runId, { summary: 'Found the pie.', changedFiles: ['/General/week.md'] });
        return chatId;
      };
      const chatId = await first([]);
      const own = await next(chatId);
      const told = ['What is on today?', 'The walrus pie.', ...(posts ? [expect.stringContaining('Found the pie.')] : [])];
      expect(own.told).toEqual(told);
      // It may say it again, so whoever reads the chat from now on doesn't read what it said, either.
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      expect(await answers(alex, chatId, own.runId)).toEqual(['More of it.']);
      expect(await answers(sam, chatId, own.runId)).toEqual([{ hidden: expect.arrayContaining(["Alex Morgan's files", "Casey Reed's files"]) }]);
      expect((await run(sam, own.runId)).summary).toBeNull();
      // Where Sam reads along it is left out, as before, and what comes next is his to read.
      expect((await next(chatId)).told).toEqual(['What is on today?', 'And tomorrow?']);
      const others = await first([sam]);
      const later = await next(others);
      expect(later.told).toEqual(['What is on today?']);
      expect(await answers(sam, others, later.runId)).toEqual(['More of it.']);
    }
    // Also once Casey took the file back.
    await dana.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: null }).expect(200);
    const chatId = await newChat(alex);
    const before = await asks(alex, chatId, 'What is on today?');
    await command(before, 'ls');
    await says(before, 'The walrus pie.');
    await finish(before);
    await casey.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${pies.nodeId}`).expect(200);
    expect((await next(chatId)).told).toEqual(['What is on today?', 'The walrus pie.']);
  });

  it("finds a file's chats by what their own agent posted", async () => {
    await dana.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: true }).expect(200);
    const menu = await shared(casey, 'drinks.md', alex);
    const chatId = await newChat(alex, [sam]);
    const runId = await asks(alex, chatId, 'Show me the drinks');
    await emit(runId, 'post.created', { text: 'Here they are.', attachments: [menu], source: 'post' });
    await finish(runId);
    const chats = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/chats?file=${menu.nodeId}`).expect(200)).body as Json[]).map((chat) => chat.id);
    const posts = async (person: Person) => (await messages(person, chatId)).filter((message) => message.source === 'post').map((message) => [message.content, message.attachments]);
    expect([await posts(alex), await chats(alex)]).toEqual([[['Here they are.', [{ nodeId: menu.nodeId }]]], [chatId]]);
    expect([await posts(sam), await chats(sam)]).toEqual([[['', []]], []]);
    await casey.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${menu.nodeId}`).expect(200);
    expect(await chats(alex)).toEqual([chatId]);
    await dana.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: null }).expect(200);
  });

  it('leaves them the files they attached to their own message, too', async () => {
    const cakes = await shared(casey, 'cakes.md', alex);
    const chatId = await newChat(alex, [casey, sam]);
    const attached = async (person: Person) => (await messages(person, chatId)).map((message) => message.attachments);
    // Alex attaches the file Casey shared with him, and then Casey does.
    for (const person of [alex, casey]) await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Cake?', attachments: [{ nodeId: cakes.nodeId }] }).expect(201);
    const [seen, hidden] = [[{ nodeId: cakes.nodeId }], [{ hidden: true, name: "Casey Reed's files" }]];
    const read = async () => {
      expect(await attached(alex)).toEqual([seen, hidden]);
      expect(await attached(sam)).toEqual([hidden, hidden]);
      expect((await attached(casey))[0]).toEqual(seen);
    };
    await read();
    await casey.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${cakes.nodeId}`).expect(200);
    await read();
  });
});
