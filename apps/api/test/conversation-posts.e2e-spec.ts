// Posts and the session (contracts/agent-runs.md, "Posts and the session"): the workspace's
// agentPosts switch, post_message on the MCP server (attachments, the cap, task comments), the
// final answer of a run that posted nothing, the session read per reader in a shared chat, and
// the next run's history. The test plays the runner where it needs one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

interface SseEvent {
  id: number;
  event: string;
  data: Json;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

describe('posts and the session (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: opens every folder. */
  let priya: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Finance. */
  let lena: Person;
  let general: Json;
  let finance: Json;
  let planNode: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const storage = async (person: Person, path: string, content: string) => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${storageUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: content });
    expect(res.status).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const setPosts = (on: boolean | null) => priya.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: on }).expect(200);
  const newChat = async (title?: string) => (await priya.agent.post(`/v1/workspaces/${ws}/chats`).send(title ? { title } : {}).expect(201)).body as Json;
  const share = (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    priya.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string, person: Person = priya) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  /** A message that starts a run with the built-in agent; the run started, as the runner would say. */
  const ask = async (person: Person, chatId: string, content: string) => {
    const runId = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await emit(runId, 'run.started', { run: await run(runId, person) });
    await waitForStatus(runId, 'running');
    return runId;
  };
  const finish = async (runId: string, data: Json = {}) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [], ...data });
    await waitForStatus(runId, 'finished');
  };
  /** An MCP client on the run's token, as the agent in its sandbox reaches the server. */
  const mcpFor = async (runId: string) => {
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${(await contextOf(runId)).mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  const post = (client: Client, text: string, attachments?: string[]) =>
    client.callTool({ name: 'post_message', arguments: { text, ...(attachments ? { attachments } : {}) } }) as Promise<ToolResult>;
  const assistant = (list: Json[], runId: string) => list.filter((message) => message.role === 'assistant' && message.runId === runId);

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Priya Shah');
    ws = (await t.createWorkspace(owner.agent, 'Northwind')).id;
    priya = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Okafor'), 'member');
    lena = await join(await t.signUp('Lena Fischer'), 'member');
    const teams = (await priya.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    finance = (await priya.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await priya.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: lena.userId }).expect(204);
    planNode = (await storage(priya, `/v1/files?parentId=${general.rootId}&name=plan.md`, '# Plan')).id;
    await storage(priya, `/v1/files?parentId=${finance.rootId}&name=q4.md`, 'Revenue: 12');
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it('is off by default: runs save their text as messages, and get no post_message', async () => {
    expect((await priya.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body.agentPosts).toBe(false);
    const chat = await newChat('The old way');
    const runId = await ask(priya, chat.id, 'Look at the plan.');
    expect((await run(runId)).posts).toBe(false);
    const client = await mcpFor(runId);
    expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('post_message');
    expect((await contextOf(runId)).run.posts).toBe(false);
    await emit(runId, 'message.completed', { text: 'The plan looks fine.' });
    await finish(runId);
    const saved = assistant(await messages(priya, chat.id), runId);
    expect(saved).toEqual([expect.objectContaining({ content: 'The plan looks fine.', source: 'legacy', model: null })]);
    // A person's message has no source.
    expect((await messages(priya, chat.id)).find((message) => message.role === 'user')).toMatchObject({ source: null, model: null });
  });

  it('is turned on by owners and admins, for runs created from then on', async () => {
    await sam.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: true }).expect(403);
    await priya.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ agentPosts: 'yes' }).expect(400);
    const before = await newChat('Started before');
    const runBefore = (await priya.agent.post(`/v1/chats/${before.id}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    expect((await setPosts(true)).body.agentPosts).toBe(true);
    expect((await sam.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body.agentPosts).toBe(true);
    // A run created before keeps the old way.
    expect((await run(runBefore)).posts).toBe(false);
    await priya.agent.post(`/v1/runs/${runBefore}/stop`).expect(202);
  });

  it('posts what the agent posts, and saves none of its own text', async () => {
    await setPosts(true);
    const chat = await newChat('Posts');
    const runId = await ask(priya, chat.id, 'Tidy the plan.');
    expect((await run(runId)).posts).toBe(true);
    const context = await contextOf(runId);
    expect(context.run.posts).toBe(true);
    // The built-in agent's prompt says it itself: its instruction is the person's words.
    expect(context.instruction).toBe('Tidy the plan.');

    const client = await mcpFor(runId);
    const tool = (await client.listTools()).tools.find((item) => item.name === 'post_message');
    expect(tool?.inputSchema.required).toEqual(['text']);
    await emit(runId, 'message.delta', { text: 'Working notes.' });
    await emit(runId, 'message.completed', { text: 'Working notes.' });
    const result = await post(client, 'I tidied the plan.', ['/General/plan.md']);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]!.text)).toEqual({ posted: true, count: 1, left: 19 });

    const saved = await eventually(async () => {
      const list = assistant(await messages(priya, chat.id), runId);
      return list.length ? list : undefined;
    });
    expect(saved).toEqual([
      expect.objectContaining({
        content: 'I tidied the plan.',
        source: 'post',
        model: (await run(runId)).model,
        attachments: [{ nodeId: planNode }],
        author: { userId: priya.userId, agent: { id: 'otterflo', name: 'Otterflo' }, name: 'Priya Shah' },
      }),
    ]);
    await finish(runId);
    // The session: the agent's own text is there, with the post; its message.completed saved nothing.
    const session = await events(priya, runId);
    expect(session.find((event) => event.event === 'message.completed')?.data).toMatchObject({ messageId: null, text: 'Working notes.' });
    expect(session.find((event) => event.event === 'post.created')?.data).toEqual({
      seq: expect.any(Number),
      messageId: saved[0]!.id,
      text: 'I tidied the plan.',
      attachments: [{ nodeId: planNode }],
      source: 'post',
    });
    // A run that posted gets no final answer: one message, the post.
    expect(assistant(await messages(priya, chat.id), runId)).toHaveLength(1);
    // Its token is done with the run.
    await expect(post(client, 'Too late.')).rejects.toThrow();
  });

  it("posts a run's final answer when it posted nothing, and nothing for a run that failed", async () => {
    await setPosts(true);
    const chat = await newChat('Fallback');
    const runId = await ask(priya, chat.id, 'How many accounts?');
    await emit(runId, 'message.delta', { text: 'Let me read it. ' });
    await emit(runId, 'step.started', { stepId: 'f1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md', input: { path: '/General/plan.md' } });
    await emit(runId, 'step.finished', { stepId: 'f1', status: 'ok', summary: 'Version 1' });
    await emit(runId, 'message.delta', { text: 'Three accounts ' });
    await emit(runId, 'message.delta', { text: 'are at risk.' });
    await emit(runId, 'message.completed', { text: 'Let me read it. Three accounts are at risk.' });
    await finish(runId);
    expect(assistant(await messages(priya, chat.id), runId)).toEqual([expect.objectContaining({ content: 'Three accounts are at risk.', source: 'final_answer' })]);

    const failed = await ask(priya, chat.id, 'Try again.');
    await emit(failed, 'message.delta', { text: 'Half an answer' });
    await emit(failed, 'run.failed', { error: 'The model call failed.' });
    await waitForStatus(failed, 'failed');
    const stopped = await ask(priya, chat.id, 'And again.');
    await emit(stopped, 'message.delta', { text: 'Half an answer' });
    await emit(stopped, 'run.finished', { status: 'stopped', summary: 'Stopped: budget spent.', usage: ZERO, changedFiles: [] });
    await waitForStatus(stopped, 'stopped');
    const list = await messages(priya, chat.id);
    expect(assistant(list, failed)).toEqual([]);
    expect(assistant(list, stopped)).toEqual([]);
  });

  it('attaches only what the run\'s person can open, and stops at 20 posts', async () => {
    await setPosts(true);
    const chat = await newChat('For Sam');
    await share(chat.id, [[sam, 'reply']]);
    // The run acts for Sam, who can't open Finance.
    const runId = await ask(sam, chat.id, 'Post the numbers.');
    const client = await mcpFor(runId);
    const refused = await post(client, 'Here they are.', ['/Finance/q4.md']);
    expect(refused).toEqual({
      isError: true,
      content: [{ type: 'text', text: "You can attach only files and folders the person you work for can open, and /Finance/q4.md isn't one. Nothing was posted." }],
    });
    const ok = await post(client, 'The plan.', ['/General/plan.md']);
    expect(JSON.parse(ok.content[0]!.text)).toMatchObject({ count: 1 });

    await t.db.query(`UPDATE runs SET post_count = 19 WHERE id = $1`, [runId]);
    expect(JSON.parse((await post(client, 'Twentieth.')).content[0]!.text)).toEqual({ posted: true, count: 20, left: 0 });
    const capped = await post(client, 'Twenty-first.');
    expect(capped.isError).toBe(true);
    expect(capped.content[0]!.text).toBe("This run has posted 20 times, the most one run may. Don't post again: finish the work, and say anything else in your last post.");
    await finish(runId);
    const posts = assistant(await messages(sam, chat.id), runId).map((message) => message.content);
    expect(posts).toEqual(['The plan.', 'Twentieth.']);
  });

  it("hides a post from a reader who can't open what its run used, in the messages and in the session", async () => {
    await setPosts(true);
    const chat = await newChat('Q4 numbers');
    await share(chat.id, [
      [sam, 'view'],
      [lena, 'view'],
    ]);
    const runId = await ask(priya, chat.id, 'Read q4 and tell us.');
    const client = await mcpFor(runId);
    expect(JSON.parse((await post(client, 'Starting on it.')).content[0]!.text)).toMatchObject({ count: 1 });
    await emit(runId, 'step.started', { stepId: 'q1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await emit(runId, 'step.finished', { stepId: 'q1', status: 'ok', summary: 'Version 1' });
    // The step is stored before the next post: a run's events are stored in the order they were sent.
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_events WHERE run_id = $1 AND type = 'step.finished'`, [runId])).rowCount ? true : undefined));
    await post(client, 'Revenue is 12.');
    await eventually(async () => (assistant(await messages(priya, chat.id), runId).length === 2 ? true : undefined));
    await finish(runId);

    // Sam (General only): the first post, then the one written after the run read Finance, hidden.
    const forSam = assistant(await messages(sam, chat.id), runId);
    expect(forSam.map((message) => [message.content, message.hidden ?? false])).toEqual([
      ['Starting on it.', false],
      ['', true],
    ]);
    expect(forSam[1]).toMatchObject({ source: 'post', sources: ['Finance'] });
    // Lena (Finance too): both.
    expect(assistant(await messages(lena, chat.id), runId).map((message) => message.content)).toEqual(['Starting on it.', 'Revenue is 12.']);

    // The session, opened by each reader: Sam gets the step and the later post hidden.
    const samSession = await events(sam, runId);
    expect(samSession.find((event) => event.event === 'step.started')?.data).toEqual({ seq: expect.any(Number), stepId: 'q1', hidden: true, source: 'Finance' });
    const samPosts = samSession.filter((event) => event.event === 'post.created').map((event) => event.data);
    expect(samPosts[0]).toMatchObject({ text: 'Starting on it.', source: 'post' });
    expect(samPosts[1]).toMatchObject({ hidden: true, sources: ['Finance'], source: 'post' });
    expect(samPosts[1]!.text).toBeUndefined();
    expect(JSON.stringify(samSession)).not.toContain('Revenue');
    expect(JSON.stringify(samSession)).not.toContain('"roots"');
    const lenaSession = await events(lena, runId);
    expect(lenaSession.filter((event) => event.event === 'post.created').map((event) => event.data.text)).toEqual(['Starting on it.', 'Revenue is 12.']);
  });

  it("gives the next run the conversation: people's messages, posts and earlier runs' summaries, not their sessions", async () => {
    await setPosts(true);
    const chat = await newChat('History');
    const first = await ask(priya, chat.id, 'Draft the plan.');
    const client = await mcpFor(first);
    await emit(first, 'message.delta', { text: 'Thinking out loud.' });
    await emit(first, 'message.completed', { text: 'Thinking out loud.' });
    await post(client, 'Drafted it.');
    await eventually(async () => (assistant(await messages(priya, chat.id), first).length ? true : undefined));
    await finish(first, { summary: 'Wrote the plan.', changedFiles: ['/General/plan.md'] });

    const second = await ask(priya, chat.id, 'Now shorten it.');
    const { history } = await contextOf(second);
    expect(history).toEqual([
      { role: 'user', content: 'Draft the plan.', name: 'Priya Shah' },
      { role: 'assistant', content: 'Drafted it.', name: 'Otterflo' },
      { role: 'assistant', content: "Otterflo's run ended: Wrote the plan.\nChanged: /General/plan.md", name: 'Otterflo' },
    ]);
    expect(JSON.stringify(history)).not.toContain('Thinking out loud');
    await priya.agent.post(`/v1/runs/${second}/stop`).expect(202);
  });

  it("makes a task run's posts comments on its task", async () => {
    await setPosts(true);
    const taskId = (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: `Emails ${randomUUID().slice(0, 6)}` }).expect(201)).body.id;
    const started = (await priya.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    expect(started.posts).toBe(true);
    await emit(started.id, 'run.started', { run: started });
    await waitForStatus(started.id, 'running');
    const client = await mcpFor(started.id);
    const result = await post(client, 'Drafted the emails.', ['/General/plan.md']);
    expect(result.isError).toBeFalsy();
    const activity = (await priya.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
    expect(activity.find((item) => item.type === 'comment')?.comment).toMatchObject({
      content: 'Drafted the emails.\n\nAttached: /General/plan.md',
      author: { name: 'Priya Shah', agent: { id: 'otterflo', name: 'Otterflo' } },
    });
    // Its events get no post.created; the post_message step is its session.
    await finish(started.id);
    expect((await events(priya, started.id)).some((event) => event.event === 'post.created')).toBe(false);
  });

  it('lists post_message under its own group, Allowed by default', async () => {
    const rules = (await priya.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as Json;
    expect(rules.tools.find((tool: Json) => tool.tool === 'post_message')).toMatchObject({
      group: { id: 'post', title: 'Post to people' },
      default: 'allowed',
      readOnly: false,
      source: 'otterflo',
    });
    await setPosts(null);
    expect((await priya.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body.agentPosts).toBe(false);
  });
});
