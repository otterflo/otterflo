import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, startTestApp, type TestApp } from './setup/test-app.js';

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('MCP task tools (e2e)', () => {
  let t: TestApp;
  let workspaceId: string;
  let ownerId: string;
  let client: Client;

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text);
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ownerId = owner.userId;
    workspaceId = (await t.createWorkspace(owner.agent, 'Agents at work')).id;
    const marketing = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await owner.agent.post(`/v1/workspaces/${workspaceId}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201);
    const key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key;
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

  it('adds the five task tools to the six file tools', async () => {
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
      // contracts/workspace-map.md.
      'workspace_map',
      'describe_folder',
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
      // contracts/github.md, "Watching a pull request".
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
      'get_instructions',
      'update_instructions',
      // contracts/memory.md, "MCP tools", while memory is on.
      'remember',
      'recall',
      // contracts/agent-swarms.md, "The MCP tools".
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
      'check_approval',
    ]);
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    expect(byName.list_tasks!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.update_task!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(client.getInstructions()).toMatch(/list_tasks/);
  });

  it('creates, lists, reads and updates tasks as "Claude Code for Alex Morgan"', async () => {
    const created = json(
      await call('create_task', { team: 'Marketing', project: 'spring launch', title: 'Draft launch emails', description: 'Three emails.', assignee: 'me', labels: ['email'] }),
    );
    expect(created).toMatchObject({
      id: 'MKT-1',
      status: 'todo',
      assignee: { id: 'agent:claude-code', name: 'Claude Code' },
      team: 'Marketing',
      project: 'Spring launch',
      path: '/Marketing/Projects/Spring launch/Tasks/MKT-1 Draft launch emails.md',
      version: 1,
      createdBy: 'Claude Code for Alex Morgan',
    });
    // The storage service recorded the agent for the person.
    const file = () => [...t.storage.nodes.values()].find((n) => n.workspaceId === workspaceId && n.name === 'MKT-1 Draft launch emails.md')!;
    expect(file().versions[0]!.createdBy).toEqual({ userId: ownerId, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: null, device: null });

    json(await call('create_task', { team: 'MKT', title: 'Plan the webinar', priority: 'high' }));
    const listed = json(await call('list_tasks', { team: 'mkt' }));
    expect(listed.tasks.map((task: { id: string }) => task.id)).toEqual(['MKT-1', 'MKT-2']);
    expect(json(await call('list_tasks', { assignee: 'me' })).tasks.map((task: { id: string }) => task.id)).toEqual(['MKT-1']);
    expect(json(await call('list_tasks', { project: 'Spring launch', status: ['todo'] })).total).toBe(1);
    expect(json(await call('list_tasks', { query: 'webinar', limit: 1 }))).toMatchObject({ total: 1, truncated: false });
    // The database stops at the limit and still counts every match.
    const first = json(await call('list_tasks', { team: 'mkt', limit: 1 }));
    expect(first).toMatchObject({ total: 2, truncated: true });
    expect(first.tasks.map((task: { id: string }) => task.id)).toEqual(['MKT-1']);

    const task = json(await call('get_task', { id: 'mkt-1' }));
    expect(task).toMatchObject({ id: 'MKT-1', description: 'Three emails.', version: 1 });
    expect(task.recentActivity).toEqual([{ at: expect.any(String), by: 'Claude Code for Alex Morgan', type: 'version', text: 'Created the task.' }]);

    const updated = json(await call('update_task', { id: 'MKT-1', status: 'in_progress', comment: 'Starting on the drafts.', baseVersion: 1 }));
    expect(updated).toMatchObject({ id: 'MKT-1', status: 'in_progress', version: 2, updatedBy: 'Claude Code for Alex Morgan', comment: { id: expect.any(String) } });
    const after = json(await call('get_task', { id: 'MKT-1' }));
    expect(after.recentActivity.map((item: { text: string }) => item.text)).toEqual([
      'Created the task.',
      // The In progress column was empty, so the rank stays a0.
      'status: "todo" → "in_progress"',
      'Starting on the drafts.',
    ]);
    expect(file().versions.map((v) => v.createdBy.agent?.name)).toEqual(['Claude Code', 'Claude Code']);
  });

  it('refuses a stale baseVersion with an error that says what to do', async () => {
    const stale = errorOf(await call('update_task', { id: 'MKT-1', priority: 'urgent', baseVersion: 1 }));
    expect(stale).toMatch(/Not saved: MKT-1 changed after the version you sent\. It is now at version 2 \(saved by Claude Code for Alex Morgan at .*\)\. Read it with get_task, then try again with baseVersion 2\./);
    expect(json(await call('get_task', { id: 'MKT-1' })).priority).toBe('none');
  });

  it('gives the next task assigned to this agent', async () => {
    // In progress comes before Todo, then priority.
    json(await call('create_task', { team: 'Marketing', title: 'Urgent fix', priority: 'urgent', assignee: 'me' }));
    expect(json(await call('next_task')).task).toMatchObject({ id: 'MKT-1', status: 'in_progress' });
    json(await call('update_task', { id: 'MKT-1', status: 'in_review' }));
    expect(json(await call('next_task')).task).toMatchObject({ id: 'MKT-3', priority: 'urgent' });
    json(await call('update_task', { id: 'MKT-3', status: 'done', assignee: null }));
    const none = json(await call('next_task', { team: 'Marketing' }));
    expect(none).toMatchObject({ task: null, you: 'agent:claude-code', message: expect.stringMatching(/Nothing is assigned to you/) });
  });

  it('returns tool errors an agent can act on', async () => {
    expect(errorOf(await call('create_task', { team: 'Nope', title: 'x' }))).toMatch(/No team "Nope" that you can use\. Teams: General \(GEN\), Marketing \(MKT\)\./);
    expect(errorOf(await call('create_task', { team: 'Marketing', project: 'Moon base', title: 'x' }))).toMatch(/No project "Moon base" in Marketing\. Projects: Spring launch\./);
    expect(errorOf(await call('get_task', { id: 'MKT-999' }))).toMatch(/Task MKT-999 not found\. Use list_tasks/);
    expect(errorOf(await call('update_task', { id: 'MKT-2' }))).toMatch(/Nothing to change/);
    expect(errorOf(await call('update_task', { id: 'MKT-2', assignee: 'user:00000000-0000-4000-8000-000000000000' }))).toMatch(/not a member of this workspace/);
    expect((await call('get_task', { id: 'twelve' })).isError).toBe(true);
    expect((await call('create_task', { team: 'Marketing', title: 'x', due: '2026-13-01' })).isError).toBe(true);
  });
});
