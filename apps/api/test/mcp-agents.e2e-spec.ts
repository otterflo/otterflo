// The agents registry on the MCP server and in settings: MCP client names as registry agents
// (next_task), tool groups and webfetch's rule, the development switch that marks Codex
// verified, how many queries a run token's call costs, and approval grants from sandboxes.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { WebfetchAskToOff1795370000202 } from '../src/database/migrations/1795370000202-WebfetchAskToOff.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// Codex is wired but not verified: this server tries it out, as a developer would.
process.env.DEV_VERIFIED_AGENTS = 'codex';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const WORKER = 'mcp-agents-e2e';
const AVAILABLE = 'otterflo:agents:available';

/** The queries the API sends to Postgres while `work` runs (TypeORM and Better Auth both use pg's Client). */
async function queriesDuring(work: () => Promise<unknown>): Promise<string[]> {
  const original = pg.Client.prototype.query;
  const texts: string[] = [];
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const config = args[0] as string | { text?: string };
    texts.push(typeof config === 'string' ? config : (config?.text ?? ''));
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof original;
  try {
    await work();
  } finally {
    pg.Client.prototype.query = original;
  }
  return texts;
}

/** The fewest queries `work` took over a few tries: anything else the API does meanwhile only adds. */
async function fewestQueries(work: () => Promise<unknown>, tries = 3): Promise<string[]> {
  let fewest: string[] | null = null;
  for (let i = 0; i < tries; i++) {
    const texts = await queriesDuring(work);
    if (!fewest || texts.length < fewest.length) fewest = texts;
  }
  return fewest!;
}

