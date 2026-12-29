import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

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

  it('says that a task went back to an earlier version, in the words people see', async () => {
    const task = json(await call('create_task', { team: 'General', title: 'Order the badges' }));
    json(await call('update_task', { id: task.id, priority: 'high' }));
    json(await call('restore_version', { path: task.path, version: 1 }));
    expect(json(await call('get_task', { id: task.id })).recentActivity.map((item: { text: string }) => item.text).at(-1)).toBe('Went back to version 1.');
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === 'restore_version')!.description).toMatch(/^Puts a file back to an earlier version\. /);
    expect(tools.map((tool) => tool.description).join('\n')).not.toMatch(/rew(ind|ound)/i);
  });

  it('lists the tasks due by a day, as the app does for "Due this week"', async () => {
    const soon = json(await call('create_task', { team: 'General', title: 'Send the invoice', due: '2028-02-29' }));
    const later = json(await call('create_task', { team: 'General', title: 'Renew the domain', due: '2028-03-10' }));
    json(await call('create_task', { team: 'General', title: 'Tidy the drive' }));
    const due = async (args: Record<string, unknown>) => json(await call('list_tasks', { team: 'General', ...args })).tasks.map((task: { id: string }) => task.id);
    expect(await due({ dueBy: '2028-02-29' })).toEqual([soon.id]);
    expect(await due({ dueBy: '2028-03-10', status: ['todo'] })).toEqual([soon.id, later.id]);
    expect(await due({ dueBy: '2028-02-28' })).toEqual([]);
    expect(errorOf(await call('list_tasks', { dueBy: '2027-02-29' }))).toMatch(/Use a date such as 2026-12-04/);
    // The words that tell an agent what "due this week" means in the app.
    const tool = (await client.listTools()).tools.find((each) => each.name === 'list_tasks')!;
    expect((tool.inputSchema.properties as Record<string, { description?: string }>).dueBy!.description).toContain(
      'The app\'s "Due this week" is open tasks due by Sunday, late ones included.',
    );
  });

  it('refuses a stale baseVersion with an error that says what to do', async () => {
    const stale = errorOf(await call('update_task', { id: 'MKT-1', priority: 'urgent', baseVersion: 1 }));
    expect(stale).toMatch(/Not saved: MKT-1 changed after the version you sent\. It is now at version 2 \(saved by Claude Code for Alex Morgan at .*\)\. Read it with get_task, then try again with baseVersion 2\./);
    expect(json(await call('get_task', { id: 'MKT-1' })).priority).toBe('none');
  });

  it('gives the next task assigned to this agent', async () => {
    // In progress comes before To do, then priority.
    json(await call('create_task', { team: 'Marketing', title: 'Urgent fix', priority: 'urgent', assignee: 'me' }));
    expect(json(await call('next_task')).task).toMatchObject({ id: 'MKT-1', status: 'in_progress' });
    json(await call('update_task', { id: 'MKT-1', status: 'in_review' }));
    expect(json(await call('next_task')).task).toMatchObject({ id: 'MKT-3', priority: 'urgent' });
    json(await call('update_task', { id: 'MKT-3', status: 'done', assignee: null }));
    const none = json(await call('next_task', { team: 'Marketing' }));
    expect(none).toMatchObject({ task: null, you: 'agent:claude-code', message: expect.stringMatching(/Nothing is assigned to you \(agent:claude-code\) in To do or In progress/) });
    expect((await client.listTools()).tools.find((tool) => tool.name === 'next_task')!.description).toContain('else your most urgent To do.');
  });

  describe('people by name', () => {
    type Person = Awaited<ReturnType<TestApp['signUp']>>;
    const people: Record<string, Person> = {};
    const ref = (person: Person, name: string) => ({ id: `user:${person.userId}`, name });
    /** A member of the workspace. `name` replaces the one they signed up with. */
    const joins = async (key: string, signedUpAs: string, name = signedUpAs) => {
      const person = await t.signUp(signedUpAs);
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, person.userId]);
      if (name !== signedUpAs) await t.db.query('UPDATE users SET name = $2 WHERE id = $1', [person.userId, name]);
      people[key] = person;
    };
    const assign = async (assignee: string) => {
      const created = json(await call('create_task', { team: 'General', title: `For ${assignee.trim().slice(0, 40)}`, assignee }));
      return created.assignee;
    };
    const refusal = async (args: Record<string, unknown>, tool = 'create_task') => errorOf(await call(tool, tool === 'create_task' ? { team: 'General', title: 'Never made', ...args } : args));
    const works = () => `The person you work for is Alex Morgan (user:${ownerId}).`;

    beforeAll(async () => {
      await joins('samTaylor', 'Sam Taylor');
      await joins('samReed', 'Sam Reed');
      await joins('dana', 'Dana Brooks');
      // As macOS writes it: the accent is a mark of its own.
      await joins('renee', 'Renee Cole', 'Rene\u0301e Cole');
      await joins('yulia', 'Yulia Parker', 'Юлия Паркер');
      await joins('nameless', 'Blake Parker', '');
      await joins('emailAsName', 'Casey Reed', 'casey@acme.example');
      await joins('claude', 'Claude Ellis');
      await joins('left', 'Quinn Foster');
      await t.db.query('DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, people.left!.userId]);
      // In another workspace, with a name nobody has here.
      const outsider = await t.signUp('Riley Moore');
      await t.createWorkspace(outsider.agent, 'Elsewhere');
      people.outsider = outsider;
    });

    it('takes a whole name, or a first name one person has: any case, any script, spaces around it', async () => {
      expect(await assign('Sam Taylor')).toEqual(ref(people.samTaylor!, 'Sam Taylor'));
      expect(await assign(' SAM  REED ')).toEqual(ref(people.samReed!, 'Sam Reed'));
      expect(await assign('dana')).toEqual(ref(people.dana!, 'Dana Brooks'));
      for (const given of ['Ren\u00e9e', 'REN\u00c9E COLE']) expect((await assign(given)).id, given).toBe(`user:${people.renee!.userId}`);
      expect((await assign('юлия')).id).toBe(`user:${people.yulia!.userId}`);
      // The person the agent works for, by their name. "me" stays the agent, however it is written.
      expect(await assign('Alex Morgan')).toEqual(ref({ userId: ownerId } as Person, 'Alex Morgan'));
      for (const given of ['me', 'Me', ' ME ']) expect(await assign(given)).toEqual({ id: 'agent:claude-code', name: 'Claude Code' });
      // IDs work as before.
      expect(await assign(`user:${people.dana!.userId}`)).toEqual(ref(people.dana!, 'Dana Brooks'));
      expect(await assign('agent:codex')).toEqual({ id: 'agent:codex', name: 'Codex' });
    });

    it('sets a reviewer by name on a new task and on one that exists, and filters the list by name', async () => {
      const created = json(await call('create_task', { team: 'General', title: 'Write the help article', assignee: 'me', reviewer: 'Dana' }));
      expect(created).toMatchObject({ assignee: { id: 'agent:claude-code' }, reviewer: ref(people.dana!, 'Dana Brooks') });
      // What the tool's own words ask of an agent whose work is done.
      const handed = json(await call('update_task', { id: created.id, status: 'in_review', reviewer: 'alex morgan', assignee: 'Dana Brooks' }));
      expect(handed).toMatchObject({ status: 'in_review', reviewer: { id: `user:${ownerId}`, name: 'Alex Morgan' }, assignee: ref(people.dana!, 'Dana Brooks') });
      const listed = json(await call('list_tasks', { assignee: 'Dana Brooks', status: ['in_review'] }));
      expect(listed.tasks.map((task: { id: string }) => task.id)).toEqual([created.id]);
      expect(json(await call('list_tasks', { assignee: 'none', status: ['in_review'] })).tasks.every((task: { assignee: unknown }) => task.assignee === null)).toBe(true);
      // Null still clears both.
      expect(json(await call('update_task', { id: created.id, reviewer: null, assignee: null }))).toMatchObject({ assignee: null });
    });

    it('never picks one of two, and saves nothing then', async () => {
      const before = json(await call('list_tasks', { team: 'General', limit: 200 })).total;
      const twoSams = `Two people are called Sam: Sam Taylor (user:${people.samTaylor!.userId}), Sam Reed (user:${people.samReed!.userId}). Say which with user:<id>. If you can't tell, ask. ${works()}`;
      expect(await refusal({ assignee: 'Sam' })).toBe(twoSams);
      expect(await refusal({ reviewer: 'sam' })).toBe(twoSams.replace('called Sam', 'called sam'));
      expect(await refusal({ assignee: 'Sam' }, 'list_tasks')).toBe(twoSams);
      expect(json(await call('list_tasks', { team: 'General', limit: 200 })).total).toBe(before);
      // Together with a link to a design: the link isn't saved either, nor the other fields.
      const task = json(await call('create_task', { team: 'General', title: 'Pick a cover' }));
      expect(await refusal({ id: task.id, assignee: 'Sam', priority: 'high', comment: 'Yours, Sam.', linkDesigns: ['/General/Nowhere'] }, 'update_task')).toBe(twoSams);
      const same = json(await call('get_task', { id: task.id }));
      expect(same).toMatchObject({ version: task.version, priority: 'none', assignee: null });
      expect(same.recentActivity).toHaveLength(1);
      // The ID from the error is what goes through.
      expect(json(await call('update_task', { id: task.id, assignee: `user:${people.samReed!.userId}` })).assignee).toEqual(ref(people.samReed!, 'Sam Reed'));
    });

    it("finds nobody who left, nobody of another workspace, and says who the agent's own person is", async () => {
      for (const given of ['Quinn Foster', 'Riley Moore', 'Riley']) {
        const problem = await refusal({ assignee: given });
        expect(problem, given).toBe(`Nobody in this workspace is called "${given}". If you can't tell who is meant, ask. ${works()}`);
      }
      expect(await refusal({ assignee: `user:${people.left!.userId}` })).toMatch(/is not a member of this workspace/);
      expect(await refusal({ assignee: 'Renee' })).toContain(`Did you mean Renée Cole (user:${people.renee!.userId})?`.normalize('NFD'));
    });

    it("takes a name that is also an agent's for neither, and no agent as a reviewer", async () => {
      expect(await refusal({ assignee: 'Claude' })).toContain(`"Claude" is a person here, Claude Ellis (user:${people.claude!.userId}), and an agent, Claude Code (agent:claude-code)`);
      expect((await assign('Claude Ellis')).id).toBe(`user:${people.claude!.userId}`);
      expect(await refusal({ assignee: 'Codex' })).toContain('Nobody in this workspace is called "Codex". That is an agent: Codex (agent:codex).');
      for (const reviewer of ['me', 'agent:codex', 'agent:claude-code']) {
        expect(await refusal({ reviewer }), reviewer).toBe(`A person reviews, not an agent: name them, or use user:<id>. ${works()}`);
      }
    });

    it('never says an email, and never takes one: in an answer, an error or an activity', async () => {
      const emails = Object.values(people).map((person) => person.email);
      const said: string[] = [];
      const hears = async (tool: string, args: Record<string, unknown>) => {
        const result = await call(tool, args);
        said.push(result.content[0]!.text);
        return result;
      };
      for (const given of [people.nameless!.email, people.dana!.email, 'casey@acme.example']) {
        expect(errorOf(await hears('create_task', { team: 'General', title: 'Never made', assignee: given }))).toBe(`Use a person's name, not an email address. ${works()}`);
      }
      for (const given of ['Blake', 'Casey', 'nobody at all']) expect(errorOf(await hears('create_task', { team: 'General', title: 'Never made', reviewer: given }))).toMatch(/^Nobody in this workspace/);
      // A task with people who gave no name, or an email as one, in every place a person is named.
      const task = json(await hears('create_task', { team: 'General', title: 'Water the plants', assignee: `user:${people.nameless!.userId}`, reviewer: `user:${people.emailAsName!.userId}` }));
      expect(task).toMatchObject({ assignee: ref(people.nameless!, 'someone without a name'), reviewer: ref(people.emailAsName!, 'someone without a name') });
      await people.nameless!.agent.patch(`/v1/tasks/${task.id}?workspaceId=${workspaceId}`).send({ status: 'in_progress', assignee: `user:${people.emailAsName!.userId}` }).expect(200);
      await people.nameless!.agent.post(`/v1/tasks/${task.id}/comments?workspaceId=${workspaceId}`).send({ content: 'On it.' }).expect(201);
      const read = json(await hears('get_task', { id: task.id }));
      expect(read).toMatchObject({ updatedBy: 'someone without a name', createdBy: 'Claude Code for Alex Morgan' });
      expect(read.recentActivity.map((item: { by: string }) => item.by)).toEqual(['Claude Code for Alex Morgan', 'someone without a name', 'someone without a name']);
      // The change has the time of the server's clock, the comment the database's: which of the two comes first says nothing here.
      expect(read.recentActivity.map((item: { text: string }) => item.text)).toContainEqual(expect.stringContaining('assignee: someone without a name → someone without a name'));
      expect(errorOf(await hears('update_task', { id: task.id, priority: 'high', baseVersion: 1 }))).toContain('(saved by someone without a name at ');
      await hears('list_tasks', { team: 'General', limit: 200 });
      for (const text of said) for (const email of [...emails, 'casey@acme.example']) expect(text).not.toContain(email);
      // The app keeps showing people the email of a colleague without a name.
      const forPeople = (await people.dana!.agent.get(`/v1/tasks/${task.id}?workspaceId=${workspaceId}`).expect(200)).body;
      expect(forPeople.updatedBy.name).toBe(people.nameless!.email);
    });

    it("says no email in the error of a run whose person left, in the server's own words for it", async () => {
      await joins('gone', 'Drew Ellis', '');
      const task = json(await call('create_task', { team: 'General', title: 'Order the chairs' }));
      const run = (await people.gone!.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${workspaceId}`).send({ agent: 'otterflo' }).expect(201)).body;
      await t.db.query('DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, people.gone!.userId]);
      const refused = await fetch(`${t.url}/internal/runs/${run.id}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
      expect(refused.status).toBe(403);
      // The runner ends the run with that answer.
      const { error } = (await refused.json()) as { error: { message: string } };
      expect(error.message).not.toContain('@');
      const failed = { error: `The run could not start: ${error.message}` };
      await t.redis.xadd('otterflo:run-events', '*', 'runId', run.id, 'type', 'run.failed', 'data', JSON.stringify(failed));
      const said = await eventually(async () => {
        const { recentActivity } = json(await call('get_task', { id: task.id }));
        return recentActivity.find((item: { text: string }) => item.text.startsWith('Agent run, failed'));
      });
      expect(said).toMatchObject({
        by: 'Otterflo for someone without a name',
        text: "Agent run, failed. The run could not start: The person this run works for is no longer a member of this workspace, so the run can't act for them.",
      });
    });

    it('tells agents how to name people, and when to take a task or hand it on', async () => {
      const { tools } = await client.listTools();
      const words = (tool: string, field?: string) => {
        const found = tools.find((each) => each.name === tool)!;
        return field ? (found.inputSchema.properties as Record<string, { description?: string }>)[field]!.description! : found.description!;
      };
      for (const tool of ['create_task', 'update_task']) {
        expect(words(tool, 'assignee')).toContain("To give it to the person you work for, use their name. 'me' is you, the agent.");
        expect(words(tool, 'reviewer')).toContain('A person, never an agent');
      }
      expect(words('update_task')).toContain("Take a task yourself (assignee 'me') when you do its work.");
      expect(words('update_task')).toContain(
        'When the work is done and someone should look, set it to in_review and name them as reviewer: the person you work for, unless they named someone else.',
      );
    });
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
