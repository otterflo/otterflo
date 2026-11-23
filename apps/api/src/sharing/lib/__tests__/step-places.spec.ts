import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { EVERYWHERE, OTTERFLO_TOOL_LOCATIONS, stepPlaces, teamFolderOf } from '../step-places.js';

/** The built-in agent's tools, as the API's MCP server lists them, with their input schemas. */
async function serverTools() {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

const otterflo = (name: string) => ({ name, server: 'otterflo' });

describe('which arguments of the built-in tools say where they work', () => {
  it('knows every tool the MCP server offers, and every argument of each', async () => {
    const tools = await serverTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(OTTERFLO_TOOL_LOCATIONS).sort());
    for (const tool of tools) {
      const locations = OTTERFLO_TOOL_LOCATIONS[tool.name]!;
      const known = [...('arg' in locations.rule ? [locations.rule.arg] : []), ...locations.within, ...locations.other];
      // A new argument fails here until it is placed: a location (the rule, or `within`) or not (`other`).
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([...new Set(known)].sort());
    }
  });

  it('reads the place a call names', () => {
    expect(stepPlaces(otterflo('read_file'), { path: '/Finance/q4.md' })).toEqual({ everywhere: false, paths: ['/Finance/q4.md'], teams: [], taskIds: [] });
    expect(stepPlaces(otterflo('write_file'), { path: 'General/plan.md', content: '# Plan' })).toMatchObject({ paths: ['General/plan.md'] });
    expect(stepPlaces(otterflo('list_files'), { path: '/Sales' })).toMatchObject({ paths: ['/Sales'] });
    expect(stepPlaces(otterflo('list_tasks'), { team: 'MKT', project: 'Spring launch' })).toMatchObject({ teams: ['MKT'] });
    expect(stepPlaces(otterflo('create_task'), { team: 'Marketing', title: 'Draft' })).toMatchObject({ teams: ['Marketing'] });
    expect(stepPlaces(otterflo('update_task'), { id: 'DEV-31', comment: 'Done' })).toMatchObject({ taskIds: ['DEV-31'] });
  });

  it('fails closed: anything it cannot pin to a place is every folder', () => {
    // Tools that work across folders.
    expect(stepPlaces(otterflo('search_files'), { query: 'budget' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_files'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_files'), { path: '/' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_tasks'), { project: 'Spring launch' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('next_task'), {})).toBe(EVERYWHERE);
    // Input that lacks the location its tool needs, or none at all (an older worker, a coding agent).
    expect(stepPlaces(otterflo('read_file'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('read_file'), { path: 3 })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('get_task'), { title: 'x' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('read_file'), undefined)).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('read_file'), ['/General/a.md'])).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('read_file'), { path: '/../Finance/q4.md' })).toBe(EVERYWHERE);
    // An approval card's input that was cut.
    expect(stepPlaces(otterflo('write_file'), { path: '/General/a.md', inputTruncated: true })).toBe(EVERYWHERE);
    // Tools it doesn't know, and other servers' tools (a coding agent's shell, a connection).
    expect(stepPlaces(otterflo('move_file'), { from: '/General/a.md', to: '/Finance/a.md' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('constructor'), { path: '/General/a.md' })).toBe(EVERYWHERE);
    expect(stepPlaces({ name: 'shell', server: 'sandbox' }, { command: 'ls' })).toBe(EVERYWHERE);
    expect(stepPlaces({ name: 'read_file', server: 'github' }, { path: '/General/a.md' })).toBe(EVERYWHERE);
  });

  it('finds the team folder a path starts with', () => {
    expect(teamFolderOf('/Finance/q4.md')).toBe('Finance');
    expect(teamFolderOf('Finance')).toBe('Finance');
    expect(teamFolderOf('//Finance//q4.md/')).toBe('Finance');
    expect(teamFolderOf('/')).toBeNull();
    expect(teamFolderOf('  ')).toBeNull();
    expect(teamFolderOf('/../x')).toBeNull();
  });
});
