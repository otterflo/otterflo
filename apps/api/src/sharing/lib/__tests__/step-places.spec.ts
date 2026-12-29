import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { McpServer } from '@modelcontextprotocol/server';
import { registerPluginRuleTool } from '../../../plugins/lib/plugin-rule-tool.js';
import { registerPluginTools } from '../../../plugins/lib/plugin-tools.js';
import { registerSkillTools } from '../../../skills/lib/skill-tools.js';
import { registerImageTools } from '../../../images/lib/image-tools.js';
import { COPY_TOOL_LOCATIONS, EVERYWHERE, HELPER_TOOL_ARGS, IMAGE_TOOL_ARGS, isHelperResultTool, NOWHERE, OTTERFLO_TOOL_LOCATIONS, PATH_TOOL_LOCATIONS, PLUGIN_TOOL_ARGS, SKILL_TOOL_ARGS, skillStepName, stepPlaces, teamFolderOf, UNPLACED } from '../step-places.js';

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
    expect(stepPlaces(otterflo('grep_files'), { pattern: 'q4', path: '/Finance' })).toMatchObject({ paths: ['/Finance'] });
    expect(stepPlaces(otterflo('workspace_map'), { path: '/Finance/Reports', depth: 2 })).toMatchObject({ paths: ['/Finance/Reports'] });
    expect(stepPlaces(otterflo('describe_folder'), { path: '/Finance' })).toMatchObject({ paths: ['/Finance'] });
    expect(stepPlaces(otterflo('list_tasks'), { team: 'MKT', project: 'Spring launch' })).toMatchObject({ teams: ['MKT'] });
    expect(stepPlaces(otterflo('create_task'), { team: 'Marketing', title: 'Draft' })).toMatchObject({ teams: ['Marketing'] });
    expect(stepPlaces(otterflo('update_task'), { id: 'DEV-31', comment: 'Done' })).toMatchObject({ taskIds: ['DEV-31'] });
  });

  it('counts a call that works across folders as every folder', () => {
    // Searches, a listing of "/", and calls that name no place, which work from the top.
    expect(stepPlaces(otterflo('search_files'), { query: 'budget' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('search'), { query: 'budget', team: 'Finance' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('grep_files'), { pattern: 'budget' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('grep_files'), { pattern: 'budget', path: '/' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('workspace_map'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('workspace_map'), { path: '/' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_files'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_files'), { path: '/' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_files'), { path: '  ' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('list_tasks'), { project: 'Spring launch' })).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('next_task'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('read_file'), {})).toBe(EVERYWHERE);
    expect(stepPlaces(otterflo('get_task'), { title: 'x' })).toBe(EVERYWHERE);
    expect(EVERYWHERE).toEqual({ everywhere: true, unplaced: false });
  });

  it('fails closed: a call it cannot place is every folder, and unplaced', () => {
    // Input it can't read, or none at all (an older event, a coding agent).
    expect(stepPlaces(otterflo('read_file'), { path: 3 })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('read_file'), undefined)).toBe(UNPLACED);
    expect(stepPlaces(otterflo('read_file'), ['/General/a.md'])).toBe(UNPLACED);
    expect(stepPlaces(otterflo('read_file'), { path: '/../Finance/q4.md' })).toBe(UNPLACED);
    // An approval card's input that was cut.
    expect(stepPlaces(otterflo('write_file'), { path: '/General/a.md', inputTruncated: true })).toBe(UNPLACED);
    // Tools it doesn't know, and other servers' tools (a coding agent's shell, a connection).
    expect(stepPlaces(otterflo('move_file'), { from: '/General/a.md', to: '/Finance/a.md' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('constructor'), { path: '/General/a.md' })).toBe(UNPLACED);
    expect(stepPlaces({ name: 'read_file', server: 'github' }, { path: '/General/a.md' })).toBe(UNPLACED);
    expect(stepPlaces({ name: 'read', server: 'agent' }, { path: '/General/a.md' })).toBe(UNPLACED);
    // A post whose attachments it can't read.
    expect(stepPlaces(otterflo('post_message'), { text: 'Done', attachments: [3] })).toBe(UNPLACED);
    expect(UNPLACED).toEqual({ everywhere: true, unplaced: true });
  });

  it("places the built-in agent's copies between the workspace and its sandbox at their workspace path", async () => {
    // fetch_file reads the workspace file `from` names, save_file writes the one `to` names; the other is a sandbox path.
    expect(stepPlaces(otterflo('fetch_file'), { from: '/Finance/q4.csv', to: '/home/agent/scratch/q4.csv' })).toEqual({ everywhere: false, paths: ['/Finance/q4.csv'], teams: [], taskIds: [] });
    expect(stepPlaces(otterflo('fetch_file'), { from: '/Finance/q4.csv' })).toMatchObject({ paths: ['/Finance/q4.csv'] });
    // save_file from scratch: the runner leaves its sandbox path out, so it is placed where it saves.
    expect(stepPlaces(otterflo('save_file'), { to: '/General/reports/chart.png', baseVersion: '2' })).toMatchObject({ paths: ['/General/reports/chart.png'] });
    // From the workspace view: the runner sends the workspace path it read, and the step is placed there too.
    expect(stepPlaces(otterflo('save_file'), { from: '/Finance/q4.csv', to: '/General/reports/q4.csv' })).toEqual({
      everywhere: false,
      paths: ['/General/reports/q4.csv', '/Finance/q4.csv'],
      teams: [],
      taskIds: [],
    });
    // Without a workspace path, or with one that isn't in a team folder, it could be anywhere.
    expect(stepPlaces(otterflo('save_file'), { from: '/Finance/q4.csv' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('fetch_file'), { from: '/' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('save_file'), { to: '/General/../Finance/chart.png' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('save_file'), { from: '/', to: '/General/chart.png' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('save_file'), { to: '/General/chart.png', inputTruncated: true })).toBe(UNPLACED);
    // They are the agent's own tools, never the MCP server's: a server tool of the same name would be placed twice.
    const served = new Set((await serverTools()).map((tool) => tool.name));
    expect(Object.keys(COPY_TOOL_LOCATIONS).filter((name) => served.has(name))).toEqual([]);
  });

  it('finds the team folder a path starts with, and none for a path with . or ..', () => {
    expect(teamFolderOf('/Finance/q4.md')).toBe('Finance');
    expect(teamFolderOf('Finance')).toBe('Finance');
    expect(teamFolderOf('//Finance//q4.md/')).toBe('Finance');
    expect(teamFolderOf('/')).toBeNull();
    expect(teamFolderOf('  ')).toBeNull();
    expect(teamFolderOf('/../x')).toBeNull();
    expect(teamFolderOf('/General/../Finance/q4.md')).toBeNull();
    expect(teamFolderOf('/General/./a.md')).toBeNull();
  });
});

const sandbox = (name: string) => ({ name, server: 'sandbox' });
const places = (...paths: string[]) => ({ everywhere: false, paths, teams: [], taskIds: [] });

describe("where a coding agent's own tools work", () => {
  it('reads the paths of its file tools, ACP locations included, by any harness name', () => {
    expect(stepPlaces(sandbox('read'), { file_path: '/General/plan.md' })).toEqual(places('/General/plan.md'));
    expect(stepPlaces(sandbox('Read'), { file_path: '/General/plan.md', offset: '10' })).toEqual(places('/General/plan.md'));
    expect(stepPlaces(sandbox('edit'), { filePath: '/Finance/q4.md', oldString: 'a', newString: 'b' })).toEqual(places('/Finance/q4.md'));
    expect(stepPlaces(sandbox('MultiEdit'), { file_path: '/Finance/q4.md' })).toEqual(places('/Finance/q4.md'));
    expect(stepPlaces(sandbox('NotebookEdit'), { notebook_path: '/Data/model.ipynb' })).toEqual(places('/Data/model.ipynb'));
    expect(stepPlaces(sandbox('write'), { path: '/General/a.md', content: '/Finance/not-a-place.md' })).toEqual(places('/General/a.md'));
    // A patch names its files only in `locations`.
    expect(stepPlaces(sandbox('patch'), { patchText: '*** Update File: x', locations: ['/General/a.md', '/Finance/b.md'] })).toEqual(
      places('/General/a.md', '/Finance/b.md'),
    );
    expect(stepPlaces(sandbox('grep'), { pattern: 'revenue', path: '/Finance', locations: ['/Finance/q4.md'] })).toEqual(places('/Finance/q4.md', '/Finance'));
    expect(stepPlaces(sandbox('Glob'), { pattern: '*.md', path: '/General/notes' })).toEqual(places('/General/notes'));
  });

  it('counts a file tool as every folder, unplaced, when a path is missing, or any path is not in a team folder', () => {
    // No path: a search from the working folder, or a patch that lists no locations.
    expect(stepPlaces(sandbox('glob'), { pattern: '**/*.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('patch'), { patchText: '*** Update File: emails/a.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('read'), {})).toBe(UNPLACED);
    expect(stepPlaces(sandbox('read'), undefined)).toBe(UNPLACED);
    expect(stepPlaces(sandbox('read'), { file_path: '/General/a.md', inputTruncated: true })).toBe(UNPLACED);
    // A path that isn't a workspace path: relative, at "/", with "..", or left in the sandbox.
    expect(stepPlaces(sandbox('read'), { file_path: 'emails/a.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('read'), { file_path: '/' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('read'), { file_path: '/General/../Finance/q4.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('edit'), { file_path: '' })).toBe(UNPLACED);
    // One unreadable path makes the whole step every folder, never a narrower one.
    expect(stepPlaces(sandbox('read'), { file_path: '/General/a.md', locations: ['../x.md'] })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('edit'), { file_path: '/General/a.md', destination: 'b.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('edit'), { path: '/General/a.md', paths: { first: '/General/b.md' } })).toBe(UNPLACED);
    // A second place counts too.
    expect(stepPlaces(sandbox('edit'), { path: '/General/a.md', destination: '/Finance/a.md' })).toEqual(places('/General/a.md', '/Finance/a.md'));
  });

  it('counts the shell, the web, skills and unknown tools as every folder, unplaced, whatever paths they name', () => {
    expect(stepPlaces(sandbox('shell'), { command: 'cat /General/plan.md', cwd: '/General', locations: ['/General/plan.md'] })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('bash'), { command: 'ls', path: '/General' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('webfetch'), { url: 'https://example.com/General/a.md' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('websearch'), { query: 'q4' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('skill'), { name: 'pdf', path: '/General/a.pdf' })).toBe(UNPLACED);
    expect(stepPlaces(sandbox('todowrite'), { path: '/General/a.md' })).toBe(UNPLACED);
  });

  it("judges a coding agent's calls to Otterflo's tools by the Otterflo table", () => {
    // The runner reports them as `{ name: 'read_file', server: 'otterflo' }`, with the MCP arguments.
    expect(stepPlaces(otterflo('read_file'), { path: '/Finance/q4.md' })).toEqual(places('/Finance/q4.md'));
    expect(stepPlaces(otterflo('search_files'), { query: 'q4' })).toBe(EVERYWHERE);
  });
});

/** The design and comment tools, as the MCP server lists them when it has them. */
async function designServerTools() {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => ({}) as never,
    async () => ({}) as never,
    () => ({}) as never,
    () => ({}) as never,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools.filter((tool) => !Object.hasOwn(OTTERFLO_TOOL_LOCATIONS, tool.name));
}

describe('where the design and comment tools work', () => {
  /** They name a comment or a data source, not a path: every folder, unplaced. */
  const UNPLACED_TOOLS = ['reply_comment', 'resolve_comment', 'design_bind_data'];

  it('knows every design and comment tool, and every argument of each', async () => {
    const tools = await designServerTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...Object.keys(PATH_TOOL_LOCATIONS), ...UNPLACED_TOOLS].sort());
    for (const tool of tools.filter((t) => Object.hasOwn(PATH_TOOL_LOCATIONS, t.name))) {
      const locations = PATH_TOOL_LOCATIONS[tool.name]!;
      // A new argument fails here until it is placed: a path, or not.
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([locations.path, ...locations.alsoPaths, ...locations.other].sort());
    }
  });

  it("reads the design's path, and a file it copies in", () => {
    const at = (...paths: string[]) => ({ everywhere: false, paths, teams: [], taskIds: [] });
    expect(stepPlaces(otterflo('design_write_html'), { path: '/Marketing/Spring launch/posts.design', artboard: 'k3f9x2ab', html: '<p>/Finance/x</p>' })).toEqual(
      at('/Marketing/Spring launch/posts.design'),
    );
    expect(stepPlaces(otterflo('design_create'), { path: 'Marketing/new.design', template: 'blank' })).toEqual(at('Marketing/new.design'));
    expect(stepPlaces(otterflo('add_comment'), { path: '/Marketing/posts.design', text: 'Bigger?' })).toEqual(at('/Marketing/posts.design'));
    expect(stepPlaces(otterflo('list_comments'), { path: '/Finance/q4.md' })).toEqual(at('/Finance/q4.md'));
    expect(stepPlaces(otterflo('design_add_asset'), { path: '/Marketing/posts.design', name: 'logo.png', from: '/General/Company/brand/logo.png' })).toEqual(
      at('/Marketing/posts.design', '/General/Company/brand/logo.png'),
    );
    expect(stepPlaces(otterflo('design_add_asset'), { path: '/Marketing/posts.design', name: 'a.svg', svg: '<svg/>' })).toEqual(at('/Marketing/posts.design'));
  });

  it('fails closed: no path, a path it cannot read, a copied file outside a team folder, or a tool without a path', () => {
    expect(stepPlaces(otterflo('design_get_info'), {})).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_get_info'), { path: '/' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_get_info'), { path: '  ' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_get_info'), { path: 3 })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_get_info'), { path: '/Marketing/../Finance/x.design' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_set_text'), { path: '/Marketing/a.design', inputTruncated: true })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_add_asset'), { path: '/Marketing/a.design', name: 'x.png', from: '../x.png' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_add_asset'), { path: '/Marketing/a.design', name: 'x.png', from: 7 })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('reply_comment'), { comment: 'c1', text: 'Done' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('design_bind_data'), { path: '/Marketing/a.design', source: 's1', sql: 'select 1' })).toBe(UNPLACED);
  });
});

describe('where the plugin tools work', () => {
  it('knows every plugin tool, and every argument of each', async () => {
    const server = new McpServer({ name: 'otterflo', version: '0' });
    registerPluginTools(server, () => ({}) as never, {}, undefined);
    registerPluginRuleTool(server, {} as never, {});
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(PLUGIN_TOOL_ARGS).sort());
    for (const tool of tools) {
      // A new argument fails here until it is known: a plugin tool works in no folder, whatever it names.
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([...PLUGIN_TOOL_ARGS[tool.name]!].sort());
    }
  });
});

describe('where the helper tools work', () => {
  it('in no folder, whatever they name: they start, read, message and stop the run\'s own helpers', () => {
    expect(Object.keys(HELPER_TOOL_ARGS).sort()).toEqual(['get_helper', 'get_helper_result', 'list_helpers', 'message_helper', 'start_helpers', 'stop_helper', 'wait_for_helpers']);
    for (const name of Object.keys(HELPER_TOOL_ARGS)) {
      expect(stepPlaces({ name, server: 'otterflo' }, { helper: 'FIN-3', team: 'Finance' }), name).toEqual(NOWHERE);
    }
    // A coding agent's own tool of the same name is the sandbox's, never these.
    expect(stepPlaces({ name: 'get_helper_result', server: 'sandbox' }, { helper: 'FIN-3' })).toEqual(UNPLACED);
  });

  it("tells a step that reads a helper's result, which counts as using what the helper used", () => {
    expect(isHelperResultTool({ name: 'get_helper_result', server: 'otterflo' })).toBe(true);
    expect(isHelperResultTool({ name: 'get_helper', server: 'otterflo' })).toBe(false);
    expect(isHelperResultTool({ name: 'get_helper_result', server: 'sandbox' })).toBe(false);
  });
});

describe('skill steps (contracts/skills.md, \'"Used skill" steps\')', () => {
  const sandbox = (name: string) => ({ name, server: 'sandbox' });

  it("reads the skill a step names: Claude Code's Skill, OpenCode's skill, use_skill, and a read of a copy's SKILL.md", () => {
    expect(skillStepName(sandbox('Skill'), { skill: 'launch-email' })).toBe('launch-email');
    expect(skillStepName(sandbox('skill'), { id: 'launch-email' })).toBe('launch-email');
    expect(skillStepName(otterflo('use_skill'), { skill: 'workspace/launch-email' })).toBe('workspace/launch-email');
    expect(skillStepName(otterflo('save_skill'), { skill: 'launch-email', reason: 'x' })).toBe('launch-email');
    expect(skillStepName(sandbox('read'), { path: '/home/agent/.agents/skills/launch-email/SKILL.md' })).toBe('launch-email');
    expect(skillStepName(sandbox('Read'), { file_path: '/home/agent/.claude/skills/weekly-update/SKILL.md' })).toBe('weekly-update');
  });

  it('is none for other steps, and for input cut short', () => {
    expect(skillStepName(sandbox('read'), { path: '/Fernway/Skills/Launch email/SKILL.md' })).toBeNull();
    expect(skillStepName(sandbox('Bash'), { command: 'cat ~/.claude/skills/x/SKILL.md' })).toBeNull();
    expect(skillStepName(sandbox('Skill'), { skill: 'x', inputTruncated: true })).toBeNull();
    expect(skillStepName(otterflo('read_file'), { path: '/a' })).toBeNull();
  });

  it('leaves a skill tool unplaced unless the share roots place it at a skill the run was given', () => {
    expect(stepPlaces(otterflo('use_skill'), { skill: 'launch-email' })).toEqual(UNPLACED);
    expect(stepPlaces(sandbox('Skill'), { skill: 'launch-email' })).toEqual(UNPLACED);
    expect(Object.keys(SKILL_TOOL_ARGS).sort()).toEqual(['delete_skill', 'list_skills', 'save_skill', 'use_skill']);
  });

  it("knows every argument of the skill tools", async () => {
    const server = new McpServer({ name: 'otterflo', version: '1' }, { capabilities: { tools: {} } });
    registerSkillTools(server, () => ({}) as never, {}, true);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(SKILL_TOOL_ARGS).sort());
    for (const tool of tools) expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([...SKILL_TOOL_ARGS[tool.name]!].sort());
  });
});

describe('where generate_image works (contracts/model-routing.md, "Images")', () => {
  const otterflo = (name: string) => ({ name, server: 'otterflo' });

  it('knows every argument of generate_image', async () => {
    const server = new McpServer({ name: 'otterflo', version: '1' }, { capabilities: { tools: {} } });
    registerImageTools(server, async () => ({}) as never, {});
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name)).toEqual([IMAGE_TOOL_ARGS.tool]);
    expect(Object.keys(tools[0]!.inputSchema.properties ?? {}).sort()).toEqual([...IMAGE_TOOL_ARGS.paths, ...IMAGE_TOOL_ARGS.other].sort());
  });

  it('works where its references, its saveTo and its design are, and nowhere else without them', () => {
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'An otter', references: ['/Marketing/brand/logo.png', '/General/photo.jpg'], saveTo: '/Marketing/hero.png' })).toEqual({
      everywhere: false,
      paths: ['/Marketing/brand/logo.png', '/General/photo.jpg', '/Marketing/hero.png'],
      teams: [],
      taskIds: [],
    });
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'An otter', designId: '/Marketing/Spring launch/Social posts' })).toMatchObject({ paths: ['/Marketing/Spring launch/Social posts'] });
    // Without them it saves in its run's own folder or chat's own files.
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'An otter', size: '2K' })).toEqual(NOWHERE);
  });

  it('fails closed: a design named by its id, a path it cannot read, or an input cut short', () => {
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'x', designId: '4f0e2a77-1b2c-4d3e-8f90-123456789abc' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'x', references: ['/Marketing/../Finance/q4.png'] })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'x', references: [3] })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'x', saveTo: '/' })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('generate_image'), { prompt: 'x', inputTruncated: true })).toBe(UNPLACED);
    expect(stepPlaces(otterflo('generate_image'), undefined)).toBe(UNPLACED);
  });
});
