import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import { FileTooLargeError, StorageError } from '../../../storage/lib/storage-http.js';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import type { Author, CommitResult, StorageNode, StorageVersion, TreeQuery } from '../../../storage/lib/storage.types.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { OTTERFLO_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { agentFromClientInfo } from '../agent.js';
import { createMcpServer, LINK_ITEMS, MCP_INSTRUCTIONS } from '../mcp-server.js';
import { decodeText, mediaTypeFor, normalizePath, ToolError } from '../paths.js';
import { type RunTeam, type TaskToolset, teamScopedTasks } from '../run-scope.js';
import type { ToolGate } from '../tool-gate.js';
import { MAX_IMAGE_BYTES } from '../images.js';
import { describeAuthor, MAX_ENTRIES, MAX_READ_BYTES, WorkspaceFiles } from '../workspace-files.js';

/** A client connected to a server made by createMcpServer, in memory. */
async function connected(gate?: ToolGate) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    gate,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('the MCP tools and the rules that cover them', () => {
  it('lists the same tools as the tool catalog of the settings page', async () => {
    const client = await connected();
    const tools = (await client.listTools()).tools.map((tool) => ({
      tool: tool.name,
      title: tool.title,
      source: 'otterflo',
      readOnly: tool.annotations?.readOnlyHint === true,
    }));
    expect(tools).toEqual(OTTERFLO_TOOLS.map(({ tool, title, source, readOnly }) => ({ tool, title, source, readOnly })));
    await client.close();
  });

  it('puts a run gate in front of every tool: Off tools are gone, the others ask it first', async () => {
    const asked: Array<[string, boolean, Record<string, unknown>]> = [];
    const gate: ToolGate = {
      isOff: (tool) => tool === 'restore_version',
      check: async (tool, readOnly, args) => {
        asked.push([tool, readOnly, args]);
        return { isError: true, content: [{ type: 'text', text: `held ${tool}` }] };
      },
    };
    const client = await connected(gate);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain('restore_version');
    expect(names).toHaveLength(OTTERFLO_TOOLS.length - 1);
    expect(await client.callTool({ name: 'write_file', arguments: { path: '/General/a.md', content: 'x' } })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'held write_file' }],
    });
    await client.callTool({ name: 'read_file', arguments: { path: '/General/a.md' } });
    // The gate sees the input as checked against the tool's schema.
    expect(asked).toEqual([
      ['write_file', false, { path: '/General/a.md', content: 'x' }],
      ['read_file', true, { path: '/General/a.md' }],
    ]);
    // Invalid input is refused before any approval card.
    const invalid = await client.callTool({ name: 'write_file', arguments: { path: '/General/a.md' } });
    expect(invalid.isError).toBe(true);
    expect(asked).toHaveLength(2);
    await client.close();
  });
});

describe('agentFromClientInfo', () => {
  it('names agents from clientInfo', () => {
    expect(agentFromClientInfo({ name: 'claude-code', version: '2.1.0' })).toEqual({ id: 'claude-code', name: 'Claude Code' });
    // Clients the agent registry knows are that agent, so tasks assigned to it reach them.
    expect(agentFromClientInfo({ name: 'codex-mcp-client' })).toEqual({ id: 'codex', name: 'Codex' });
    expect(agentFromClientInfo({ name: 'claude-ai', title: 'Claude for web' })).toEqual({ id: 'claude', name: 'Claude' });
    expect(agentFromClientInfo({ name: 'chatgpt' })).toEqual({ id: 'chatgpt', name: 'ChatGPT' });
    expect(agentFromClientInfo({ name: 'My Agent!', title: 'Research bot' })).toEqual({ id: 'my-agent', name: 'Research bot' });
    expect(agentFromClientInfo({ name: 'acme_sync-tool' })).toEqual({ id: 'acme_sync-tool', name: 'Acme Sync Tool' });
    expect(agentFromClientInfo(null)).toEqual({ id: 'mcp-client', name: 'MCP client' });
  });
});

