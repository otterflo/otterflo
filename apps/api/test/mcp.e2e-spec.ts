import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_SESSIONS } from '../src/mcp/services/mcp-sessions.service.js';
import { MAX_READ_BYTES } from '../src/mcp/lib/workspace-files.js';
import { allowKeyWrites, startTestApp, type TestApp } from './setup/test-app.js';

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('MCP server (e2e)', () => {
  let t: TestApp;
  let workspaceId: string;
  let key: string;
  let ownerId: string;
  let owner: Awaited<ReturnType<TestApp['signUp']>>;
  let client: Client;

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = (result: ToolResult) => JSON.parse(result.content[0]!.text);

  beforeAll(async () => {
    t = await startTestApp();
    owner = await t.signUp('Alex Morgan');
    ownerId = owner.userId;
    workspaceId = (await t.createWorkspace(owner.agent, 'Agents')).id;
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201);
    key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key;
    // A key follows its person's rules, under which writes ask: Alex allows them here.
    await allowKeyWrites(owner.agent, workspaceId);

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
      // contracts/search.md.
      'search',
      'grep_files',
      // contracts/workspace-map.md, test/workspace-map.e2e-spec.ts.
      'workspace_map',
      'describe_folder',
      // test/tasks-mcp.e2e-spec.ts covers these.
      'list_tasks',
      'get_task',
      'create_task',
      'update_task',
      'next_task',
      // contracts/data-sources.md.
      'list_sources',
      'describe_source',
      'query_source',
      // contracts/routines.md.
      'list_routines',
      'create_routine',
      'update_routine',
      // contracts/product-api.md, "Pin, archive and delete", for keys and sign-ins: test/chat-pin-archive-delete.e2e-spec.ts covers these.
      'list_chats',
      'read_chat',
      'update_chat',
      'delete_chat',
      // contracts/design.md, "Comments": test/comments.e2e-spec.ts covers these.
      'list_comments',
      'add_comment',
      'reply_comment',
      'resolve_comment',
      // contracts/design.md, "Agents: the design tools": test/designs.e2e-spec.ts covers these.
      'design_create',
      'design_get_info',
      'design_get_layers',
      'design_get_html',
      'design_check',
      'design_create_artboard',
      'design_write_html',
      'design_update_styles',
      'design_set_text',
      'design_rename_nodes',
      'design_move_nodes',
      'design_duplicate_nodes',
      'design_delete_nodes',
      'design_add_asset',
      // contracts/design.md, "Screenshots and export" and "Live data".
      'design_screenshot',
      'design_bind_data',
      'design_unbind',
      // contracts/documents.md: test/documents.e2e-spec.ts covers these.
      'read_document',
      'convert_document',
      // contracts/agents-anywhere.md, "GitHub tools": test/github.e2e-spec.ts covers these.
      'list_pull_requests',
      'get_pull_request',
      'get_checks',
      'open_pull_request',
      'comment_on_pull_request',
      // contracts/github.md, "Watching a pull request": test/github-repo-work.e2e-spec.ts covers it.
      'watch_pull_request',
      // contracts/pull-request-review.md, "Agent tools".
      'list_review_threads',
      'reply_to_review_comment',
      'resolve_review_thread',
      'update_pull_request',
      'update_pull_request_branch',
      // contracts/plugins.md, "Agent tools": run_plugin_api comes last, outside the rules gate's wrapping.
      'list_plugins',
      'find_plugin_apis',
      'describe_plugin_api',
      'get_plugin_result',
      'run_plugin_api',
      // contracts/agents-anywhere.md, "Instructions": test/instructions.e2e-spec.ts covers these.
      'get_instructions',
      'update_instructions',
      // contracts/memory.md, "MCP tools", while memory is on: test/memory-tools.e2e-spec.ts covers these.
      'remember',
      'recall',
      // contracts/agent-swarms.md, "The MCP tools", for a key while helpers are on: test/swarm-tools.e2e-spec.ts covers these.
      'start_helpers',
      'list_helpers',
      'get_helper',
      'get_helper_result',
      'wait_for_helpers',
      'message_helper',
      'stop_helper',
      // contracts/skills.md, "Using a skill".
      'list_skills',
      'use_skill',
      'save_skill',
      'delete_skill',
      // contracts/agents-anywhere.md, "Waiting": a key's or a connection's, test/mcp-local-sessions.e2e-spec.ts covers it.
      'check_approval',
    ]);
  });

  it('writes, reads, lists, searches, versions and restores files as "Claude Code for Alex Morgan"', async () => {
    const created = json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\n' }));
    expect(created).toEqual({
      path: '/General/notes/plan.md',
      version: 1,
      size: 7,
      created: true,
      url: expect.stringMatching(/\/w\/[^/]+\/files\/plan-[0-9a-f]{32}$/),
    });

    // The storage service saw the agent in the token, and recorded it.
    const access = t.storage.seenAccess.at(-1)!;
    // An assistant over MCP with a workspace key works in no run.
    expect(access.author).toEqual({ userId: ownerId, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: null, device: null });
    expect(access.roots).toEqual({ '*': ['list', 'read', 'write'] });

    const updated = json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\nShip it.\n', baseVersion: 1 }));
    expect(updated).toMatchObject({ version: 2, created: false });
    // Without baseVersion, the latest version is the base.
    expect(json(await call('write_file', { path: '/General/notes/plan.md', content: '# Plan\nShip it today.\n' })).version).toBe(3);

    const stale = await call('write_file', { path: '/General/notes/plan.md', content: 'old', baseVersion: 1 });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toMatch(/It is now at version 3 .*Claude Code for Alex Morgan/);

    const read = await call('read_file', { path: '/general/NOTES/plan.md' });
    expect(json(read)).toMatchObject({ path: '/General/notes/plan.md', version: 3, updatedBy: 'Claude Code for Alex Morgan' });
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
    expect(versions.versions[0]).toMatchObject({ restoredFrom: 1, by: 'Claude Code for Alex Morgan' });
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

  it('writes a binary file from contentBase64 and reads it back whole with as: "base64" (contracts/agent-runs.md, "Files as base64")', async () => {
    // A PNG chart and an .xlsx (a zip), as an agent's sandbox makes them.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 3)]);
    const xlsx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml xl/workbook.xml'), Buffer.alloc(4096, 0)]);
    const chart = await call('write_file', { path: '/General/reports/chart.png', contentBase64: png.toString('base64') });
    expect(chart.isError).toBeFalsy();
    expect(json(chart)).toMatchObject({ path: '/General/reports/chart.png', version: 1, size: png.length, created: true });
    expect(json(await call('write_file', { path: '/General/reports/sales.xlsx', contentBase64: xlsx.toString('base64') }))).toMatchObject({ version: 1, size: xlsx.length });

    const read = json(await call('read_file', { path: '/General/reports/sales.xlsx', as: 'base64' }));
    expect(read).toMatchObject({ path: '/General/reports/sales.xlsx', size: xlsx.length, version: 1, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(Buffer.from(read.contentBase64, 'base64').equals(xlsx)).toBe(true);
    const image = json(await call('read_file', { path: '/General/reports/chart.png', as: 'base64' }));
    expect(image).toMatchObject({ mediaType: 'image/png', size: png.length });
    expect(Buffer.from(image.contentBase64, 'base64').equals(png)).toBe(true);
    // A new version with baseVersion; a stale one is refused as for text.
    expect(json(await call('write_file', { path: '/General/reports/chart.png', contentBase64: png.toString('base64'), baseVersion: 1 }))).toMatchObject({ version: 2 });
    expect((await call('write_file', { path: '/General/reports/chart.png', contentBase64: png.toString('base64'), baseVersion: 1 })).isError).toBe(true);
    // Without `as`, a binary file still answers with its details only.
    const details = await call('read_file', { path: '/General/reports/sales.xlsx' });
    expect(details.content).toHaveLength(1);
    expect(json(details)).toMatchObject({ note: expect.stringMatching(/Binary/) });
    // Exactly one of content and contentBase64, and real base64.
    expect((await call('write_file', { path: '/General/reports/x.png', content: 'x', contentBase64: 'eA==' })).content[0]!.text).toMatch(/not both/);
    expect((await call('write_file', { path: '/General/reports/x.png' })).content[0]!.text).toMatch(/contentBase64 \(base64/);
    expect((await call('write_file', { path: '/General/reports/x.png', contentBase64: 'not base64!' })).content[0]!.text).toMatch(/not valid base64/);
  });

  it('takes a large binary file in one call, past the old 10 MB body limit', async () => {
    // 12 MB decoded, 16 MB of base64: within the 25 MB cap and the 40 MB body limit.
    const big = Buffer.alloc(12 * 1024 * 1024, 5);
    const saved = await call('write_file', { path: '/General/reports/big.bin', contentBase64: big.toString('base64') });
    expect(saved.isError).toBeFalsy();
    expect(json(saved)).toMatchObject({ size: big.length });
    const read = json(await call('read_file', { path: '/General/reports/big.bin', as: 'base64' }));
    expect(read.size).toBe(big.length);
    expect(Buffer.from(read.contentBase64, 'base64').equals(big)).toBe(true);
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

  const ACCEPT = 'application/json, text/event-stream';
  const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } };
  const open = async (bearer: string) =>
    (await t.browser().post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${bearer}` }).send(initialize).expect(200)).headers['mcp-session-id'] as string;
  const listTools = (bearer: string, sessionId: string) =>
    t.browser()
      .post('/mcp')
      .set({ accept: ACCEPT, authorization: `Bearer ${bearer}`, 'mcp-session-id': sessionId, 'mcp-protocol-version': '2025-06-18' })
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

  it("answers 404 to a session sent with another key, on POST and DELETE, and leaves it alone", async () => {
    const other = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    const sessionId = await open(key);
    await listTools(other, sessionId).expect(404);
    const deleted = await t.browser().delete('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${other}`, 'mcp-session-id': sessionId }).expect(404);
    expect(deleted.body.error).toEqual({ code: -32001, message: 'Session not found' });
    // Still the first key's.
    await listTools(key, sessionId).expect(200);
  });

  it(`keeps at most ${MAX_SESSIONS} sessions per key, ending the one used least recently`, async () => {
    const bearer = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Busy client' }).expect(201)).body.key as string;
    const first = await open(bearer);
    const second = await open(bearer);
    // The first is used after the second was opened: the second is now the least recently used.
    await listTools(bearer, first).expect(200);
    for (let i = 0; i < MAX_SESSIONS - 1; i++) await open(bearer);
    await listTools(bearer, second).expect(404);
    await listTools(bearer, first).expect(200);
    const keyId = (await t.db.query(`SELECT id FROM api_keys WHERE start = $1`, [bearer.slice(0, 10)])).rows[0].id as string;
    expect(await t.redis.zcard(`otterflo:mcp:sessions:${keyId}`)).toBe(MAX_SESSIONS);
    expect(await t.redis.exists(`otterflo:mcp:session:${second}`)).toBe(0);
  });

  it('lists a subfolder and searches without fetching the whole tree', async () => {
    json(await call('write_file', { path: '/General/listing/a.md', content: 'a' }));
    json(await call('write_file', { path: '/General/listing/deeper/b.md', content: 'b' }));
    const before = t.storage.treeQueries.length;
    const listing = json(await call('list_files', { path: '/General/listing', depth: 1 }));
    expect(listing).toMatchObject({ path: '/General/listing', depth: 1, truncated: false });
    expect(listing.entries.map((e: { path: string }) => e.path)).toEqual(['/General/listing/a.md', '/General/listing/deeper']);
    expect(json(await call('search_files', { query: 'B.MD' })).matches.map((m: { path: string }) => m.path)).toEqual(['/General/listing/deeper/b.md']);
    const asked = t.storage.treeQueries.slice(before).map((query) => Object.fromEntries(new URLSearchParams(query)));
    const folder = [...t.storage.nodes.values()].find((node) => t.storage.pathOf(node) === '/General/listing')!;
    expect(asked).toEqual([
      { under: folder.id, depth: '1', limit: '500' },
      { match: 'B.MD', limit: '50' },
    ]);
  });

  it("describes an earlier version that is too large without reading it", async () => {
    expect(json(await call('write_file', { path: '/General/big.log', content: 'x'.repeat(MAX_READ_BYTES + 10) })).version).toBe(1);
    expect(json(await call('write_file', { path: '/General/big.log', content: 'short' })).version).toBe(2);
    const old = await call('read_file', { path: '/General/big.log', version: 1 });
    expect(old.content).toHaveLength(1);
    expect(json(old)).toMatchObject({ version: 1, latestVersion: 2, size: MAX_READ_BYTES + 10, note: expect.stringMatching(/^Too large to show/) });
    expect((await call('read_file', { path: '/General/big.log' })).content[1]!.text).toBe('short');
    expect((await call('read_file', { path: '/General/big.log', version: 7 })).content[0]!.text).toMatch(/has no version 7/);
  });
});
