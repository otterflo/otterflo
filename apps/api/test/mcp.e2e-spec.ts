import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('MCP server (e2e)', () => {
  let t: TestApp;
  let workspaceId: string;
  let key: string;
  let ownerId: string;
  let client: Client;

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = (result: ToolResult) => JSON.parse(result.content[0]!.text);

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Priya Shah');
    ownerId = owner.userId;
    workspaceId = (await t.createWorkspace(owner.agent, 'Agents')).id;
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201);
    key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key;

    client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${key}` } },
      }),
    );
  });
  afterAll(async () => {
    await client?.close();
    await t?.close();
  });

  it('initializes with instructions and lists the six file tools, then the task tools', async () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'otterflo' });
    expect(client.getInstructions()).toMatch(/\/General\/notes\.md/);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'list_files',
      'read_file',
      'write_file',
      'search_files',
      'list_versions',
      'restore_version',
      // test/tasks-mcp.e2e-spec.ts covers these.
      'list_tasks',
      'get_task',
      'create_task',
      'update_task',
      'next_task',
    ]);
  });

  it('writes, reads, lists, searches, versions and restores files as "Claude Code for Priya Shah"', async () => {
    const created = json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\n' }));
    expect(created).toEqual({ path: '/General/notes/plan.md', version: 1, size: 7, created: true });

    // The storage service saw the agent in the token, and recorded it.
    const access = t.storage.seenAccess.at(-1)!;
    expect(access.author).toEqual({ userId: ownerId, name: 'Priya Shah', agent: { id: 'claude-code', name: 'Claude Code' } });
    expect(access.roots).toEqual({ '*': ['list', 'read', 'write'] });

    const updated = json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\nShip it.\n', baseVersion: 1 }));
    expect(updated).toMatchObject({ version: 2, created: false });
    // Without baseVersion, the latest version is the base.
    expect(json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\nShip it today.\n' })).version).toBe(3);

    const stale = await call('write_file', { path: '/General/notes/plan.md', content: 'old', baseVersion: 1 });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toMatch(/It is now at version 3 .*Claude Code for Priya Shah/);

    const read = await call('read_file', { path: '/general/NOTES/plan.md' });
    expect(json(read)).toMatchObject({ path: '/General/notes/plan.md', version: 3, updatedBy: 'Claude Code for Priya Shah' });
    expect(read.content[1]!.text).toBe('# Plan\nShip it today.\n');
    expect((await call('read_file', { path: '/General/notes/plan.md', version: 1 })).content[1]!.text).toBe('# Plan\n');

    const listing = json(await call('list_files'));
    expect(listing.entries.map((e: { path: string }) => e.path)).toEqual(['/General', '/General/notes', '/Marketing']);
    const deep = json(await call('list_files', { path: '/General', depth: 3 }));
    expect(deep.entries).toEqual([
      expect.objectContaining({ path: '/General/notes', kind: 'folder' }),
      expect.objectContaining({ path: '/General/notes/plan.md', kind: 'file', version: 3, size: 22 }),
    ]);

    const found = json(await call('search_files', { query: 'PLAN' }));
    expect(found.matches.map((m: { path: string }) => m.path)).toEqual(['/General/notes/plan.md']);

    const restored = json(await call('restore_version', { path: '/General/notes/plan.md', version: 1 }));
    expect(restored).toEqual({ path: '/General/notes/plan.md', version: 4, restoredFrom: 1 });
    const versions = json(await call('list_versions', { path: '/General/notes/plan.md' }));
    expect(versions.versions.map((v: { version: number }) => v.version)).toEqual([4, 3, 2, 1]);
    expect(versions.versions[0]).toMatchObject({ restoredFrom: 1, by: 'Claude Code for Priya Shah' });
  });

  it('returns tool errors an agent can act on', async () => {
    const noTeam = await call('write_file', { path: '/Nope/a.md', content: 'x' });
    expect(noTeam).toMatchObject({ isError: true });
    expect(noTeam.content[0]!.text).toMatch(/no team folder "Nope"/);
    expect((await call('write_file', { path: '/General', content: 'x' })).isError).toBe(true);
    expect((await call('read_file', { path: '/General/missing.md' })).content[0]!.text).toMatch(/No file at/);
    expect((await call('read_file', { path: '/General/../x' })).content[0]!.text).toMatch(/cannot contain/);
    expect((await call('write_file', { path: '/General/new.md', content: 'x', baseVersion: 2 })).content[0]!.text).toMatch(/Leave out baseVersion/);
  });

  it('returns metadata only for binary files', async () => {
    const general = [...t.storage.nodes.values()].find((n) => n.workspaceId === workspaceId && n.name === 'General')!;
    const tokenRes = await t.browser().post(`/v1/workspaces/${workspaceId}/storage-token`).set({ Authorization: `Bearer ${key}` }).expect(200);
    await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${general.id}&name=logo.png`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenRes.body.token}`, 'content-type': 'image/png' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
    });
    const read = await call('read_file', { path: '/General/logo.png' });
    expect(read.content).toHaveLength(1);
    expect(json(read)).toMatchObject({ path: '/General/logo.png', mediaType: 'image/png', note: expect.stringMatching(/Binary/) });
  });

  it('needs a valid API key, keeps sessions per key, and ends them on DELETE', async () => {
    const http = t.browser();
    const body = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '1' } } };
    const accept = 'application/json, text/event-stream';

    const noKey = await http.post('/mcp').set('accept', accept).send(body).expect(401);
    expect(noKey.headers['www-authenticate']).toMatch(/Bearer/);
    await http.post('/mcp').set('accept', accept).set('authorization', 'Bearer ofk_wrong').send(body).expect(401);

    const init = await http.post('/mcp').set('accept', accept).set('authorization', `Bearer ${key}`).send(body).expect(200);
    const sessionId = init.headers['mcp-session-id'] as string;
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(init.body.result.serverInfo.name).toBe('otterflo');

    const headers = { accept, authorization: `Bearer ${key}`, 'mcp-session-id': sessionId, 'mcp-protocol-version': '2025-06-18' };
    const listed = await http.post('/mcp').set(headers).send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_files', arguments: { path: '/' } } }).expect(200);
    expect(JSON.parse(listed.body.result.content[0].text).path).toBe('/');
    // A client the agent registry knows is that agent: Codex's MCP client is Codex.
    expect(t.storage.seenAccess.at(-1)!.author.agent).toEqual({ id: 'codex', name: 'Codex' });

    await http.get('/mcp').set(headers).expect(405);
    await http.post('/mcp').set({ ...headers, 'mcp-session-id': '00000000-0000-4000-8000-000000000000' }).send({ jsonrpc: '2.0', id: 3, method: 'tools/list' }).expect(404);
    await http.delete('/mcp').set(headers).expect(200);
    await http.post('/mcp').set(headers).send({ jsonrpc: '2.0', id: 4, method: 'tools/list' }).expect(404);
  });
});
