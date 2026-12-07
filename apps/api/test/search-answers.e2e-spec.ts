// Search answers (contracts/search.md, "Answers"; contracts/spend.md, "Search answers"): the
// answer streamed from what the asker can open, never a folder or a hidden part they can't;
// refusals before the stream; the cost held and charged through the ledger; cancel by closing
// the stream, which stops the model call; follow-ups and Open as chat. The model is a scripted
// server here (Chat Completions), so no model is ever called.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Frame = { event: string; data: Json };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

/** A scripted Chat Completions server: answers every call the same way, and keeps what it was asked. */
function scriptedModel() {
  const calls: Array<{ prompt: string; closed: boolean }> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Json;
      const prompt = (body.messages as Json[]).map((message) => message.content).join('\n---\n');
      const call = { prompt, closed: false };
      calls.push(call);
      res.on('close', () => (call.closed = true));
      if (prompt.includes('refused please')) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Incorrect API key provided.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: Json | null, usage?: Json) =>
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', choices: delta ? [{ index: 0, delta }] : [], ...(usage ? { usage } : {}) })}\n\n`);
      chunk({ role: 'assistant', content: 'It launches soon ' });
      // A slow answer: one word, then nothing until the caller goes away.
      if (prompt.includes('slowly')) return;
      chunk({ content: '[1], as planned [2][9].' });
      chunk(null, { prompt_tokens: 1000, completion_tokens: 20, total_tokens: 1020 });
      res.end('data: [DONE]\n\n');
    });
  });
  return { server, calls };
}

/** Server-sent events, as frames. */
function framesOf(text: string): Frame[] {
  return text
    .split(/\n\n/)
    .map((block) => {
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      return event && data ? { event, data: JSON.parse(data) as Json } : null;
    })
    .filter((frame): frame is Frame => frame !== null);
}