describe('paths', () => {
  it('normalizes workspace paths', () => {
    expect(normalizePath(undefined)).toBe('/');
    expect(normalizePath('General//notes/')).toBe('/General/notes');
    expect(() => normalizePath('/General/../x')).toThrow(ToolError);
    expect(() => normalizePath('/General/./x')).toThrow(ToolError);
  });

  it('picks text media types and spots binary content', () => {
    expect(mediaTypeFor('plan.MD')).toBe('text/markdown; charset=utf-8');
    expect(mediaTypeFor('data.json')).toBe('application/json');
    expect(mediaTypeFor('Makefile')).toBe('text/plain; charset=utf-8');
    expect(decodeText(Buffer.from('héllo'))).toBe('héllo');
    expect(decodeText(Buffer.from([0x68, 0x00, 0x69]))).toBeNull();
    expect(decodeText(Buffer.from([0xff, 0xfe, 0xfd]))).toBeNull();
  });
});

/** Just enough of the storage service, in memory, for WorkspaceFiles. */
class FakeStorage {
  nodes: StorageNode[] = [];
  history = new Map<string, StorageVersion[]>();
  contents = new Map<string, Buffer>();
  private by: Author = { userId: 'u1', name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } };

  constructor() {
    this.add({ id: 'root', parentId: null, rootId: 'root', kind: 'folder', name: 'General', path: '/General' });
  }

  private add(node: Omit<StorageNode, 'updatedAt' | 'updatedBy'>): StorageNode {
    const full = { ...node, updatedAt: '2026-11-21T12:00:00.000Z', updatedBy: this.by };
    this.nodes.push(full);
    return full;
  }

  private commit(node: StorageNode, content: Buffer, mediaType: string): CommitResult {
    const list = this.history.get(node.id) ?? [];
    const version: StorageVersion = {
      nodeId: node.id,
      version: list.length + 1,
      size: content.length,
      contentHash: 'h',
      mediaType,
      createdAt: '2026-11-21T12:00:00.000Z',
      createdBy: this.by,
    };
    list.push(version);
    this.history.set(node.id, list);
    this.contents.set(`${node.id}@${version.version}`, content);
    Object.assign(node, { version: version.version, size: content.length, mediaType });
    return { node, version };
  }

  /** Every tree request: 'tree' for the whole tree, else the listing's query. */
  treeRequests: Array<'tree' | TreeQuery> = [];
  async tree() {
    this.treeRequests.push('tree');
    return { cursor: '1', full: true, nodes: this.nodes, removed: [] };
  }
  /** As the storage service lists: shallowest first, then by name, then id. */
  async list(query: TreeQuery) {
    this.treeRequests.push(query);
    const level = (node: StorageNode) => node.path.split('/').filter(Boolean).length;
    const base = query.under ? this.nodes.find((n) => n.id === query.under)! : null;
    const top = base ? level(base) : 0;
    const found = this.nodes
      .filter((n) => !base || n.path.toLowerCase().startsWith(`${base.path.toLowerCase()}/`))
      .filter((n) => query.depth === undefined || level(n) - top <= query.depth)
      .filter((n) => query.match === undefined || n.name.toLowerCase().includes(query.match.toLowerCase()))
      .sort((a, b) => level(a) - level(b) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
    const limit = query.limit ?? found.length;
    return { cursor: '1', nodes: found.slice(0, limit), truncated: found.length > limit };
  }
  async resolve(path: string) {
    return this.nodes.find((n) => n.path.toLowerCase() === path.toLowerCase()) ?? null;
  }
  async createFolder(parentId: string, name: string) {
    const parent = this.nodes.find((n) => n.id === parentId)!;
    return this.add({ id: `${parent.path}/${name}`, parentId, rootId: parent.rootId, kind: 'folder', name, path: `${parent.path}/${name}` });
  }
  async createFile(parentId: string, name: string, content: Buffer, mediaType: string) {
    const parent = this.nodes.find((n) => n.id === parentId)!;
    const node = this.add({ id: `${parent.path}/${name}`, parentId, rootId: parent.rootId, kind: 'file', name, path: `${parent.path}/${name}` });
    return this.commit(node, content, mediaType);
  }
  async saveContent(nodeId: string, baseVersion: number, content: Buffer, mediaType: string) {
    const node = this.nodes.find((n) => n.id === nodeId)!;
    const current = this.history.get(nodeId)!.at(-1)!;
    if (current.version !== baseVersion) throw new StorageError(409, 'conflict', 'Someone else saved first', current);
    return this.commit(node, content, mediaType);
  }
  /** Every content read, as `<nodeId>@<version>`. */
  reads: string[] = [];
  async readContent(nodeId: string, version?: number, options: { maxBytes?: number } = {}) {
    const v = version ?? this.history.get(nodeId)!.at(-1)!.version;
    this.reads.push(`${nodeId}@${v}`);
    const content = this.contents.get(`${nodeId}@${v}`);
    if (!content) throw new StorageError(404, 'not_found', 'No such version');
    if (options.maxBytes !== undefined && content.length > options.maxBytes) throw new FileTooLargeError(null, options.maxBytes);
    return { bytes: content, mediaType: 'text/plain', version: v };
  }
  async versions(nodeId: string) {
    return [...(this.history.get(nodeId) ?? [])].reverse();
  }
  async restore(nodeId: string, version: number) {
    const node = this.nodes.find((n) => n.id === nodeId)!;
    return this.commit(node, this.contents.get(`${nodeId}@${version}`)!, 'text/markdown');
  }
}

