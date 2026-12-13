// The Ask permission mode (contracts/agent-runs.md, "Ask"): every tool that changes something asks
// for the run, at the MCP server and in the runner's rules; reads keep their rules and Off stays
// Off. With plan first, it applies once the plan is approved. Every way a run goes on keeps it.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; structuredContent?: Json };

const ASK_NOTE =
  'Ask: your person approves each change. Every tool that changes something (files, tasks, commands, pushes, apps) waits for their answer on a card; ' +
  "tools that only read don't. Say what each change is for when you make it.";
const PLAN = { summary: 'Write the launch notes.', steps: ['Read /General/brief.md', 'Write /General/launch.md'] };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('the Ask permission mode (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };
  const clients: Client[] = [];

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const newChat = async () => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: `Chat ${randomUUID().slice(0, 6)}` }).expect(201)).body.id as string;
  const send = async (chatId: string, agent: Json) =>
    (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write the launch notes.', agent: { id: 'otterflo', ...agent } }).expect(201)).body.runId as string;
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runOf(runId)).finishedAt ? true : undefined));
  };
  /** The run started, and an MCP client on its run token. */
  const connect = async (runId: string) => {
    const context = await contextOf(runId);
    await emit(runId, 'run.started', { run: await runOf(runId) });
    await eventually(async () => ((await runOf(runId)).status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return { context, client };
  };
  const pending = (runId: string, tool: string) =>
    eventually(async () => ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((card) => card.runId === runId && card.tool === tool));
  const write = (client: Client, name: string) =>
    client.callTool({ name: 'write_file', arguments: { path: `/General/${name}.md`, content: 'x' } }) as Promise<ToolResult>;

  it("asks before every change in a chat message's run: its rules, its instruction and its MCP calls", async () => {
    const runId = await send(await newChat(), { permissionMode: 'ask' });
    expect(await runOf(runId)).toMatchObject({ permissionMode: 'ask', mode: 'auto', planFirst: false });
    const { context, client } = await connect(runId);
    expect(context.rules).toMatchObject({ write_file: 'ask', create_task: 'ask', shell: 'ask', edit: 'ask', git_push: 'ask', remember: 'ask', read: 'allowed', webfetch: 'off' });
    expect(context.rules.read_file).toBeUndefined();
    expect(context.plan).toBeNull();
    expect(context.instruction).toContain(ASK_NOTE);
    expect(context.agentFiles.files[0].content).toContain('- Ask: your person approves each change in this run.');

    // A read runs; a write waits on a card, and runs once its person allows it.
    expect(((await client.callTool({ name: 'list_files', arguments: { path: '/' } })) as ToolResult).isError).toBeFalsy();
    const held = write(client, `ask-${randomUUID().slice(0, 6)}`);
    const card = await pending(runId, 'write_file');
    // The Inbox's card says its run is in Ask, so a client leaves Always allow off it.
    expect(card.run).toMatchObject({ kind: 'chat', permissionMode: 'ask' });
    expect((await alex.agent.get(`/v1/approvals/${card.id}`).expect(200)).body.run.permissionMode).toBe('ask');
    // Always allow is refused, and the card still waits; no rule is saved.
    expect((await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'always_allow' }).expect(400)).body.error).toEqual({
      code: 'invalid',
      message: 'This run asks before each change (Ask), so its cards take Allow once or Deny, not Always allow.',
      reason: 'always_allow_in_ask',
    });
    expect((await alex.agent.get(`/v1/approvals/${card.id}`).expect(200)).body.status).toBe('pending');
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as { personal: Array<{ tool: string }> };
    expect(rules.personal.map((rule) => rule.tool)).not.toContain('write_file');
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    expect((await held).isError).toBeFalsy();
    await finish(runId);
  });

  it("takes Always allow on a card of a run without Ask, as ever, and says the run isn't in Ask", async () => {
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'restore_version', rule: 'ask', personal: true }).expect(200);
    const runId = await send(await newChat(), {});
    const { client } = await connect(runId);
    const held = client.callTool({ name: 'restore_version', arguments: { path: '/General/none.md', version: 1 } }) as Promise<ToolResult>;
    const card = await pending(runId, 'restore_version');
    expect(card.run.permissionMode).toBeNull();
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'always_allow' }).expect(200);
    await held;
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/restore_version?personal=true`).expect(204);
    await finish(runId);
  });

  it('leaves a run without it as Auto has it, and takes only `ask`', async () => {
    const runId = await send(await newChat(), {});
    expect((await runOf(runId)).permissionMode).toBeNull();
    const context = await contextOf(runId);
    expect(context.rules.write_file).toBeUndefined();
    expect(context.rules.shell).toBe('allowed');
    expect(context.instruction).not.toContain(ASK_NOTE);
    await finish(runId);
    for (const permissionMode of ['auto', 'plan', 'ASK']) {
      await alex.agent.post(`/v1/chats/${await newChat()}/messages`).send({ content: 'Hi.', agent: { id: 'otterflo', permissionMode } }).expect(400);
    }
  });

  it('asks in a task run too, and keeps Off', async () => {
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'remember', rule: 'off', personal: true }).expect(200);
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Launch notes' }).expect(201)).body.id;
    const run = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', permissionMode: 'ask' }).expect(201)).body as Json;
    expect(run.permissionMode).toBe('ask');
    const context = await contextOf(run.id);
    expect(context.rules).toMatchObject({ write_file: 'ask', update_task: 'ask', edit: 'ask', remember: 'off' });
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/remember?personal=true`).expect(204);
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });

  it('plans first, then works under Ask once the plan is approved', async () => {
    const runId = await send(await newChat(), { planFirst: true, permissionMode: 'ask' });
    expect(await runOf(runId)).toMatchObject({ planFirst: true, planStatus: 'planning', permissionMode: 'ask' });
    const { context, client } = await connect(runId);
    // Planning wins while it plans; its rules after approval ask.
    expect(context.rules).toMatchObject({ write_file: 'off', shell: 'off', edit: 'off' });
    expect(context.plan.rules).toMatchObject({ write_file: 'ask', shell: 'ask', edit: 'ask', read: 'allowed' });
    expect(context.instruction).toContain('Plan first: your person wants a plan before any change.');
    expect(context.instruction).toContain(ASK_NOTE);

    const proposed = client.callTool({ name: 'propose_plan', arguments: PLAN }) as Promise<ToolResult>;
    const card = await pending(runId, 'propose_plan');
    expect(card.plan).toEqual({ summary: PLAN.summary, steps: PLAN.steps, details: null, mode: 'auto', permissionMode: 'ask', answer: null });
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    expect(await proposed).toEqual({
      content: [
        {
          type: 'text',
          text: `Approved. Go ahead.\n\nThe plan:\n1. ${PLAN.steps[0]}\n2. ${PLAN.steps[1]}\n\nEach change still waits for your person to allow it (Ask).`,
        },
      ],
      structuredContent: { status: 'approved', mode: 'auto', permissionMode: 'ask', steps: PLAN.steps },
    });
    // The runner hears the Ask rules; the MCP server asks from the next call.
    const control = (await t.redis.xrange('otterflo:run-control', '-', '+')).find(([, fields]) => fields.includes(runId) && fields.includes('rules'));
    const fields = control![1];
    expect(JSON.parse(fields[fields.indexOf('rules', fields.indexOf('type') + 2) + 1]!)).toMatchObject({ write_file: 'ask', shell: 'ask', edit: 'ask' });
    const approved = await eventually(async () =>
      (await t.db.query<{ data: Json }>(`SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.plan_approved'`, [runId])).rows[0],
    );
    expect(approved.data).toEqual({ mode: 'auto', permissionMode: 'ask', by: { userId: alex.userId, name: 'Alex Morgan' } });
    const held = write(client, `after-plan-${randomUUID().slice(0, 6)}`);
    const writeCard = await pending(runId, 'write_file');
    await alex.agent.post(`/v1/approvals/${writeCard.id}`).send({ decision: 'deny', message: 'Not yet.' }).expect(200);
    expect((await held).isError).toBe(true);
    expect((await contextOf(runId)).rules).toMatchObject({ write_file: 'ask', shell: 'ask' });
    await finish(runId);
  });

  it("keeps Ask in the run a card's answer starts, after its run ended", async () => {
    const chatId = await newChat();
    const runId = await send(chatId, { permissionMode: 'ask' });
    const { client } = await connect(runId);
    const asked = (await client.callTool({ name: 'ask_person', arguments: { id: 'tone', title: 'Formal or casual?', options: [{ label: 'Formal' }, { label: 'Casual' }] } })) as ToolResult;
    expect(asked.isError).toBeFalsy();
    const card = await pending(runId, 'ask_person');
    await finish(runId);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once', message: 'Casual' }).expect(200);
    const said = await eventually(async () =>
      ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.role === 'user' && message.content === 'Casual (on tone)' && message.runId),
    );
    expect((await runOf(said.runId)).permissionMode).toBe('ask');
    await finish(said.runId);
  });

  it("keeps Ask for a message held while another's run works, in the run it starts", async () => {
    const chatId = await newChat();
    const sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const first = await send(chatId, {});
    await connect(first);
    // Sam's message while Alex's run works is held, as Sam sent it: with Ask.
    const held = (await sam.agent.post(`/v1/runs/${first}/messages`).send({ content: 'Then the FAQ.', delivery: 'follow_up', agent: { id: 'otterflo', permissionMode: 'ask' } }).expect(201))
      .body as Json;
    expect(held.runId).toBeNull();
    await finish(first);
    const next = await eventually(async () => {
      const message = ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((one) => one.id === held.id);
      return message?.runId ? (message.runId as string) : undefined;
    });
    expect(await runOf(next)).toMatchObject({ permissionMode: 'ask', startedBy: { userId: sam.userId } });
    await finish(next);
  });
});