describe('search answers (e2e)', () => {
  let t: TestApp;
  let model: ReturnType<typeof scriptedModel>;
  let ws: string;
  let storageUrl: string;
  /** Owner: every folder. */
  let alex: Person;
  /** Member of General and Marketing, not Finance. */
  let sam: Person;
  let finance: Json;
  let marketing: Json;
  let general: Json;
  let chatId: string;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const upload = async (parentId: string, name: string, content: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${storageUrl}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: content,
    });
    expect(res.status).toBe(201);
  };
  const search = async (person: Person, q: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent(q)}`).expect(200)).body as Json;
  const finds = (person: Person, q: string, path: string) =>
    eventually(async () => ((await search(person, q)).results.some((result: Json) => result.path === path || result.title === path) ? true : undefined), 15_000);
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const runStatus = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status as string;

  /** Asks as `person` with their key; answers the response, and its frames when it streamed. */
  const ask = async (person: Person, body: Json, workspaceId = ws) => {
    const res = await fetch(`${t.url}/v1/workspaces/${workspaceId}/search/answers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${person.key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, type: res.headers.get('content-type') ?? '', frames: res.ok ? framesOf(text) : [], error: res.ok ? null : (JSON.parse(text) as Json).error };
  };
  const answerRow = async (answerId: string) => (await t.db.query(`SELECT * FROM search_answers WHERE id = $1`, [answerId])).rows[0] as Json;

  beforeAll(async () => {
    model = scriptedModel();
    await new Promise<void>((resolve) => model.server.listen(0, '127.0.0.1', resolve));
    const modelUrl = `http://127.0.0.1:${(model.server.address() as AddressInfo).port}/v1`;

    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);

    // The workspace's own model: the scripted server, priced so its answers cost money.
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai-compatible', baseUrl: modelUrl, models: ['scripted'] }).expect(201);
    await alex.agent.put(`/v1/workspaces/${ws}/model-prices`).send({ provider: 'openai-compatible', model: 'scripted', inputUsdPerMTok: 10, outputUsdPerMTok: 20 }).expect(200);

    await upload(general.rootId, 'fernway.md', '# Fernway\nFernway is a **hiking app** for trail lovers.');
    await upload(finance.rootId, 'launch.md', '---\nowner: alex\n---\nFernway launches on Dec 25. The Zephyr acquisition closes the same week.');
    await upload(marketing.rootId, 'campaign.md', 'The Fernway launch campaign starts in December, with emails and ads.');

    // A chat shared with Sam whose agent read a Finance file before it answered: hidden from Sam.
    chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch review' }).expect(201)).body.id;
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'How is the Fernway launch going?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runStatus(runId)) === 'running' ? true : undefined));
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read launch.md', input: { path: '/Finance/launch.md' } });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'The Fernway launch is on track; the Quokka partnership signs on launch day.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runStatus(runId)) === 'finished' ? true : undefined));

    await finds(alex, 'zephyr', '/Finance/launch.md');
    await finds(alex, 'campaign', '/Marketing/campaign.md');
    await finds(alex, 'hiking', '/General/fernway.md');
    await eventually(async () => ((await search(alex, 'quokka')).results.length ? true : undefined), 15_000);
  });
  afterAll(async () => {
    await t?.close();
    await new Promise<void>((resolve) => model?.server.close(() => resolve()));
  });

  it('answers from what the asker can open, citing its sources, and charges it', async () => {
    const asked = model.calls.length;
    const { status, type, frames } = await ask(alex, { q: 'When does Fernway launch?' });
    expect(status).toBe(200);
    expect(type).toContain('text/event-stream');
    expect(frames.map((frame) => frame.event)).toEqual(['answer.started', 'answer.delta', 'answer.delta', 'answer.completed']);

    const started = frames[0]!.data;
    expect(started.model).toEqual({ provider: 'openai-compatible', id: 'scripted' });
    const paths = (started.sources as Json[]).map((source) => source.path ?? source.title);
    expect(paths).toEqual(expect.arrayContaining(['/Finance/launch.md', '/Marketing/campaign.md', '/General/fernway.md', 'Launch review']));
    const launch = (started.sources as Json[]).find((source) => source.path === '/Finance/launch.md')!;
    // Readable: no front matter, no Markdown, and an address to open it at.
    expect(launch).toMatchObject({ kind: 'file', title: 'launch.md', teamId: finance.id, passage: 'Fernway launches on Dec 25. The Zephyr acquisition closes the same week.' });
    expect(launch.url).toMatch(/\/w\/acme[^/]*\/files\/launch-/);
    expect(launch.rootId).toBeUndefined();

    const completed = frames.at(-1)!.data;
    expect(completed.answerId).toBe(started.answerId);
    // [9] has no source, so it is gone; [1] and [2] stay.
    expect(completed.text).toBe('It launches soon [1], as planned [2].');
    expect(completed.citations).toEqual([1, 2]);
    // 1,000 tokens in at $10 and 20 out at $20 per million.
    expect(completed.usage).toEqual({ inputTokens: 1000, outputTokens: 20, costCents: 1.04 });

    // The model read the Finance file Alex can open, and the question.
    expect(model.calls.length).toBe(asked + 1);
    expect(model.calls.at(-1)!.prompt).toContain('Zephyr acquisition');
    expect(model.calls.at(-1)!.prompt).toContain('Question: When does Fernway launch?');

    const row = await answerRow(started.answerId);
    expect(row).toMatchObject({ status: 'finished', user_id: alex.userId, input_tokens: 1000, output_tokens: 20, held_cents: '0.0000', spent_cents: '1.0400', cost_cents: '1.0400' });
    expect(row.settled_at).not.toBeNull();
    const usage = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
    expect(usage.answers).toMatchObject({ count: 1, costCents: 1.04, heldCents: 0, inputTokens: 1000, outputTokens: 20 });
    expect(usage.totals.costCents).toBeGreaterThanOrEqual(1.04);
    const ledger = (await t.db.query(`SELECT spent_cents, held_cents FROM spend_totals WHERE workspace_id = $1 AND scope = 'person' AND subject_id = $2`, [ws, alex.userId])).rows[0] as Json;
    expect(ledger).toEqual({ spent_cents: '1.0400', held_cents: '0.0000' });
  });

  it("never reads for a member what they can't open: a folder, or a shared chat's hidden part", async () => {
    const { status, frames } = await ask(sam, { q: 'When does Fernway launch?' });
    expect(status).toBe(200);
    const started = frames[0]!.data;
    const sources = started.sources as Json[];
    expect(sources.map((source) => source.path ?? source.title).sort()).toEqual(['/General/fernway.md', '/Marketing/campaign.md', 'Launch review'].sort());
    // The chat counts by Sam's own message only: the agent's answer that read Finance is hidden from him.
    const chat = sources.find((source) => source.kind === 'chat')!;
    expect(['How is the Fernway launch going?', 'Launch review']).toContain(chat.passage);
    const everything = JSON.stringify(frames);
    expect(everything).not.toMatch(/Zephyr|Quokka|Dec 25|launch\.md/);
    const prompt = model.calls.at(-1)!.prompt;
    expect(prompt).not.toMatch(/Zephyr|Quokka|Dec 25/);
    expect(prompt).toContain('Fernway launch campaign');

    // A team Sam can't open is refused, as search refuses it; one he can narrows the sources.
    expect((await ask(sam, { q: 'When does Fernway launch?', team: finance.id })).error.code).toBe('forbidden');
    const narrowed = await ask(sam, { q: 'When does Fernway launch?', team: marketing.id });
    expect((narrowed.frames[0]!.data.sources as Json[]).map((source) => source.path)).toEqual(['/Marketing/campaign.md']);
  });

  it('stops the model call and settles when the asker closes the stream', async () => {
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/workspaces/${ws}/search/answers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${alex.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'When does Fernway launch, slowly?' }),
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let seen = '';
    while (!seen.includes('answer.delta')) seen += new TextDecoder().decode((await reader.read()).value);
    const answerId = framesOf(seen).find((frame) => frame.event === 'answer.started')!.data.answerId as string;
    const call = model.calls.at(-1)!;
    expect(call.closed).toBe(false);
    controller.abort();

    // The API hangs up on the model at once, and charges the cut-short call its worst case.
    await eventually(async () => (call.closed ? true : undefined));
    const row = await eventually(async () => {
      const found = await answerRow(answerId);
      return found.settled_at ? found : undefined;
    });
    expect(row.status).toBe('canceled');
    expect(Number(row.held_cents)).toBe(0);
    expect(Number(row.spent_cents)).toBe(Number(row.worst_cents));
    expect(Number(row.worst_cents)).toBeGreaterThan(0);
  });

  it('refuses before the stream: a spent budget, no model, a provider’s refusal after it', async () => {
    // Sam's own budget for the month, with nothing left.
    await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'person', userId: sam.userId, limitCents: 1 }).expect(200);
    const month = `${new Date().toISOString().slice(0, 7)}-01`;
    await t.db.query(
      `INSERT INTO spend_totals (workspace_id, month, scope, subject_id, spent_cents, held_cents) VALUES ($1, $2, 'person', $3, 1, 0)
       ON CONFLICT (workspace_id, month, scope, subject_id) DO UPDATE SET spent_cents = 1`,
      [ws, month, sam.userId],
    );
    const spent = await ask(sam, { q: 'When does Fernway launch?' });
    expect(spent.status).toBe(403);
    expect(spent.error).toMatchObject({ code: 'budget_spent', budget: { scope: 'person', userId: sam.userId } });
    expect(spent.error.message).toMatch(/^Answers are paused: Sam Taylor's budget for \w+ is spent\.$/);
    const budgets = (await alex.agent.get(`/v1/workspaces/${ws}/budgets`).expect(200)).body.budgets as Json[];
    await alex.agent.delete(`/v1/workspaces/${ws}/budgets/${budgets.find((budget) => budget.scope === 'person')!.id}`).expect(204);

    // A workspace with no model at all.
    const other = (await t.createWorkspace(alex.agent, 'Globex')).id;
    const otherKey = (await alex.agent.post(`/v1/workspaces/${other}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    const none = await ask({ ...alex, key: otherKey }, { q: 'When does Fernway launch?' }, other);
    expect(none).toMatchObject({ status: 409, error: { code: 'no_model', message: 'Answers need a model. An owner or admin can add one in Settings.' } });

    // Nobody outside the workspace; nothing to ask.
    const outsider = await t.signUp('Peyton Mills');
    await outsider.agent.post(`/v1/workspaces/${ws}/search/answers`).send({ q: 'When does Fernway launch?' }).expect(404);
    expect((await ask(alex, { q: '!!!' })).error.code).toBe('invalid');
    expect((await ask(alex, { q: 'When?', parentId: randomUUID() })).status).toBe(404);

    // Nothing matches: no model call, nothing charged.
    const calls = model.calls.length;
    const nothing = await ask(alex, { q: 'What about xylophones?' });
    expect(nothing.frames).toEqual([{ event: 'answer.none', data: { message: 'Nothing you can open answers this.' } }]);
    expect(model.calls.length).toBe(calls);

    // The provider refuses the call after the stream started: the answer fails and costs nothing.
    const refused = await ask(alex, { q: 'When does Fernway launch, refused please?' });
    expect(refused.frames.map((frame) => frame.event)).toEqual(['answer.started', 'answer.failed']);
    expect(refused.frames[1]!.data).toMatchObject({ code: 'model_error', message: 'OpenAI-compatible refused the call: Incorrect API key provided.' });
    expect(await answerRow(refused.frames[0]!.data.answerId)).toMatchObject({ status: 'failed', spent_cents: '0.0000', held_cents: '0.0000' });
  });

  it('follows up in place, and opens the thread as a chat that keeps who may read it', async () => {
    const first = await ask(alex, { q: 'When does Fernway launch?' });
    const firstId = first.frames[0]!.data.answerId as string;
    const follow = await ask(alex, { q: 'Who runs the campaign?', parentId: firstId });
    expect(follow.status).toBe(200);
    const followId = follow.frames[0]!.data.answerId as string;
    expect(follow.frames[0]!.data.parentId).toBe(firstId);
    // The thread came along: the first question and its answer, without its numbers.
    const prompt = model.calls.at(-1)!.prompt;
    expect(prompt).toContain('When does Fernway launch?\n---\nIt launches soon, as planned.\n---\nSources:');

    // Sam can't follow up on, or open, Alex's answer.
    expect((await ask(sam, { q: 'And then?', parentId: followId })).status).toBe(404);
    await sam.agent.post(`/v1/workspaces/${ws}/search/answers/${followId}/chat`).expect(404);

    const opened = await alex.agent.post(`/v1/workspaces/${ws}/search/answers/${followId}/chat`).expect(201);
    const chat = opened.body.chatId as string;
    expect((await alex.agent.post(`/v1/workspaces/${ws}/search/answers/${followId}/chat`).expect(200)).body.chatId).toBe(chat);
    const messages = (await alex.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body as Json;
    const list = (Array.isArray(messages) ? messages : messages.messages) as Json[];
    expect(list.map((message) => [message.role, message.content.split(' [')[0]])).toEqual([
      ['user', 'When does Fernway launch?'],
      ['assistant', 'It launches soon'],
      ['user', 'Who runs the campaign?'],
      ['assistant', 'It launches soon'],
    ]);
    expect(list[1]!.content).toMatch(/^It launches soon \[[^\]]+\]\(http[^)]+\), as planned \[[^\]]+\]\(http[^)]+\)\.$/);
    expect((await alex.agent.get(`/v1/chats/${chat}`).expect(200)).body).toMatchObject({ title: 'When does Fernway launch?' });
    // The answer that read Finance keeps that, so a reader who can't open Finance gets it hidden.
    const stored = (await t.db.query(`SELECT source_roots FROM chat_messages WHERE chat_id = $1 AND role = 'assistant' ORDER BY created_at LIMIT 1`, [chat])).rows[0] as Json;
    expect(stored.source_roots).toContain(finance.rootId);
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const forSam = (await sam.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body as Json;
    const samList = (Array.isArray(forSam) ? forSam : forSam.messages) as Json[];
    expect(samList[1]).toMatchObject({ hidden: true });
    expect(JSON.stringify(samList)).not.toContain('launch.md');
  });

  it("hides an answer opened as a chat from a reader who can't read a chat it quoted, and from their search", async () => {
    // Alex's own chat, shared with nobody: its words are Alex's alone.
    const privateChat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Pelican deal' }).expect(201)).body.id as string;
    await alex.agent.post(`/v1/chats/${privateChat}/messages`).send({ content: 'The pelican deal is worth two million.', agent: { id: 'otterflo' } }).expect(201);
    await eventually(async () => ((await search(alex, 'pelican')).results.some((result: Json) => result.chatId === privateChat) ? true : undefined), 15_000);

    const asked = await ask(alex, { q: 'What is the pelican deal worth?', kind: 'chat' });
    expect(asked.status).toBe(200);
    const answerId = asked.frames[0]!.data.answerId as string;
    const sources = asked.frames[0]!.data.sources as Json[] | undefined;
    expect((sources ?? []).some((one) => one.chatId === privateChat)).toBe(true);
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/search/answers/${answerId}/chat`).expect(201)).body.chatId as string;
    const stored = (await t.db.query(`SELECT source_chats FROM chat_messages WHERE chat_id = $1 AND role = 'assistant'`, [chat])).rows[0] as Json;
    expect(stored.source_chats).toContain(privateChat);

    // Shared with Sam: he reads the question, not the answer that quoted a chat he can't read.
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const listOf = async (person: Person) => {
      const body = (await person.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body as Json;
      return (Array.isArray(body) ? body : body.messages) as Json[];
    };
    const forSam = await listOf(sam);
    expect(forSam[0]).toMatchObject({ role: 'user', content: 'What is the pelican deal worth?' });
    expect(forSam[1]).toMatchObject({ hidden: true, content: '', sources: ['another chat'] });
    expect(JSON.stringify(forSam)).not.toContain('Pelican deal');
    expect((await listOf(alex))[1]).not.toHaveProperty('hidden', true);
    // His search doesn't find the answer's words there; Alex's does.
    await eventually(async () => ((await search(alex, 'planned')).results.some((result: Json) => result.chatId === chat) ? true : undefined), 15_000);
    expect((await search(sam, 'planned')).results.some((result: Json) => result.chatId === chat && result.messageId)).toBe(false);

    // Once the chat it quoted is shared with him, he reads it.
    await alex.agent.put(`/v1/chats/${privateChat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    expect((await listOf(sam))[1]).not.toHaveProperty('hidden', true);
  });
});
