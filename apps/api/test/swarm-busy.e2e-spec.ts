// Many start_helpers calls at once on one tree (contracts/agent-swarms.md, "Errors", `busy`): a lead
// whose person allowed starts sends 20 at once over MCP. A caller has at most two at work, the rest
// answer `busy` at once, and a call waits a few seconds at most for its tree; so the database's
// connections stay free and every other request keeps answering. The test plays the runner and
// the agent, as swarm-tools.e2e-spec.ts does. No model and no sandbox.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; _meta?: Json };

describe('many helper starts at once on one tree (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let engineering: Json;
  let client: Client | null = null;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = async (method: string, path: string) => {
    const res = await fetch(`${t.url}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    return (await res.json().catch(() => ({}))) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'start_helpers', rule: 'allowed', personal: true }).expect(200);
  });
  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await t?.close();
  });

  it("answers busy past two calls at once, and other requests keep answering while they run", async () => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Rebuild the pricing page' }).expect(201)).body.id as string;
    const lead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const token = (await internal('GET', `/internal/runs/${lead}/context`)).mcp.token as string;
    await emit(lead, 'run.started', {});
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${lead}`).expect(200)).body.status === 'running' ? true : undefined), 15_000);
    client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));

    const started = Date.now();
    const calls = Array.from({ length: 20 }, (_, i) =>
      (client!.callTool({ name: 'start_helpers', arguments: { helpers: [{ title: `Part ${i + 1}`, instructions: 'Do it.', scope: { write: [`/Engineering/part-${i + 1}`] } }] } }) as Promise<ToolResult>).then(
        (result) => ({ result, ms: Date.now() - started }),
      ),
    );
    // Another person's requests, once a second while they run: each needs a database connection, and gets one at once.
    const others: Array<{ status: number; ms: number }> = [];
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const at = Date.now();
      const res = await sam.agent.get(`/v1/workspaces/${ws}/teams`);
      others.push({ status: res.status, ms: Date.now() - at });
    }
    const answers = await Promise.all(calls);

    expect(others).toEqual(others.map((other) => ({ status: 200, ms: Math.min(other.ms, 1_999) })));
    const codes = answers.map(({ result }) => (result.isError ? (result._meta?.otterflo?.error ?? result.content[0]?.text) : 'started'));
    expect(codes).toContain('started');
    expect(codes).toContain('busy');
    // Every call answered within the wait, none held for the pool's timeouts.
    for (const { ms } of answers) expect(ms).toBeLessThan(10_000);
    const busy = answers.find(({ result }) => result._meta?.otterflo?.error === 'busy')!.result;
    expect(busy.content[0]!.text).toMatch(/try again/i);
  }, 120_000);
});
