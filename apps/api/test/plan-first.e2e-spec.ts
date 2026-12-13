// Plan first (contracts/agent-runs.md, "Plan first"): a run that plans first changes nothing until
// its person approves the plan it proposes with propose_plan; then its rules are its mode's, at the
// MCP server and, through a `rules` control, in the runner.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; structuredContent?: Json };

const PLAN = { summary: 'Write the launch notes.', steps: ['Read /General/brief.md', 'Write /General/launch.md'] };
const LOCKED =
  'write_file changes things, so it waits until the person approves your plan. Research with tools that only read, then call propose_plan with your plan.';

describe('plan first (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };
  const clients: Client[] = [];

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Plans')).id;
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
  /** The built-in agent's task run, with an MCP client on its run token. */
  const startedRun = async (planFirst: boolean) => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: `Task ${randomUUID().slice(0, 6)}` }).expect(201)).body.id;
    const run = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', ...(planFirst ? { planFirst: true } : {}) }).expect(201)).body;
    const context = await contextOf(run.id);
    await emit(run.id, 'run.started', { run });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body.status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return { run: run as Json, context, client };
  };
  const propose = (client: Client, plan: Json = PLAN) => client.callTool({ name: 'propose_plan', arguments: plan }) as Promise<ToolResult>;
  const write = (client: Client, name: string) =>
    client.callTool({ name: 'write_file', arguments: { path: `/General/${name}.md`, content: 'x' } }) as Promise<ToolResult>;
  const planCard = (runId: string) =>
    eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((card) => card.runId === runId && card.tool === 'propose_plan'),
    );
  const eventsOf = async (runId: string) =>
    (await t.db.query<{ type: string; data: Json }>(`SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;

  it('starts planning: change tools are off in its context, its rules after approval beside them, and its run says so', async () => {
    const { run, context } = await startedRun(true);
    expect(run).toMatchObject({ planFirst: true, planStatus: 'planning', mode: 'auto' });
    expect(context.rules).toMatchObject({ write_file: 'off', shell: 'off', edit: 'off', git_push: 'off', read: 'allowed' });
    expect(context.plan.status).toBe('planning');
    expect(context.plan.rules).toMatchObject({ shell: 'allowed', edit: 'allowed', git_push: 'allowed', read: 'allowed' });
    expect(context.plan.rules.write_file).toBeUndefined();
    expect(context.instruction).toContain('Plan first: your person wants a plan before any change.');
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });

  it('lists its change tools but refuses them while it plans, and reads go on', async () => {
    const { run, client } = await startedRun(true);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['write_file', 'read_file', 'propose_plan']));
    expect(await write(client, 'early')).toEqual({ isError: true, content: [{ type: 'text', text: LOCKED }] });
    const listed = (await client.callTool({ name: 'list_files', arguments: { path: '/' } })) as ToolResult;
    expect(listed.isError).toBeFalsy();
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });

  it('takes feedback on its plan, then switches to its mode once approved', async () => {
    const { run, client } = await startedRun(true);
    // Change plan: the person says what to change; without it, the answer is refused.
    const first = propose(client);
    const card = await planCard(run.id);
    expect(card.plan).toEqual({ summary: PLAN.summary, steps: PLAN.steps, details: null, mode: 'auto', permissionMode: null, answer: null });
    expect(card.title).toBe('Plan: Write the launch notes.');
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(400);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny', message: 'Add a changelog section.' }).expect(200);
    expect(await first).toEqual({
      content: [
        {
          type: 'text',
          text: 'The person wants changes to the plan: Add a changelog section.\n\nRevise the plan, then call propose_plan again. Changes stay blocked until a plan is approved.',
        },
      ],
      structuredContent: { status: 'changes_requested', feedback: 'Add a changelog section.' },
    });
    expect((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body.planStatus).toBe('planning');

    // Approve plan: Always allow counts as once, and saves no rule.
    const steps = [...PLAN.steps, 'Add a changelog section'];
    const second = propose(client, { ...PLAN, steps });
    const again = await planCard(run.id);
    await alex.agent.post(`/v1/approvals/${again.id}`).send({ decision: 'always_allow' }).expect(200);
    expect(await second).toEqual({
      content: [{ type: 'text', text: `Approved. Go ahead.\n\nThe plan:\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}` }],
      structuredContent: { status: 'approved', mode: 'auto', steps },
    });
    const answered = (await alex.agent.get(`/v1/approvals/${again.id}`).expect(200)).body;
    expect(answered).toMatchObject({ status: 'allowed', decision: 'allow_once', plan: { answer: 'approved' } });
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as { personal: Array<{ tool: string }> };
    expect(rules.personal.map((rule) => rule.tool)).not.toContain('propose_plan');

    // The run works in its mode now: at the MCP server at once, and the runner hears the new rules.
    expect((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body).toMatchObject({ planFirst: true, planStatus: 'approved' });
    expect((await write(client, 'after')).isError).toBeFalsy();
    const control = (await t.redis.xrange('otterflo:run-control', '-', '+')).find(([, fields]) => fields.includes(run.id) && fields.includes('rules'));
    expect(control).toBeTruthy();
    const fields = control![1];
    const sent = JSON.parse(fields[fields.indexOf('rules', fields.indexOf('type') + 2) + 1]!) as Json;
    expect(sent).toMatchObject({ shell: 'allowed', edit: 'allowed' });
    expect(sent.write_file).toBeUndefined();
    const events = await eventually(async () => {
      const all = await eventsOf(run.id);
      return all.some((event) => event.type === 'run.plan_approved') ? all : undefined;
    });
    expect(events.find((event) => event.type === 'run.plan_approved')!.data).toEqual({ mode: 'auto', by: { userId: alex.userId, name: 'Alex Morgan' } });
    expect(events.find((event) => event.type === 'approval.resolved' && event.data.approvalId === again.id)!.data.planAnswer).toBe('approved');
    const checklist = await eventually(async () => (await eventsOf(run.id)).find((event) => event.type === 'plan.updated'));
    expect(checklist.data).toEqual({ entries: steps.map((content) => ({ content, status: 'pending' })) });
    // Its next context (a woken lead's, a reclaimed run's) has the rules of its mode, and no plan.
    const next = await contextOf(run.id);
    expect(next.plan).toBeNull();
    expect(next.rules.write_file).toBeUndefined();
    expect(next.rules.shell).toBe('allowed');
    // Proposing again now goes ahead at once.
    expect(await propose(client)).toEqual({ content: [{ type: 'text', text: 'Not in plan mode; go ahead.' }], structuredContent: { status: 'not_planning' } });
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });

  it('ends the run when its person cancels the plan', async () => {
    const { run, client } = await startedRun(true);
    const held = propose(client);
    const card = await planCard(run.id);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once', cancel: true }).expect(400);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny', cancel: true }).expect(200);
    expect(await held).toEqual({
      content: [{ type: 'text', text: 'The person canceled the plan, so this run ends now. Stop here.' }],
      structuredContent: { status: 'canceled' },
    });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body.status === 'stopped' ? true : undefined));
    expect((await alex.agent.get(`/v1/approvals/${card.id}`).expect(200)).body.plan.answer).toBe('canceled');
  });

  it("answers at once in a run that doesn't plan first", async () => {
    const { run, client } = await startedRun(false);
    expect(run).toMatchObject({ planFirst: false, planStatus: null });
    expect(await propose(client)).toEqual({ content: [{ type: 'text', text: 'Not in plan mode; go ahead.' }], structuredContent: { status: 'not_planning' } });
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
  });

  it("tells a planning run's agent files the rules it works by once its plan is approved, with a line saying changes wait", async () => {
    // The files are written once, at the start: "Your access" must not say writing is off for the rest of the run.
    const { run, context } = await startedRun(true);
    const text = context.agentFiles.files[0].content as string;
    expect(text).toContain(
      '- Plan first: nothing changes until your person approves your plan (propose_plan). The rules below are the ones you work by once they approve it.\n',
    );
    expect(text).toMatch(/- Rules: reading runs, writing files runs/);
    await alex.agent.post(`/v1/runs/${run.id}/stop`).expect(202);
    // A run that doesn't plan first gets no such line.
    const plain = await startedRun(false);
    expect(plain.context.agentFiles.files[0].content).not.toContain('- Plan first:');
    await alex.agent.post(`/v1/runs/${plain.run.id}/stop`).expect(202);
  });

  it("plans first again in the task run a card's answer starts, when its run asked while it planned", async () => {
    const { run, client } = await startedRun(true);
    const asked = (await client.callTool({
      name: 'ask_person',
      arguments: { id: 'faq', title: 'Keep the FAQ on the pricing page?', options: [{ label: 'Keep it' }, { label: 'Move it' }] },
    })) as ToolResult;
    expect(asked.isError).toBeFalsy();
    const card = await eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === run.id && one.tool === 'ask_person'),
    );
    // Its run ends before anyone answers, its plan never approved.
    await emit(run.id, 'run.finished', { status: 'finished', summary: 'Asked about the FAQ.', usage: { inputTokens: 10, outputTokens: 5, costCents: 1 }, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body.finishedAt ? true : undefined));
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once', message: 'Move it' }).expect(200);
    // The answer starts the task's next run, which plans first too: the answer never opens changes nobody approved.
    const next = await eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me&limit=50`).expect(200)).body as Json[]).find((one) => one.taskId === run.taskId && one.id !== run.id),
    );
    expect(next).toMatchObject({ planFirst: true, planStatus: 'planning' });
    expect((await contextOf(next.id)).plan).toMatchObject({ status: 'planning' });
    await alex.agent.post(`/v1/runs/${next.id}/stop`).expect(202);
  });

  it("plans first again in the chat run a card's answer starts, when its run asked while it planned", async () => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Pricing FAQ' }).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Tidy the pricing FAQ.', agent: { id: 'otterflo', planFirst: true } }).expect(201)).body
      .runId as string;
    const context = await contextOf(runId);
    await emit(runId, 'run.started', { run: (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body });
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    const asked = (await client.callTool({ name: 'ask_person', arguments: { id: 'tone', title: 'Formal or casual?', options: [{ label: 'Formal' }, { label: 'Casual' }] } })) as ToolResult;
    expect(asked.isError).toBeFalsy();
    const card = await eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === runId && one.tool === 'ask_person'),
    );
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Asked about the tone.', usage: { inputTokens: 10, outputTokens: 5, costCents: 1 }, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once', message: 'Casual' }).expect(200);
    // The answer is the person's message in the chat, and the run it starts plans first too.
    const said = await eventually(async () =>
      ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.role === 'user' && message.content === 'Casual (on tone)' && message.runId),
    );
    expect((await alex.agent.get(`/v1/runs/${said.runId}`).expect(200)).body).toMatchObject({ planFirst: true, planStatus: 'planning' });
    await alex.agent.post(`/v1/runs/${said.runId}/stop`).expect(202);
  });
});
