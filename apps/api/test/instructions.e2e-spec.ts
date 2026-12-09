// Agent instructions (contracts/agents-anywhere.md, "Instructions"): the workspace's and each
// person's own, with versions, over REST; a team's, which is its folder's AGENTS.md; all three in
// the generated AGENTS.md; get_instructions and update_instructions (on an MCP server made by
// createMcpServer, in memory, as the MCP controller makes it for a key); requests that owners
// and admins approve or deny, first answer counting, in the Inbox; and the file tools refusing a
// team's instructions file.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('agent instructions (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let marketing: Json;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const path = (scope = '') => `/v1/workspaces/${ws}/instructions${scope}`;
  /** An MCP client for a person's key, with the instruction tools as the MCP controller wires them. */
  const mcpFor = async (person: Person) => {
    const { createMcpServer } = await import('../src/mcp/lib/mcp-server.js');
    const { InstructionToolsService } = await import('../src/instructions/services/instruction-tools.service.js');
    const tools = t.app.get(InstructionToolsService);
    const actor = { userId: person.userId, name: person.email.startsWith('sam') ? 'Sam Taylor' : 'Alex Morgan', email: person.email, image: null, apiKey: { id: 'key', name: 'Tests', workspaceId: ws }, activeWorkspaceId: ws };
    const caller = { actor, agent: { id: 'claude-code', name: 'Claude Code' }, run: null, team: async () => null, signal: new AbortController().signal };
    const none = undefined;
    // The other toolsets aren't these tests'; the instruction tools are the last argument.
    const server = createMcpServer(() => Promise.reject(new Error('No files here.')), none, none, none, none, none, none, none, none, none, none, none, none, none, () => tools.for(caller));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'claude-code', version: '1' });
    await client.connect(clientSide);
    clients.push(client);
    return client;
  };
  const call = async (client: Client, name: string, args: Json) => (await client.callTool({ name, arguments: args })) as ToolResult;
  const ok = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const inbox = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/instructions${query}`).expect(200)).body as Json[];
  const storageToken = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const filesOf = async (person: Person) => {
    const { WorkspaceFiles } = await import('../src/mcp/lib/workspace-files.js');
    const { StoragePublicClient } = await import('../src/storage/services/storage-public.client.js');
    return new WorkspaceFiles(t.app.get(StoragePublicClient).withToken(await storageToken(person)));
  };
  const generationOf = async (person: Person) => Number((await t.redis.get(`otterflo:agent-files:gen:${ws}:${person.userId}`)) ?? 0);

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await (await filesOf(alex)).writeFile({ path: '/Marketing/notes.md', content: 'Campaign notes.' });
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it("keeps the workspace's instructions and each person's own, with every version", async () => {
    expect((await sam.agent.get(path()).expect(200)).body).toEqual({
      workspace: { scope: 'workspace', team: null, content: '', version: 0, updatedAt: null, updatedBy: null },
      personal: { scope: 'personal', team: null, content: '', version: 0, updatedAt: null, updatedBy: null },
    });
    const first = (await alex.agent.put(path('/workspace')).send({ content: 'Write in American English.' }).expect(200)).body;
    expect(first).toMatchObject({ content: 'Write in American English.', version: 1, updatedBy: { userId: alex.userId, name: 'Alex Morgan', agent: null } });
    await sam.agent.put(path('/workspace')).send({ content: 'Mine now.' }).expect(403);
    expect((await sam.agent.put(path('/personal')).send({ content: 'I like short answers.' }).expect(200)).body).toMatchObject({ version: 1 });
    const stale = (await alex.agent.put(path('/workspace')).send({ content: 'Again.', baseVersion: 0 }).expect(409)).body;
    expect(stale.error).toMatchObject({ code: 'conflict', version: 1 });
    expect((await alex.agent.put(path('/workspace')).send({ content: 'x'.repeat(8_001) }).expect(400)).body.error.message).toMatch(/at most 8,000 characters/);
    await alex.agent.put(path('/workspace')).send({ content: 'Write in American English. Keep it short.', baseVersion: 1 }).expect(200);
    const versions = (await sam.agent.get(path('/workspace/versions')).expect(200)).body as Json[];
    expect(versions.map((v) => [v.version, v.content])).toEqual([
      [2, 'Write in American English. Keep it short.'],
      [1, 'Write in American English.'],
    ]);
    const restored = (await alex.agent.post(path('/workspace/restore')).send({ version: 1 }).expect(200)).body;
    expect(restored).toMatchObject({ version: 3, content: 'Write in American English.' });
    expect((await alex.agent.get(path('/workspace/versions?limit=1')).expect(200)).body).toEqual([expect.objectContaining({ version: 3, restoredFrom: 1, reason: 'Restored version 1.' })]);
    expect((await sam.agent.get(path('/personal/versions')).expect(200)).body.map((v: Json) => v.content)).toEqual(['I like short answers.']);
    await alex.agent.post(path('/workspace/restore')).send({ version: 9 }).expect(404);
    // Signed in only; a team's is its file, in Files.
    await request(t.url).put(path('/personal')).set('Authorization', `Bearer ${sam.key}`).send({ content: 'x' }).expect(403);
    await sam.agent.put(path('/team')).send({ content: 'x' }).expect(400);
    await sam.agent.get(path('/team/versions')).expect(400);
    await sam.agent.put(path('/nonsense')).send({ content: 'x' }).expect(400);
  });

  it('puts all three layers in the generated AGENTS.md', async () => {
    // People write a team's instructions in Files: through storage, as any document.
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${marketing.rootId}&name=AGENTS.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await storageToken(alex)}`, 'content-type': 'text/markdown' },
      body: 'Write for people, not search engines.\n',
    });
    expect(res.status).toBeLessThan(300);
    const files = (await sam.agent.get(`/v1/workspaces/${ws}/agent-files`).expect(200)).body;
    const text = files.files[0].content as string;
    expect(text).toContain('## Instructions for every agent\n\nWrite in American English.\n');
    expect(text).toContain("## Your teams' instructions\n\n### Marketing\n\nWrite for people, not search engines.\n");
    expect(text).toContain('## Your own instructions\n\nI like short answers.\n');
  });

  it("gives an agent its person's layers, each saying how it changes", async () => {
    const client = await mcpFor(sam);
    const { layers } = ok(await call(client, 'get_instructions', {}));
    // Changes run by default (Auto, contracts/agent-runs.md, "Run modes"); a member's change to the workspace's own still asks.
    expect(layers.map((one: Json) => [one.scope, one.team?.name ?? null, one.version, one.change])).toEqual([
      ['workspace', null, 3, 'asks'],
      ['team', 'General', 0, 'now'],
      ['team', 'Marketing', 1, 'now'],
      ['personal', null, 1, 'now'],
    ]);
    expect(layers[2]).toMatchObject({ content: 'Write for people, not search engines.\n', updatedBy: { name: 'Alex Morgan' } });
    expect(ok(await call(client, 'get_instructions', { scope: 'personal' })).layers).toEqual([expect.objectContaining({ scope: 'personal', content: 'I like short answers.' })]);
    expect((await call(client, 'get_instructions', { team: 'Finance' })).content[0]!.text).toBe("Finance isn't a team you can reach.");
  });

  it("changes the person's own at once, and their files follow", async () => {
    const client = await mcpFor(sam);
    const before = await generationOf(sam);
    const done = ok(await call(client, 'update_instructions', { scope: 'personal', patch: [{ find: 'short', replace: 'short, plain' }], reason: 'Sam said so.', baseVersion: 1 }));
    expect(done).toEqual({ status: 'done', version: 2 });
    expect(await generationOf(sam)).toBeGreaterThan(before);
    const [latest] = (await sam.agent.get(path('/personal/versions')).expect(200)).body as Json[];
    expect(latest).toMatchObject({ version: 2, content: 'I like short, plain answers.', reason: 'Sam said so.', createdBy: { userId: sam.userId, agent: { id: 'claude-code', name: 'Claude Code' } } });
    const stale = await call(client, 'update_instructions', { scope: 'personal', content: 'x', reason: 'y', baseVersion: 1 });
    expect(stale).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('changed since version 1: they are at version 2 now') }] });
  });

  it("asks the owners and admins for a member's change to the workspace's; the first answer counts", async () => {
    const client = await mcpFor(sam);
    const waiting = ok(await call(client, 'update_instructions', { scope: 'workspace', patch: [{ find: 'American English.', replace: 'American English, plainly.' }], reason: 'Plainer.' }));
    expect(waiting).toEqual({
      status: 'waiting',
      requestId: expect.any(String),
      message: "Alex Morgan or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on.",
    });
    const [item] = await inbox(alex, '?status=open');
    expect(item).toMatchObject({
      id: waiting.requestId,
      kind: 'instructions_request',
      scope: 'workspace',
      team: null,
      diff: '- Write in American English.\n+ Write in American English, plainly.',
      reason: 'Plainer.',
      asker: { person: { userId: sam.userId, name: 'Sam Taylor' }, agent: { id: 'claude-code', name: 'Claude Code' } },
      status: 'pending',
    });
    expect((await inbox(dana, '?status=open')).map((one) => one.id)).toEqual([waiting.requestId]);
    expect(await inbox(sam, '?status=open')).toEqual([expect.objectContaining({ id: waiting.requestId, kind: 'instructions_outcome', status: 'pending' })]);
    await sam.agent.post(path(`/requests/${waiting.requestId}/approve`)).send({}).expect(404);
    await request(t.url).post(path(`/requests/${waiting.requestId}/approve`)).set('Authorization', `Bearer ${dana.key}`).send({}).expect(403);

    const approved = (await dana.agent.post(path(`/requests/${waiting.requestId}/approve`)).send({ message: 'Good one.' }).expect(200)).body;
    expect(approved).toMatchObject({ status: 'approved', decidedBy: { userId: dana.userId, name: 'Dana Brooks' }, version: 4, message: 'Good one.' });
    expect((await alex.agent.post(path(`/requests/${waiting.requestId}/approve`)).send({}).expect(409)).body.error.message).toBe('This request was answered already.');
    const [v4] = (await alex.agent.get(path('/workspace/versions?limit=1')).expect(200)).body as Json[];
    expect(v4).toMatchObject({ content: 'Write in American English, plainly.', reason: 'Plainer.', createdBy: { userId: sam.userId, agent: { name: 'Claude Code' } }, approvedBy: { userId: dana.userId } });
    // Out of everyone's open requests; Dana answered it; Sam's outcome waits until marked done.
    expect(await inbox(alex, '?status=open')).toEqual([]);
    expect((await inbox(dana, '?status=handled')).map((one) => one.id)).toEqual([waiting.requestId]);
    expect(await inbox(sam, '?status=open')).toEqual([expect.objectContaining({ kind: 'instructions_outcome', status: 'approved' })]);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ all: true }).expect(200)).body).toEqual({ requestIds: [waiting.requestId] });
    expect(await inbox(sam, '?status=open')).toEqual([]);
  });

  it("asks for a team's change too where the workspace set Ask, and the asker hears a denial", async () => {
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_instructions', rule: 'ask' }).expect(200);
    const client = await mcpFor(sam);
    const waiting = ok(await call(client, 'update_instructions', { scope: 'team', team: 'marketing', content: 'Write for search engines.', reason: 'Traffic.', baseVersion: 1 }));
    expect(waiting.message).toBe("Alex Morgan or another admin approves changes to the Marketing team's instructions. It waits in their Inbox; carry on.");
    expect((await inbox(alex, '?status=open'))[0]).toMatchObject({ scope: 'team', team: { id: marketing.id, name: 'Marketing' }, diff: '- Write for people, not search engines.\n+ Write for search engines.' });
    await alex.agent.post(path(`/requests/${waiting.requestId}/deny`)).send({ message: 'We write for people.' }).expect(200);
    expect(await inbox(sam, '?status=open')).toEqual([expect.objectContaining({ status: 'denied', message: 'We write for people.', decidedBy: { userId: alex.userId, name: 'Alex Morgan' } })]);
    const file = await (await filesOf(sam)).readFile({ path: '/Marketing/AGENTS.md' });
    expect(file.text).toBe('Write for people, not search engines.\n');
    await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ all: true }).expect(200);
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/update_instructions?personal=false`).expect(204);
  });

  it("refuses to apply a patch that no longer matches, and expires a request after its time", async () => {
    const client = await mcpFor(sam);
    const patched = ok(await call(client, 'update_instructions', { scope: 'workspace', patch: [{ find: 'plainly', replace: 'clearly' }], reason: 'Clearer.' }));
    await alex.agent.put(path('/workspace')).send({ content: 'Write in American English.' }).expect(200);
    const conflict = (await alex.agent.post(path(`/requests/${patched.requestId}/approve`)).send({}).expect(409)).body;
    expect(conflict.error.message).toBe('The instructions changed since this was asked.');
    // It still waits, and can be denied.
    await alex.agent.post(path(`/requests/${patched.requestId}/deny`)).send({}).expect(200);

    const late = ok(await call(client, 'update_instructions', { scope: 'workspace', content: 'Anything.', reason: 'Later.' }));
    await t.db.query(`UPDATE instruction_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`, [late.requestId]);
    expect((await alex.agent.post(path(`/requests/${late.requestId}/approve`)).send({}).expect(409)).body.error.message).toBe('This request expired.');
    expect((await inbox(alex, '?status=open')).map((one) => one.id)).not.toContain(late.requestId);
    expect((await inbox(sam)).find((one) => one.id === late.requestId)).toMatchObject({ status: 'expired', kind: 'instructions_outcome', doneAt: null });
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ all: true }).expect(200)).body.requestIds).toEqual(expect.arrayContaining([late.requestId, patched.requestId]));
  });

  it("applies at once where the rule allows it, as the person's agent, and refuses where it is Off", async () => {
    const client = await mcpFor(sam);
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_instructions', rule: 'allowed' }).expect(200);
    const done = ok(await call(client, 'update_instructions', { scope: 'team', team: 'MKT', patch: [{ find: 'people', replace: 'our readers' }], reason: 'Our words.' }));
    expect(done).toEqual({ status: 'done', version: 2 });
    const files = await filesOf(sam);
    expect((await files.readFile({ path: '/Marketing/AGENTS.md' })).text).toBe('Write for our readers, not search engines.\n');
    expect((await files.listVersions({ path: '/Marketing/AGENTS.md' })).versions[0]).toMatchObject({ version: 2, by: 'Claude Code for Sam Taylor' });
    // General had no AGENTS.md: it is made.
    expect(ok(await call(client, 'update_instructions', { scope: 'team', team: 'General', content: 'Be kind.', reason: 'A start.', baseVersion: 0 }))).toEqual({ status: 'done', version: 1 });
    // The workspace's own stays the owners' and admins': a member's change asks, even where the rule allows it.
    const workspaceBefore = (await alex.agent.get(`/v1/workspaces/${ws}/instructions`).expect(200)).body.workspace.version as number;
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_instructions', rule: 'allowed', personal: true }).expect(200);
    const asked = ok(await call(client, 'update_instructions', { scope: 'workspace', content: 'Anything goes.', reason: 'Mine now.' }));
    expect(asked).toMatchObject({ status: 'waiting', requestId: expect.any(String) });
    expect((await alex.agent.get(`/v1/workspaces/${ws}/instructions`).expect(200)).body.workspace.version).toBe(workspaceBefore);
    await alex.agent.post(path(`/requests/${asked.requestId}/deny`)).send({}).expect(200);
    await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ requestIds: [asked.requestId] }).expect(200);
    await sam.agent.delete(`/v1/workspaces/${ws}/tool-rules/update_instructions?personal=true`).expect(204);
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/update_instructions?personal=false`).expect(204);

    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_instructions', rule: 'off', personal: true }).expect(200);
    expect((await call(client, 'update_instructions', { scope: 'personal', content: 'x', reason: 'y' })).content[0]!.text).toMatch(/turned off/);
    await sam.agent.delete(`/v1/workspaces/${ws}/tool-rules/update_instructions?personal=true`).expect(204);
    expect((await call(client, 'update_instructions', { scope: 'team', team: 'Finance', content: 'x', reason: 'y' })).content[0]!.text).toBe("Finance isn't a team you can reach.");
  });

  it("lets an owner's key ask where the workspace set Ask, and the owner approve their own request", async () => {
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_instructions', rule: 'ask' }).expect(200);
    const client = await mcpFor(alex);
    const waiting = ok(await call(client, 'update_instructions', { scope: 'workspace', content: 'Write in American English. Cite sources.', reason: 'Sources matter.' }));
    expect(waiting.message).toBe("Dana Brooks or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on.");
    expect((await inbox(alex, '?status=open'))[0]).toMatchObject({ id: waiting.requestId, kind: 'instructions_request' });
    await alex.agent.post(path(`/requests/${waiting.requestId}/approve`)).send({}).expect(200);
    // Their own answer leaves nothing to mark done.
    expect(await inbox(alex, '?status=open')).toEqual([]);
    expect((await alex.agent.get(path()).expect(200)).body.workspace).toMatchObject({ content: 'Write in American English. Cite sources.' });
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/update_instructions?personal=false`).expect(204);
  });

  it("keeps the file tools off a team's instructions file, for agents", async () => {
    const files = await filesOf(sam);
    await expect(files.writeFile({ path: '/Marketing/AGENTS.md', content: 'Mine.' })).rejects.toThrow("/Marketing/AGENTS.md is the Marketing team's instructions. Change it with update_instructions.");
    await expect(files.writeFile({ path: '/marketing/agents.md', content: 'Mine.' })).rejects.toThrow('Change it with update_instructions.');
    await expect(files.restoreVersion({ path: '/Marketing/AGENTS.md', version: 1 })).rejects.toThrow('Change it with update_instructions.');
    expect(await files.writeFile({ path: '/Marketing/notes/AGENTS.md', content: 'A subfolder note.' })).toMatchObject({ created: true });
  });

  it("gives every run of the person's their own instructions, with the workspace's and their teams'", async () => {
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Notes' }).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const text = context.agentFiles.files[0].content as string;
    expect(text).toContain('## Instructions for every agent\n\nWrite in American English. Cite sources.\n');
    expect(text).toContain('### Marketing\n\nWrite for our readers, not search engines.\n');
    expect(text).toContain('## Your own instructions\n\nI like short, plain answers.\n');
  });

  it('lets a person suggest a change in Settings, which waits as an agent\'s does', async () => {
    const current = (await sam.agent.get(path()).expect(200)).body.workspace as Json;
    const wanted = `${current.content}\nUse metric units.`;
    const suggested = (await sam.agent.post(path('/requests')).send({ scope: 'workspace', content: wanted, baseVersion: current.version, reason: 'Our customers are in Europe.' }).expect(201)).body;
    expect(suggested.message).toMatch(/approves changes to the workspace's instructions\. It waits in their Inbox; carry on\.$/);
    const asked = (await inbox(dana, '?status=open')).find((item) => item.id === suggested.requestId);
    expect(asked).toMatchObject({ kind: 'instructions_request', scope: 'workspace', reason: 'Our customers are in Europe.', asker: { person: { userId: sam.userId, name: 'Sam Taylor' }, agent: null, device: null } });
    expect(asked!.diff).toContain('+ Use metric units.');
    expect((await dana.agent.post(path(`/requests/${suggested.requestId}/approve`)).send({ message: 'Good call.' }).expect(200)).body).toMatchObject({ status: 'approved' });
    const after = (await sam.agent.get(path()).expect(200)).body.workspace as Json;
    expect(after).toMatchObject({ content: wanted, updatedBy: { userId: sam.userId, name: 'Sam Taylor', agent: null } });
    expect((await inbox(sam, '?status=open')).find((item) => item.id === suggested.requestId)).toMatchObject({ kind: 'instructions_outcome', status: 'approved', message: 'Good call.' });
    await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ requestIds: [suggested.requestId] }).expect(200);

    // A team's file, for a team they are on only.
    const team = (await sam.agent.post(path('/requests')).send({ scope: 'team', teamId: marketing.id, content: 'Write for people first.', reason: 'Clearer.' }).expect(201)).body;
    expect((await inbox(alex, '?status=open')).find((item) => item.id === team.requestId)).toMatchObject({ scope: 'team', team: { id: marketing.id, name: 'Marketing' } });
    await alex.agent.post(path(`/requests/${team.requestId}/deny`)).send({}).expect(200);
    await sam.agent.post(`/v1/workspaces/${ws}/inbox/instructions/done`).send({ all: true }).expect(200);
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json;
    const finance = ((teams.teams ?? teams) as Json[]).find((one) => one.name === 'Finance')!;
    await sam.agent.post(path('/requests')).send({ scope: 'team', teamId: finance.id, content: 'x', reason: 'y' }).expect(404);

    // Owners and admins change the workspace's themselves; a reason, a change and a fresh version are needed; keys can't.
    expect((await dana.agent.post(path('/requests')).send({ scope: 'workspace', content: 'x', reason: 'y' }).expect(400)).body.error.message).toMatch(/yourself/);
    await sam.agent.post(path('/requests')).send({ scope: 'workspace', content: 'x', reason: ' ' }).expect(400);
    await sam.agent.post(path('/requests')).send({ scope: 'workspace', content: after.content, reason: 'Same.' }).expect(400);
    expect((await sam.agent.post(path('/requests')).send({ scope: 'workspace', content: 'x', reason: 'y', baseVersion: 0 }).expect(409)).body.error).toMatchObject({ code: 'conflict', version: after.version });
    await request(t.url).post(path('/requests')).set('Authorization', `Bearer ${sam.key}`).send({ scope: 'workspace', content: 'x', reason: 'y' }).expect(403);
  });

  it("drops a person's own instructions and requests when they leave", async () => {
    const client = await mcpFor(sam);
    ok(await call(client, 'update_instructions', { scope: 'workspace', content: 'Leaving soon.', reason: 'Bye.' }));
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${sam.userId}`).expect(204);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM agent_instructions WHERE user_id = $1`, [sam.userId])).rows[0].n).toBe(0);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM instruction_requests WHERE asked_by = $1`, [sam.userId])).rows[0].n).toBe(0);
  });
});
