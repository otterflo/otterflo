import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import type { Author, CommitResult, StorageNode, StorageVersion } from '../../../storage/lib/storage.types.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { OTTERFLO_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { agentFromClientInfo } from '../agent.js';
import { createMcpServer } from '../mcp-server.js';
import { decodeText, mediaTypeFor, normalizePath, ToolError } from '../paths.js';
import type { ToolGate } from '../tool-gate.js';
import { describeAuthor, WorkspaceFiles } from '../workspace-files.js';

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
    expect(tools).toEqual(OTTERFLO_TOOLS.map((tool) => ({ ...tool })));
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
  it('normalises workspace paths', () => {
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
  private by: Author = { userId: 'u1', name: 'Priya Shah', agent: { id: 'claude-code', name: 'Claude Code' } };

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

  async tree() {
    return { cursor: '1', full: true, nodes: this.nodes, removed: [] };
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
  async readContent(nodeId: string, version?: number) {
    const v = version ?? this.history.get(nodeId)!.at(-1)!.version;
    return { bytes: this.contents.get(`${nodeId}@${v}`)!, mediaType: 'text/plain', version: v };
  }
  async versions(nodeId: string) {
    return [...(this.history.get(nodeId) ?? [])].reverse();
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
      /It is now at version 2 \(saved by Claude Code for Priya Shah/,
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
    expect(read.meta).toMatchObject({ version: 1, updatedBy: 'Claude Code for Priya Shah' });
    await expect(workspace.readFile({ path: '/General/notes' })).rejects.toThrow(/is a folder/);

    const found = await workspace.searchFiles({ query: 'PLAN' });
    expect(found.matches.map((m) => m.path)).toEqual(['/General/notes/plan.md']);
  });

  it('describes authors', () => {
    expect(describeAuthor({ userId: 'u', name: 'Priya Shah', agent: null })).toBe('Priya Shah');
    expect(describeAuthor({ userId: 'u', name: 'Priya Shah', agent: { id: 'codex', name: 'Codex' } })).toBe('Codex for Priya Shah');
  });
});