describe('the agents registry over MCP, and run tokens (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let general: { id: string; rootId: string };
  const clients: Client[] = [];

  const newTask = async (title: string, extra: Json = {}) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title, ...extra }).expect(201)).body.id as string;
  const start = (taskId: string, body: Json) => alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send(body);
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const pending = async () => (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  const heldCard = (tool: string, runId: string) =>
    eventually(async () => (await pending()).find((card) => card.tool === tool && card.runId === runId && card.expiresAt));
  /** A task run that has started, with its run token. */
  const startedRun = async (body: Json = { agent: 'otterflo' }) => {
    const taskId = await newTask(`Task ${randomUUID().slice(0, 6)}`);
    const created = (await start(taskId, body).expect(201)).body;
    await emit(created.id, 'run.started', { run: created });
    await eventually(async () => ((await run(created.id)).status === 'running' ? true : undefined));
    return { taskId, run: created as Json, runId: created.id as string, token: (await contextOf(created.id)).mcp.token as string };
  };
  /** An MCP client called `name`, with a key or a run token, on the gateway's `/internal/mcp` or the public `/mcp`. */
  const connect = async (credential: string, name = 'opencode', headers: Record<string, string> = {}, path = '/internal/mcp') => {
    const client = new Client({ name, version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${credential}`, ...headers } } }));
    clients.push(client);
    return client;
  };
  const ACCEPT = 'application/json, text/event-stream';
  const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'opencode', version: '1' } } };
  const call = (client: Client, name: string, args: Json = {}) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const reportWorker = (...harnesses: string[]) => {
    const until = String(Date.now() + 120_000);
    return t.redis.hset(AVAILABLE, ...harnesses.flatMap((harness) => [`${harness}|${WORKER}`, until]), `sandbox:docker|${WORKER}`, until);
  };

  beforeAll(async () => {
    t = await startTestApp();
    await t.redis.del(AVAILABLE);
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Registry')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; rootId: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
  });
  afterAll(async () => {
    await t?.redis.del(AVAILABLE);
    await t?.close();
  });

  it("reads MCP clients by the names their products send, so an assistant's tasks reach its next_task", async () => {
    const forChatgpt = await newTask('Summarize the launch notes', { assignee: 'agent:chatgpt' });
    const forCopilot = await newTask('Fix the build', { assignee: 'agent:github-copilot' });
    const forAcme = await newTask('Sync the CRM', { assignee: 'agent:acme-sync' });

    const chatgpt = await connect(alex.key, 'openai-mcp');
    expect(json(await call(chatgpt, 'next_task'))).toMatchObject({ you: 'agent:chatgpt', task: { id: forChatgpt } });
    const keys = async () => (await alex.agent.get(`/v1/workspaces/${ws}/api-keys`).expect(200)).body as Json[];
    expect((await keys())[0]!.lastUsedBy).toEqual({ id: 'chatgpt', name: 'ChatGPT' });

    const vscode = await connect(alex.key, 'Visual Studio Code');
    expect(json(await call(vscode, 'next_task'))).toMatchObject({ you: 'agent:github-copilot', task: { id: forCopilot } });

    // A client the registry doesn't know keeps its own name.
    const acme = await connect(alex.key, 'Acme Sync');
    expect(json(await call(acme, 'next_task'))).toMatchObject({ you: 'agent:acme-sync', task: { id: forAcme } });
    expect((await keys())[0]!.lastUsedBy).toEqual({ id: 'acme-sync', name: 'Acme Sync' });
    // And the Claude client the web app once used as an id is Claude.
    const claude = await connect(alex.key, 'claude-ai');
    expect(json(await call(claude, 'next_task'))).toMatchObject({ you: 'agent:claude', task: null });
  });

  it('groups the tools for the agent rules page, and takes only Allowed or Off for webfetch', async () => {
    const path = `/v1/workspaces/${ws}/tool-rules`;
    const tools = (await alex.agent.get(path).expect(200)).body.tools as Json[];
    expect([...new Set(tools.map((tool) => tool.group.id))]).toEqual(['read', 'write', 'design', 'images', 'restore', 'tasks', 'data', 'plugins', 'routines', 'chats', 'instructions', 'memory', 'skills', 'shell', 'code', 'git', 'secrets', 'web', 'lookups', 'post', 'helpers']);
    // The built-in lookups (contracts/lookups.md, "Rules"): a group of their own, each by its category, running by default.
    expect(tools.find((tool) => tool.tool === 'company_lookup')).toMatchObject({ group: { id: 'lookups', title: 'Use built-in lookups' }, category: 'Lead gen', default: 'allowed' });
    expect(tools.find((tool) => tool.tool === 'webfetch')).toEqual({
      tool: 'webfetch',
      title: 'Sandbox internet access',
      source: 'sandbox',
      readOnly: false,
      group: { id: 'web', title: 'Search and read the web' },
      default: 'off',
      takes: ['allowed', 'off'],
    });
    // Commands in a sandbox run by default (Auto); a rewrite of a pushed branch asks.
    expect(tools.find((tool) => tool.tool === 'shell')).toMatchObject({ default: 'allowed', takes: ['allowed', 'ask', 'off'] });
    expect(tools.find((tool) => tool.tool === 'git_force_push')).toMatchObject({ group: { id: 'git' }, default: 'ask', takes: ['allowed', 'ask', 'off'] });
    expect(tools.find((tool) => tool.tool === 'read_file')).toMatchObject({ default: 'allowed' });
    // The web tools (contracts/web-tools.md) sit in the same group, and run by default.
    expect(tools.filter((tool) => tool.group.id === 'web').map((tool) => [tool.tool, tool.default])).toEqual([['webfetch', 'off'], ['web_search', 'allowed'], ['web_fetch', 'allowed']]);
    expect((await alex.agent.get(path).expect(200)).body.defaults).toMatch(/^Changes that can be undone are allowed: .*Searching and reading the web runs; a sandbox's own internet access is off\. Deleting a chat, merging, .* ask\. On a person's Mac, commands and edits outside the drive ask\.$/);
    expect(tools.filter((tool) => tool.group.id === 'read').map((tool) => tool.tool)).toEqual([
      'list_files', 'read_file', 'search_files', 'list_versions', 'search', 'grep_files', 'workspace_map', 'describe_folder', 'list_tasks', 'get_task', 'next_task', 'get_instructions', 'read', 'glob', 'grep', 'skill',
      'list_comments',
      // contracts/design.md: the design tools that only read.
      'design_get_info', 'design_get_layers', 'design_get_html', 'design_check', 'design_screenshot',
      // contracts/documents.md.
      'read_document',
      // contracts/agents-anywhere.md, "GitHub tools".
      'list_pull_requests', 'get_pull_request', 'get_checks', 'list_review_threads',
    ]);

    for (const personal of [false, true]) {
      const refused = await alex.agent.put(path).send({ tool: 'webfetch', rule: 'ask', personal }).expect(400);
      expect(refused.body.error).toEqual({ code: 'invalid', message: "webfetch can only be Allowed or Off: a sandbox can't ask before each connection." });
    }
    await alex.agent.put(path).send({ tool: 'webfetch', rule: 'allowed' }).expect(200);
    await alex.agent.put(path).send({ tool: 'webfetch', rule: 'off', personal: true }).expect(200);
    // Other tools still take Ask.
    await alex.agent.put(path).send({ tool: 'shell', rule: 'ask' }).expect(200);
    await alex.agent.delete(`${path}/webfetch`).expect(204);
    await alex.agent.delete(`${path}/webfetch?personal=true`).expect(204);
    await alex.agent.delete(`${path}/shell`).expect(204);
    // Signed out, nothing.
    await t.browser().get(path).expect(401);
  });

  it("gives runs webfetch as Allowed or Off, never Ask: Off when nothing allows it, and old stored Asks too", async () => {
    const rules = `/v1/workspaces/${ws}/tool-rules`;
    const rulesOf = async (body: Json) => {
      const { runId } = await startedRun(body);
      const context = await contextOf(runId);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
      return context.rules as Json;
    };
    // Nothing set: Off, written out, so no runner or runner falls back to Ask.
    expect((await rulesOf({ agent: 'otterflo' })).webfetch).toBe('off');
    // Full access opens it, as it opens every tool that isn't Off. Every sandbox tool's rule is written out.
    const open = { shell: 'allowed', edit: 'allowed', read: 'allowed', webfetch: 'allowed', git_push: 'allowed', git_force_push: 'allowed' };
    expect(await rulesOf({ agent: 'otterflo', mode: 'full_access' })).toEqual({ '*': 'allowed', ...open });
    // A workspace `*` of Ask can't make it ask.
    await alex.agent.put(rules).send({ tool: '*', rule: 'ask' }).expect(200);
    expect(await rulesOf({ agent: 'otterflo' })).toEqual({ '*': 'ask', webfetch: 'off', shell: 'ask', edit: 'ask', read: 'ask', git_push: 'ask', git_force_push: 'ask' });
    await alex.agent.delete(`${rules}/*`).expect(204);
    // Allowed as set.
    await alex.agent.put(rules).send({ tool: 'webfetch', rule: 'allowed' }).expect(200);
    expect((await rulesOf({ agent: 'otterflo' })).webfetch).toBe('allowed');
    // An Ask stored before the API refused it reads as Off, and the migration makes it Off.
    await t.db.query(`UPDATE tool_rules SET rule = 'ask' WHERE workspace_id = $1 AND tool = 'webfetch'`, [ws]);
    expect((await rulesOf({ agent: 'otterflo' })).webfetch).toBe('off');
    const queryRunner = t.app.get<DataSource>(getDataSourceToken()).createQueryRunner();
    try {
      await new WebfetchAskToOff1795370000202().up(queryRunner);
    } finally {
      await queryRunner.release();
    }
    expect((await t.db.query(`SELECT rule FROM tool_rules WHERE workspace_id = $1 AND tool = 'webfetch'`, [ws])).rows).toEqual([{ rule: 'off' }]);
    await alex.agent.delete(`${rules}/webfetch`).expect(204);
  });

  it("points every run's context at /internal/mcp: the built-in agent works in a sandbox too", async () => {
    const builtIn = await startedRun();
    expect((await contextOf(builtIn.runId)).mcp.url).toBe(`${process.env.API_PUBLIC_URL}/internal/mcp`);
    await alex.agent.post(`/v1/runs/${builtIn.runId}/stop`).expect(202);
    await reportWorker('opencode');
    try {
      const sandboxed = await startedRun({ agent: 'opencode' });
      expect((await contextOf(sandboxed.runId)).mcp.url).toBe(`${process.env.API_PUBLIC_URL}/internal/mcp`);
      await alex.agent.post(`/v1/runs/${sandboxed.runId}/stop`).expect(202);
    } finally {
      await t.redis.hdel(AVAILABLE, `opencode|${WORKER}`, `sandbox:docker|${WORKER}`);
    }
  });

  it('starts Codex in development once a runner has it, when DEV_VERIFIED_AGENTS names it', async () => {
    const codexOf = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/agents`).expect(200)).body as Json[]).find((agent) => agent.id === 'codex')!;
    // Verified here, but no runner has its image yet.
    expect(await codexOf()).toMatchObject({ available: false, unavailableReason: 'no_sandbox' });
    await reportWorker('codex');
    try {
      expect(await codexOf()).toMatchObject({ available: true, unavailableReason: null, enabled: true });
      const taskId = await newTask('Try Codex');
      const created = (await start(taskId, { agent: 'codex' }).expect(201)).body;
      expect(created).toMatchObject({ agent: { id: 'codex', harness: 'codex' }, sandbox: { kind: 'docker' } });
      await alex.agent.post(`/v1/runs/${created.id}/stop`).expect(202);
    } finally {
      await t.redis.hdel(AVAILABLE, `codex|${WORKER}`, `sandbox:docker|${WORKER}`);
    }
    // Other unverified agents stay off.
    const cursor = ((await alex.agent.get(`/v1/workspaces/${ws}/agents`).expect(200)).body as Json[]).find((agent) => agent.id === 'cursor')!;
    expect(cursor).toMatchObject({ available: false, unavailableReason: 'unverified' });
  });

  it("costs a run token's warm call one query: the run, its person and their membership, read together", async () => {
    const { runId, token } = await startedRun();
    const agent = await connect(token);
    // The first call reads the rules, the team, a storage token and the workspace's repo mounts (is the path in a
    // repo? contracts/github.md, "Agents' file tools in a repo folder"), and keeps them a few seconds.
    const cold = await queriesDuring(() => call(agent, 'list_files', { path: '/General' }));
    expect(cold.length).toBeLessThanOrEqual(7);
    const warm = await fewestQueries(() => call(agent, 'list_files', { path: '/General' }));
    expect(warm, warm.join('\n')).toHaveLength(1);
    expect(warm[0]).toMatch(/FROM "runs" r/);

    // A key reads its owner's membership once per call, in one statement, not once per check.
    const keyed = await connect(alex.key, 'claude-code');
    await call(keyed, 'list_files', { path: '/General' });
    const byKey = await fewestQueries(() => call(keyed, 'list_files', { path: '/General' }));
    expect(byKey.filter((text) => /workspace_members/i.test(text) && !/^\s*update/i.test(text))).toHaveLength(1);
    // Better Auth checks the key (a read and its counters), then the key's person and their membership.
    expect(byKey.length, byKey.join('\n')).toBeLessThanOrEqual(5);

    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
  });

  it('applies a rule changed here to the next call, though the run keeps its rules a few seconds', async () => {
    const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'full_access' });
    const agent = await connect(token);
    expect((await call(agent, 'write_file', { path: '/General/first.md', content: 'x' })).isError).toBeFalsy();
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'off' }).expect(200);
    const off = await call(agent, 'write_file', { path: '/General/first.md', content: 'y' });
    expect(off.isError).toBe(true);
    expect(off.content[0]!.text).toMatch(/off/i);
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/write_file`).expect(204);
    expect((await call(agent, 'write_file', { path: '/General/first.md', content: 'z' })).isError).toBeFalsy();
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it("answers a run's token only on the gateway's /internal/mcp, the built-in agent's too; keys use either", async () => {
    await reportWorker('opencode');
    try {
      const coding = await startedRun({ agent: 'opencode' });
      const builtIn = await startedRun();
      for (const { token } of [coding, builtIn]) {
        // Public /mcp: refused, whatever the letter case of the path.
        for (const path of ['/mcp', '/MCP']) {
          const refused = await t.browser().post(path).set({ accept: ACCEPT, authorization: `Bearer ${token}` }).send(initialize).expect(403);
          expect(refused.body.error).toEqual({ code: 'forbidden', message: expect.stringMatching(/^This run works in a sandbox, so it reaches the MCP server through the sandbox gateway only/) });
        }
        await t.browser().delete('/mcp').set({ authorization: `Bearer ${token}`, 'mcp-session-id': 'whatever' }).expect(403);
        // The gateway's path: the same server.
        expect(json(await call(await connect(token, 'otterflo-agent'), 'list_tasks')).tasks).toEqual(expect.any(Array));
      }
      for (const { runId } of [coding, builtIn]) await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    } finally {
      await t.redis.hdel(AVAILABLE, `opencode|${WORKER}`, `sandbox:docker|${WORKER}`);
    }
    // API keys work on both.
    for (const path of ['/mcp', '/internal/mcp']) expect(json(await call(await connect(alex.key, 'claude-code', {}, path), 'list_tasks')).tasks).toEqual(expect.any(Array));
  });

  it('has no approval grants: an X-Otterflo-Approval header with an allowed card does nothing, and the call asks again', async () => {
    await reportWorker('opencode');
    try {
      // The built-in agent once sent this header when it resumed; no run can now. In Ask before changes, write_file asks.
      const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'ask_before_changes' });
      // A card the person allowed, not yet used.
      const approvalId = randomUUID();
      await emit(runId, 'approval.requested', {
        approval: { id: approvalId, runId, tool: 'write_file', title: 'Save plan.md', details: 'Otterflo wants to save it.', input: {}, requestedFor: alex.userId, status: 'pending' },
      });
      await eventually(async () => ((await pending()).some((card) => card.id === approvalId) ? true : undefined));
      await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);

      const sandbox = await connect(token, 'otterflo-agent', { 'X-Otterflo-Approval': approvalId });
      const held = call(sandbox, 'write_file', { path: '/General/plan.md', content: '# Plan' });
      const card = await heldCard('write_file', runId);
      expect(card.id).not.toBe(approvalId);
      await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(200);
      expect((await held).isError).toBe(true);
      expect((await t.db.query(`SELECT used_at FROM approvals WHERE id = $1`, [approvalId])).rows[0].used_at).toBeNull();
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    } finally {
      await t.redis.hdel(AVAILABLE, `opencode|${WORKER}`, `sandbox:docker|${WORKER}`);
    }
  });
});
