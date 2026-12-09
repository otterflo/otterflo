// A call the MCP server held for an approval says why it did not run, in `_meta.otterflo.approval`
// (denied, expired or canceled), beside the text the agent reads: the built-in agent's runner
// finishes the step as denied from it (contracts/builtin-agent.md).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// Held calls give up after 3 seconds here (5 minutes by default).
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '3';

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; _meta?: Json };

describe('why a held MCP call did not run (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };
  const clients: Client[] = [];

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Held calls')).id;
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
  /** The built-in agent's task run, started in Ask before changes (so write_file asks), with an MCP client on its run token. */
  const startedRun = async () => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: `Task ${randomUUID().slice(0, 6)}` }).expect(201)).body.id;
    const run = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', mode: 'ask_before_changes' }).expect(201)).body;
    await emit(run.id, 'run.started', { run });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${run.id}`).expect(200)).body.status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${(await contextOf(run.id)).mcp.token}` } } }));
    clients.push(client);
    return { runId: run.id as string, client };
  };
  const write = (client: Client, name: string) =>
    client.callTool({ name: 'write_file', arguments: { path: `/General/${name}.md`, content: 'x' } }) as Promise<ToolResult>;
  const heldCard = (runId: string) =>
    eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((card) => card.runId === runId && card.expiresAt),
    );

  it('says denied when the person says no, with the text the agent reads', async () => {
    const { runId, client } = await startedRun();
    const held = write(client, 'denied');
    const card = await heldCard(runId);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny', message: 'Not this week.' }).expect(200);
    expect(await held).toEqual({
      isError: true,
      content: [{ type: 'text', text: "The person you work for said no to write_file: Not this week. Don't try it again; carry on without it." }],
      _meta: { otterflo: { approval: 'denied' } },
    });
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it('says expired when nobody answers in time', async () => {
    const { runId, client } = await startedRun();
    const result = await write(client, 'expired');
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: "Nobody answered the approval for write_file within 3 seconds, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.",
        },
      ],
      _meta: { otterflo: { approval: 'expired' } },
    });
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it('says canceled when the run ends first', async () => {
    const { runId, client } = await startedRun();
    const held = write(client, 'canceled');
    await heldCard(runId);
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    expect(await held).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'The run ended before anyone answered, so write_file did not run.' }],
      _meta: { otterflo: { approval: 'canceled' } },
    });
  });

  it("says nothing of the kind when the call runs, or when it fails for another reason", async () => {
    const { runId, client } = await startedRun();
    const held = write(client, 'allowed');
    const card = await heldCard(runId);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    const allowed = await held;
    expect(allowed.isError).toBeFalsy();
    expect(allowed._meta?.otterflo).toBeUndefined();
    // A tool error that has nothing to do with an approval.
    const missing = (await client.callTool({ name: 'read_file', arguments: { path: '/General/nothing-here.md' } })) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(missing._meta?.otterflo).toBeUndefined();
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });
});