function files() {
  const fake = new FakeStorage();
  return { fake, files: new WorkspaceFiles(fake as unknown as StorageSession) };
}

describe('WorkspaceFiles', () => {
  it('creates missing folders, then saves versions with conflict detection', async () => {
    const { fake, files: workspace } = files();
    expect(await workspace.writeFile({ path: '/General/a/b/plan.md', content: 'v1' })).toEqual({
      path: '/General/a/b/plan.md',
      version: 1,
      size: 2,
      created: true,
    });
    expect(fake.nodes.map((n) => n.path)).toEqual(['/General', '/General/a', '/General/a/b', '/General/a/b/plan.md']);

    expect(await workspace.writeFile({ path: '/General/a/b/plan.md', content: 'v2', baseVersion: 1 })).toMatchObject({ version: 2 });
    await expect(workspace.writeFile({ path: '/General/a/b/plan.md', content: 'x', baseVersion: 1 })).rejects.toThrow(
      /It is now at version 2 \(saved by Claude Code for Alex Morgan/,
    );
    await expect(workspace.writeFile({ path: '/Other/x.md', content: 'x' })).rejects.toThrow(/no team folder "Other"/);
    await expect(workspace.writeFile({ path: '/General/a', content: 'x' })).rejects.toThrow(/is a folder/);
  });

  it('lists to a depth, reads text, and finds names', async () => {
    const { files: workspace } = files();
    await workspace.writeFile({ path: '/General/notes/deep/x.md', content: 'deep' });
    await workspace.writeFile({ path: '/General/notes/plan.md', content: '# Plan' });

    const listing = await workspace.listFiles({ path: '/', depth: 2 });
    expect(listing.entries.map((e) => e.path)).toEqual(['/General', '/General/notes']);
    const general = await workspace.listFiles({ path: '/general', depth: 5 });
    expect(general.entries.map((e) => e.path)).toEqual(['/General/notes', '/General/notes/deep', '/General/notes/deep/x.md', '/General/notes/plan.md']);

    const read = await workspace.readFile({ path: '/General/notes/plan.md' });
    expect(read.text).toBe('# Plan');
    expect(read.meta).toMatchObject({ version: 1, updatedBy: 'Claude Code for Alex Morgan' });
    await expect(workspace.readFile({ path: '/General/notes' })).rejects.toThrow(/is a folder/);

    const found = await workspace.searchFiles({ query: 'PLAN' });
    expect(found.matches.map((m) => m.path)).toEqual(['/General/notes/plan.md']);
  });

  it('lists a folder and searches without fetching the whole tree', async () => {
    const { fake, files: workspace } = files();
    await workspace.writeFile({ path: '/General/notes/plan.md', content: 'x' });
    await workspace.writeFile({ path: '/General/notes/deep/plan-b.md', content: 'y' });
    fake.treeRequests = [];

    const listing = await workspace.listFiles({ path: '/general/NOTES', depth: 1 });
    expect(listing).toMatchObject({ path: '/General/notes', depth: 1, truncated: false });
    expect(listing.entries.map((e) => e.path)).toEqual(['/General/notes/deep', '/General/notes/plan.md']);
    const found = await workspace.searchFiles({ query: ' Plan ' });
    expect(found.matches.map((m) => m.path)).toEqual(['/General/notes/deep/plan-b.md', '/General/notes/plan.md']);
    expect(fake.treeRequests).toEqual([
      { under: '/General/notes', depth: 1, limit: MAX_ENTRIES },
      { match: 'Plan', limit: 50 },
    ]);
    // A file lists as itself, with no listing at all.
    expect((await workspace.listFiles({ path: '/General/notes/plan.md' })).entries.map((e) => e.path)).toEqual(['/General/notes/plan.md']);
    expect(fake.treeRequests).toHaveLength(2);
  });

  it('says when a listing was cut, keeping the top levels', async () => {
    const { files: workspace } = files();
    for (let i = 0; i < MAX_ENTRIES; i++) await workspace.writeFile({ path: `/General/many/f${i}.md`, content: '' });
    const listing = await workspace.listFiles({ path: '/', depth: 3 });
    expect(listing.truncated).toBe(true);
    expect(listing.entries).toHaveLength(MAX_ENTRIES);
    expect(listing.entries.slice(0, 2).map((e) => e.path)).toEqual(['/General', '/General/many']);
  });

  it('describes authors', () => {
    expect(describeAuthor({ userId: 'u', name: 'Alex Morgan', agent: null })).toBe('Alex Morgan');
    expect(describeAuthor({ userId: 'u', name: 'Alex Morgan', agent: { id: 'codex', name: 'Codex' } })).toBe('Codex for Alex Morgan');
  });
});

describe("the file tools give each file and folder its page in the app (url)", () => {
  const WEB = 'https://app.acme.example';
  const links = workspaceLinks(WEB, 'acme');
  const linked = () => {
    const made = files();
    made.files.links = async () => links;
    return made;
  };

  it('list_files, search_files, read_file and write_file answer with url', async () => {
    const { files: workspace } = linked();
    const written = await workspace.writeFile({ path: '/General/notes/plan.md', content: '# Plan' });
    expect(written).toEqual({ path: '/General/notes/plan.md', version: 1, size: 6, created: true, url: links.file({ id: '/General/notes/plan.md', name: 'plan.md' }) });
    expect((await workspace.writeFile({ path: '/General/notes/plan.md', content: '# Plan 2', baseVersion: 1 })).url).toBe(written.url);

    const listing = await workspace.listFiles({ path: '/General', depth: 2 });
    expect(listing).toMatchObject({ path: '/General', url: links.file({ id: 'root', name: 'General' }) });
    expect(listing.entries.map((entry) => [entry.path, entry.url])).toEqual([
      ['/General/notes', links.file({ id: '/General/notes', name: 'notes' })],
      ['/General/notes/plan.md', written.url],
    ]);
    expect((await workspace.searchFiles({ query: 'plan' })).matches.map((match) => match.url)).toEqual([written.url]);
    const read = await workspace.readFile({ path: '/General/notes/plan.md' });
    expect(read.meta).toMatchObject({ path: '/General/notes/plan.md', version: 2, url: written.url });
    expect(read.text).toBe('# Plan 2');
  });

  it('answers without url when the server has no links, or they fail', async () => {
    const { files: workspace } = files();
    expect(await workspace.writeFile({ path: '/General/a.md', content: 'x' })).not.toHaveProperty('url');
    workspace.links = () => Promise.reject(new Error('No workspace.'));
    expect((await workspace.listFiles({ path: '/' })).entries.every((entry) => entry.url === undefined)).toBe(true);
    expect((await workspace.readFile({ path: '/General/a.md' })).meta).not.toHaveProperty('url');
  });

  it('sends url through the MCP server, and tells agents to link what they mention', async () => {
    const { files: workspace } = linked();
    await workspace.writeFile({ path: '/General/plan.md', content: 'x' });
    const server = createMcpServer(async () => workspace, () => ({}) as TaskTools);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const result = await client.callTool({ name: 'list_files', arguments: { path: '/General' } });
    const listed = JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as { entries: Array<{ path: string; url: string }> };
    expect(listed.entries).toEqual([expect.objectContaining({ path: '/General/plan.md', url: links.file({ id: '/General/plan.md', name: 'plan.md' }) })]);
    expect(client.getInstructions()).toBe(MCP_INSTRUCTIONS);
    expect(MCP_INSTRUCTIONS).toContain(LINK_ITEMS);
    expect(LINK_ITEMS).toContain('[MKT-1 Find 10 social media videos](url)');
    // What people read on a task says so too: its description and its comments.
    const { tools } = await client.listTools();
    const about = (tool: string, field: string) =>
      (tools.find(({ name }) => name === tool)!.inputSchema.properties as Record<string, { description?: string }>)[field]!.description;
    for (const text of [about('create_task', 'description'), about('update_task', 'description'), about('update_task', 'comment')]) {
      expect(text).toContain('[plan.md](url)');
    }
    await client.close();
  });
});

describe('read_file and large versions', () => {
  it("checks a version's size before reading it, so a large one is never read", async () => {
    const { fake, files: workspace } = files();
    await workspace.writeFile({ path: '/General/log.txt', content: 'x'.repeat(MAX_READ_BYTES + 10) });
    await workspace.writeFile({ path: '/General/log.txt', content: 'small now' });

    const old = await workspace.readFile({ path: '/General/log.txt', version: 1 });
    expect(old).toMatchObject({ text: null, meta: { version: 1, latestVersion: 2, size: MAX_READ_BYTES + 10 } });
    expect(old.note).toMatch(/^Too large to show/);
    expect(fake.reads).toEqual([]);

    expect((await workspace.readFile({ path: '/General/log.txt' })).text).toBe('small now');
    // The latest is read by its number, the version whose size was checked.
    expect(fake.reads).toEqual(['/General/log.txt@2']);
    await expect(workspace.readFile({ path: '/General/log.txt', version: 9 })).rejects.toThrow(/has no version 9/);
  });

  it('still shows nothing when the content turns out larger than its size said', async () => {
    const { fake, files: workspace } = files();
    await workspace.writeFile({ path: '/General/a.md', content: 'tiny' });
    fake.contents.set('/General/a.md@1', Buffer.alloc(MAX_READ_BYTES + 1, 0x61));
    const read = await workspace.readFile({ path: '/General/a.md' });
    expect(read).toMatchObject({ text: null, note: expect.stringMatching(/^Too large to show/) });
  });
});

describe('read_file on an image (contracts/agent-runs.md, "Images in a run")', () => {
  /** A PNG's signature and header with its size: enough for read_file's checks. */
  const png = (width: number, height: number, length = 33) => {
    const bytes = Buffer.alloc(length);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
    bytes.write('IHDR', 12, 'latin1');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  };
  const add = async (fake: FakeStorage, name: string, bytes: Buffer, mediaType = 'image/png') => {
    const node = (await fake.createFile('root', name, bytes, mediaType)).node;
    return node.path;
  };

  it('answers an image with the image itself, its details and its size in pixels', async () => {
    const { fake, files: workspace } = files();
    // A pasted screenshot in its chat's own root reads the same way.
    const path = await add(fake, 'Pasted image 2026-11-30 at 09.15.02.png', png(1280, 720));
    const read = await workspace.readFile({ path });
    expect(read.text).toBeNull();
    expect(read.note).toBeNull();
    expect(read.image).toEqual({ mimeType: 'image/png', data: png(1280, 720).toString('base64') });
    expect(read.meta).toMatchObject({ mediaType: 'image/png', width: 1280, height: 720, size: 33 });
  });

  it("gives a run whose model can't see images the details and a note", async () => {
    const { fake, files: workspace } = files();
    const path = await add(fake, 'shot.png', png(10, 10));
    workspace.seesImages = false;
    const read = await workspace.readFile({ path });
    expect(read).toMatchObject({ text: null, image: null, note: "This is an image, and the run's model can't see images, so only its details are shown." });
  });

  it('says which limit an image passes, never reading one too large by its size', async () => {
    const { fake, files: workspace } = files();
    const wide = await add(fake, 'wide.png', png(9000, 100));
    expect((await workspace.readFile({ path: wide })).note).toBe(
      'This image is 9000 × 100 pixels, and images are shown up to 8000 pixels a side, so only its details are shown.',
    );
    const big = await add(fake, 'big.png', png(100, 100, MAX_IMAGE_BYTES + 1));
    fake.reads = [];
    const read = await workspace.readFile({ path: big });
    expect(read).toMatchObject({ image: null, note: 'This image is 5.2 MB, and images are shown up to 5 MiB, so only its details are shown.' });
    expect(fake.reads).toEqual([]);
  });

  it('sends the image to MCP clients as an image content block after its details', async () => {
    const { fake, files: workspace } = files();
    const path = await add(fake, 'shot.png', png(640, 480));
    const server = createMcpServer(async () => workspace);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const result = (await client.callTool({ name: 'read_file', arguments: { path } })) as { content: Array<Record<string, unknown>> };
    expect(result.content.map((block) => block.type)).toEqual(['text', 'image']);
    expect(JSON.parse(result.content[0]!.text as string)).toMatchObject({ path, width: 640, height: 480 });
    expect(result.content[1]).toEqual({ type: 'image', data: png(640, 480).toString('base64'), mimeType: 'image/png' });
  });

  it('reads a file named like an image that is not one as before', async () => {
    const { fake, files: workspace } = files();
    const path = await add(fake, 'notes.png', Buffer.from('plain words'), 'text/plain');
    expect(await workspace.readFile({ path })).toMatchObject({ text: 'plain words', image: null });
    const other = await add(fake, 'data.bin', Buffer.from([0xff, 0xfe, 0xfd]), 'application/octet-stream');
    expect(await workspace.readFile({ path: other })).toMatchObject({ image: null, note: 'Binary file: only its details are shown.' });
  });
});

describe('the task tools of a task run', () => {
  const marketing: RunTeam = { id: 'team-mkt', name: 'Marketing', key: 'MKT', rootId: 'root-mkt' };
  const roots: Record<string, string> = { 'MKT-1': 'root-mkt', 'SAL-1': 'root-sales' };

  function scoped(team: RunTeam | null) {
    const calls: Array<[string, unknown]> = [];
    const record = (name: string) => async (input: unknown) => {
      calls.push([name, input]);
      return {} as never;
    };
    const tools = { list: record('list'), get: record('get'), create: record('create'), update: record('update'), next: record('next') } as unknown as TaskToolset;
    return { calls, tools: teamScopedTasks(tools, async () => team, async (id) => roots[id] ?? null) };
  }

  it("keeps lists, next and new tasks to the run's team", async () => {
    const { calls, tools } = scoped(marketing);
    await tools.list({ status: ['todo'] });
    await tools.list({ team: 'mkt' });
    await tools.next({});
    await tools.create({ team: 'Marketing', title: 'Draft' });
    expect(calls).toEqual([
      ['list', { status: ['todo'], team: 'team-mkt' }],
      ['list', { team: 'team-mkt' }],
      ['next', { team: 'team-mkt' }],
      ['create', { team: 'team-mkt', title: 'Draft' }],
    ]);
    await expect(tools.list({ team: 'Sales' })).rejects.toThrow(/works in the Marketing team only/);
    await expect(tools.create({ team: 'General', title: 'Elsewhere' })).rejects.toThrow(ToolError);
  });

  it("reads and changes only the team's own tasks", async () => {
    const { calls, tools } = scoped(marketing);
    await tools.get({ id: 'MKT-1' });
    await tools.update({ id: 'MKT-1', status: 'done' });
    await expect(tools.get({ id: 'SAL-1' })).rejects.toThrow(/No task SAL-1 in Marketing/);
    await expect(tools.update({ id: 'SAL-1', status: 'done' })).rejects.toThrow(/No task SAL-1 in Marketing/);
    await expect(tools.get({ id: 'GEN-404' })).rejects.toThrow(/No task GEN-404 in Marketing/);
    expect(calls.map(([name]) => name)).toEqual(['get', 'update']);
  });

  it('leaves a run without a team (a chat run) as its person', async () => {
    const { calls, tools } = scoped(null);
    await tools.list({ team: 'Sales' });
    await tools.get({ id: 'SAL-1' });
    expect(calls).toEqual([
      ['list', { team: 'Sales' }],
      ['get', { id: 'SAL-1' }],
    ]);
  });
});

describe('task files written through the file tools', () => {
  it('adds taskProblem when a task file does not read cleanly, so the agent fixes its slip', async () => {
    const { files: workspace } = files();
    const path = '/General/tasks/GEN-1 Order lunch.md';
    const created = await workspace.writeFile({ path, content: '---\nid: GEN-1\ntitle: Order lunch\nstatus: whenever\n---\n' });
    expect(created).toMatchObject({ created: true, taskProblem: expect.stringMatching(/^The status "whenever" isn't one Otterflo knows\./) });

    // A file that reads, if only with recovery, has no problem; nor does a file outside a tasks/ folder.
    const fixed = await workspace.writeFile({ path, content: '---\nid: GEN-1\ntitle: Order: lunch\nstatus: doing\n---\n', baseVersion: 1 });
    expect(fixed).toEqual({ path, version: 2, size: expect.any(Number), created: false });
    expect(await workspace.writeFile({ path: '/General/notes.md', content: '---\nstatus: whenever\n---\n' })).not.toHaveProperty('taskProblem');

    // Rewinding to the broken version says so too.
    expect(await workspace.restoreVersion({ path, version: 1 })).toMatchObject({ version: 3, taskProblem: expect.stringMatching(/status "whenever"/) });
    expect(await workspace.restoreVersion({ path, version: 2 })).not.toHaveProperty('taskProblem');
  });
});

describe('a version brought back through the file tools', () => {
  it('tells of it with an Undo, and tells nothing when the file was as it asked already', async () => {
    const { fake, files: workspace } = files();
    const done: unknown[] = [];
    workspace.onDone = (notice) => done.push(notice);
    const path = '/General/plan.md';
    await workspace.writeFile({ path, content: 'One\n' });
    await workspace.writeFile({ path, content: 'Two\n', baseVersion: 1 });
    await workspace.restoreVersion({ path, version: 1 });
    expect(done).toEqual([expect.objectContaining({ undo: expect.objectContaining({ version: 2 }) })]);

    // The storage service saves nothing then, and answers with the version that is there.
    const node = fake.nodes.find((one) => one.name === 'plan.md')!;
    fake.restore = async () => ({ node, version: (await fake.versions(node.id))[0]! }) as never;
    expect(await workspace.restoreVersion({ path, version: 3 })).toMatchObject({ version: 3 });
    expect(done).toHaveLength(1);
  });
});

describe('files as base64 through the MCP tools (contracts/agent-runs.md, "Files as base64")', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
  const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/workbook.xml'), Buffer.alloc(64, 0)]);

  async function client(gate?: ToolGate) {
    const { fake, files: workspace } = files();
    const server = createMcpServer(async () => workspace, () => ({}) as TaskTools, gate);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const connectedClient = new Client({ name: 'test', version: '1' });
    await connectedClient.connect(clientSide);
    const call = async (name: string, args: Record<string, unknown>) =>
      (await connectedClient.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
    return { fake, call, close: () => connectedClient.close() };
  }
  const answer = (result: { content: Array<{ text: string }> }) => JSON.parse(result.content[0]!.text) as Record<string, unknown>;

  it('writes a PNG and an .xlsx from contentBase64 as versions with their types, and reads them back whole', async () => {
    const { fake, call, close } = await client();
    const chart = await call('write_file', { path: '/General/reports/chart.png', contentBase64: PNG.toString('base64') });
    expect(chart.isError).toBeFalsy();
    expect(answer(chart)).toMatchObject({ path: '/General/reports/chart.png', version: 1, size: PNG.length, created: true });
    const sheet = await call('write_file', { path: '/General/reports/sales.xlsx', contentBase64: XLSX.toString('base64') });
    expect(answer(sheet)).toMatchObject({ version: 1, size: XLSX.length });
    expect(fake.nodes.find((node) => node.path === '/General/reports/chart.png')!.mediaType).toBe('image/png');
    expect(fake.nodes.find((node) => node.path === '/General/reports/sales.xlsx')!.mediaType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    // A new version with baseVersion, and the conflict rule as for text.
    expect(answer(await call('write_file', { path: '/General/reports/chart.png', contentBase64: PNG.toString('base64'), baseVersion: 1 }))).toMatchObject({ version: 2, created: false });
    const stale = await call('write_file', { path: '/General/reports/chart.png', contentBase64: PNG.toString('base64'), baseVersion: 1 });
    expect(stale.isError).toBe(true);
    // Read back whole, with its size and type; an earlier version too.
    const read = answer(await call('read_file', { path: '/General/reports/sales.xlsx', as: 'base64' }));
    expect(read).toMatchObject({ path: '/General/reports/sales.xlsx', size: XLSX.length, version: 1, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(Buffer.from(read.contentBase64 as string, 'base64')).toEqual(XLSX);
    expect(Buffer.from(answer(await call('read_file', { path: '/General/reports/chart.png', as: 'base64', version: 1 })).contentBase64 as string, 'base64')).toEqual(PNG);
    // Without `as`, read_file answers as before: an .xlsx's details only.
    const plain = await call('read_file', { path: '/General/reports/sales.xlsx' });
    expect(plain.content).toHaveLength(1);
    expect(answer(plain)).toMatchObject({ note: 'Binary file: only its details are shown.' });
    expect(answer(plain).contentBase64).toBeUndefined();
    await close();
  });

  it('refuses both or neither, and what isn’t base64, plainly; with a gate, before any card', async () => {
    const asked: string[] = [];
    const gate: ToolGate = { isOff: () => false, check: async (tool) => (asked.push(tool), null) };
    const { call, close } = await client(gate);
    const both = await call('write_file', { path: '/General/a.png', content: 'x', contentBase64: 'eA==' });
    expect(both).toMatchObject({ isError: true, content: [{ text: 'Send the file as content (text) or contentBase64 (binary), not both.' }] });
    const neither = await call('write_file', { path: '/General/a.png' });
    expect(neither).toMatchObject({ isError: true, content: [{ text: 'Send the file as content (UTF-8 text) or contentBase64 (base64, for a binary file).' }] });
    // What isn't base64, and a file over 25 MB, are refused before the rule too: nobody is asked about a call that would fail.
    const bad = await call('write_file', { path: '/General/a.png', contentBase64: 'not base64!' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toMatch(/^contentBase64 is not valid base64/);
    const over = await call('write_file', { path: '/General/a.bin', contentBase64: 'A'.repeat(Math.ceil((25 * 1024 * 1024 + 3) / 3) * 4) });
    expect(over).toMatchObject({ isError: true, content: [{ text: 'The file is 25 MB; write_file takes files up to 25 MB.' }] });
    expect(asked).toEqual([]);
    await call('write_file', { path: '/General/a.png', contentBase64: PNG.toString('base64') });
    expect(asked).toEqual(['write_file']);
    await close();
  });

  it('writes text sent as base64 as text: the task check, the icon line and a text type, as for content', async () => {
    const { fake, call, close } = await client();
    const base64 = (text: string) => Buffer.from(text).toString('base64');
    // A task file: the same taskProblem as the text gets.
    const task = '---\nid: GEN-1\ntitle: Order lunch\nstatus: whenever\n---\n';
    const sent = answer(await call('write_file', { path: '/General/tasks/GEN-1 Order lunch.md', contentBase64: base64(task) }));
    expect(sent.taskProblem).toMatch(/^The status "whenever" isn't one Otterflo knows\./);
    // project.md keeps its icon line: an agent never sets one (contracts/icons-and-design-links.md).
    const project = '/General/Launch/project.md';
    await call('write_file', { path: project, content: '# Launch\n' });
    // Its icon, as a person set it in Otterflo.
    const created = fake.nodes.find((item) => item.path === project)!;
    fake.contents.set(`${created.id}@1`, Buffer.from('---\nicon: icon:star:red\n---\n# Launch\n'));
    const changed = answer(await call('write_file', { path: project, contentBase64: base64('---\nicon: icon:rocket:blue\n---\n# Launch, soon\n'), baseVersion: 1 }));
    expect(changed).toMatchObject({ version: 2, note: expect.any(String) });
    const node = fake.nodes.find((item) => item.path === project)!;
    expect(fake.contents.get(`${node.id}@2`)!.toString('utf8')).toBe('---\nicon: icon:star:red\n---\n# Launch, soon\n');
    // A text file keeps its text type; a CSV sent as base64 is a CSV, never octet-stream.
    await call('write_file', { path: '/General/notes.txt', content: 'v1' });
    fake.nodes.find((item) => item.path === '/General/notes.txt')!.mediaType = 'text/plain; charset=utf-8';
    await call('write_file', { path: '/General/notes.txt', contentBase64: base64('v2') });
    expect(fake.nodes.find((item) => item.path === '/General/notes.txt')!.mediaType).toBe('text/plain; charset=utf-8');
    await call('write_file', { path: '/General/sales.csv', contentBase64: base64('month,total\nJan,3\n') });
    expect(fake.nodes.find((item) => item.path === '/General/sales.csv')!.mediaType).toMatch(/^text\/csv/);
    // Bytes that aren't text can't be a task file or project.md.
    const binaryTask = await call('write_file', { path: '/General/tasks/GEN-2 Chart.md', contentBase64: PNG.toString('base64') });
    expect(binaryTask).toMatchObject({ isError: true, content: [{ text: '/General/tasks/GEN-2 Chart.md must be UTF-8 text: task files and project.md are Markdown. Send it as content.' }] });
    await close();
  });

  it('refuses a file over 25 MB as base64 by its size, before reading it', async () => {
    const { fake, call, close } = await client();
    await fake.createFile('root', 'big.bin', Buffer.alloc(25 * 1024 * 1024 + 1), 'application/octet-stream');
    fake.reads = [];
    const read = await call('read_file', { path: '/General/big.bin', as: 'base64' });
    expect(read).toMatchObject({ isError: true, content: [{ text: '/General/big.bin is 25 MB; read_file gives files as base64 up to 25 MB.' }] });
    expect(fake.reads).toEqual([]);
    await close();
  });
});
