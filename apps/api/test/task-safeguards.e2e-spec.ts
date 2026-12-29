// Task files that don't read cleanly (contracts/tasks-api.md, "Files that don't read cleanly"):
// forgiving reading, the last good read, repair, check, the MCP file tools' taskProblem, and no
// made-up status changes for routines.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/** Words the person fixing a file shouldn't have to know. */
const TECHNICAL = /yaml|front matter|frontmatter|mapping|scalar/i;

describe('task files that do not read cleanly (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let marketing: Json;
  let client: Client;

  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);
  const textAt = (path: string) => nodeAt(path)?.versions.at(-1)?.content.toString('utf8');
  const tasks = async (person: Person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[];
  const listed = async (where: (task: Json) => boolean) => (await tasks()).find(where);

  /** Calls the storage service as Alex, the way her desktop app or editor would. */
  async function storage(method: string, path: string, body?: string | Json) {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': typeof body === 'string' ? 'text/markdown' : 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json()) as Json;
  }
  const writeFile = (folder: string, name: string, text: string) =>
    storage('POST', `/v1/files?parentId=${nodeAt(folder)!.id}&name=${encodeURIComponent(name)}`, text);
  /** Saves a new version by hand, and waits for the index to read it. */
  async function saveByHand(path: string, text: string) {
    const node = nodeAt(path)!;
    const saved = await storage('PUT', `/v1/nodes/${node.id}/content?baseVersion=${node.versions.at(-1)!.version}`, text);
    const version = saved.version.version as number;
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT version FROM task_index WHERE node_id = $1`, [node.id]);
      return rows[0]?.version === version ? true : undefined;
    });
    return version;
  }
  const repair = (person: Person, body: Json) => person.agent.post(`/v1/workspaces/${ws}/tasks/repair`).send(body);
  const check = (person: Person, body: Json) => person.agent.post(`/v1/workspaces/${ws}/tasks/check`).send(body);
  const call = async (name: string, args: Json) => (await client.callTool({ name, arguments: args })) as ToolResult;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Software')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    // A key follows its person's rules, under which writes ask: Alex allows them here.
    await allowKeyWrites(alex.agent, ws);
    client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  });
  afterAll(async () => {
    await client?.close();
    await t?.close();
  });

  const PATH = '/Marketing/Tasks/MKT-1 Draft launch emails.md';
  let nodeId: string;
  let notesId: string;

  it('keeps the last good status and title of a file that breaks, with an error in plain words', async () => {
    const created = (
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft launch emails', status: 'in_progress', description: 'Three emails.' }).expect(201)
    ).body;
    expect(created).toMatchObject({ id: 'MKT-1', path: PATH, version: 1, recovered: false, lastGoodVersion: 1, unreadFields: [] });
    nodeId = created.nodeId;
    await alex.agent.post('/v1/tasks/MKT-1/comments').send({ content: 'Start with the announcement.' }).expect(201);

    // Someone edits the file by hand and breaks two lines.
    const version = await saveByHand(PATH, '---\nid: MKT-1\ntitle Draft launch emails, second pass\nstatus: doing!\npriority: high\nrank: a0\n---\n\nThree emails.\n');
    const error =
      'Otterflo can\'t read the line "title Draft launch emails, second pass". Put a colon after title, as in "title: Draft launch emails". ' +
      'The status "doing!" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.';
    const row = await listed((task) => task.id === 'MKT-1');
    expect(row).toMatchObject({
      id: 'MKT-1',
      title: 'Draft launch emails',
      status: 'in_progress',
      priority: 'high',
      nodeId,
      error,
      recovered: true,
      lastGoodVersion: 1,
      unreadFields: ['status', 'title'],
    });
    expect(row!.error).not.toMatch(TECHNICAL);
    expect((await alex.agent.get('/v1/tasks/MKT-1').expect(200)).body).toMatchObject({
      id: 'MKT-1',
      title: 'Draft launch emails',
      status: 'in_progress',
      version,
      error,
      lastGoodVersion: 1,
      unreadFields: ['status', 'title'],
      description: 'Three emails.',
    });
    // It still owns its ID: comments go on it, and its activity has them.
    await alex.agent.post('/v1/tasks/MKT-1/comments').send({ content: 'The file broke; still here.' }).expect(201);
    const activity = (await alex.agent.get('/v1/tasks/MKT-1/activity').expect(200)).body as Json[];
    expect(activity.filter((item) => item.type === 'comment')).toHaveLength(2);
    // Fields it can't read are no change: they still show from the last good read.
    expect(activity.find((item) => item.version === 2)!.changes).toEqual([{ field: 'priority', from: 'none', to: 'high' }]);
  });

  it('lists a file that never read cleanly with a null status and no last good read', async () => {
    const written = await writeFile('/Marketing/Tasks', 'Notes.md', "---\ntitle: Call Acme's vendors\nstatus: whenever\n---\n\nAsk about pricing.\n");
    notesId = written.node.id;
    const row = await eventually(async () => await listed((task) => task.nodeId === notesId));
    expect(row).toMatchObject({
      id: null,
      title: "Call Acme's vendors",
      status: null,
      path: '/Marketing/Tasks/Notes.md',
      recovered: false,
      lastGoodVersion: null,
      unreadFields: [],
      error: 'This task has no id. Add a line such as "id: MKT-12". The status "whenever" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.',
    });
  });

  it('repairs a file from its last good read, as the person, in a new version', async () => {
    const res = await repair(alex, { nodeId, baseVersion: 2 }).expect(200);
    expect(res.body).toMatchObject({
      id: 'MKT-1',
      title: 'Draft launch emails',
      status: 'in_progress',
      priority: 'high',
      version: 3,
      error: null,
      recovered: false,
      lastGoodVersion: 3,
      unreadFields: [],
      description: 'Three emails.',
      updatedBy: { userId: alex.userId, name: 'Alex Morgan', agent: null },
    });
    // What it couldn't read is kept, as a comment; the description is as it was.
    expect(textAt(PATH)).toBe(
      '---\nid: MKT-1\ntitle: Draft launch emails\nstatus: in_progress\npriority: high\nrank: a0\n# title Draft launch emails, second pass\n---\n\nThree emails.\n',
    );
    expect(nodeAt(PATH)!.versions.at(-1)!.createdBy).toEqual({ userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null, device: null });
    expect(await listed((task) => task.id === 'MKT-1')).toMatchObject({ error: null, unreadFields: [], lastGoodVersion: 3, recovered: false });
    // Back as they were in the last good read: nothing changed.
    const activity = (await alex.agent.get('/v1/tasks/MKT-1/activity').expect(200)).body as Json[];
    expect(activity.find((item) => item.version === 3)!.changes).toEqual([]);
    // A file that reads cleanly is returned as it is.
    expect((await repair(alex, { nodeId }).expect(200)).body.version).toBe(3);
  });

  it("repairs a file that never read cleanly: the team's next ID, its title, status Todo", async () => {
    const res = await repair(alex, { nodeId: notesId }).expect(200);
    expect(res.body).toMatchObject({ id: 'MKT-2', title: "Call Acme's vendors", status: 'todo', priority: 'none', version: 2, error: null, description: 'Ask about pricing.' });
    expect(textAt('/Marketing/Tasks/Notes.md')).toBe("---\nid: MKT-2\ntitle: Call Acme's vendors\nstatus: todo\npriority: none\n---\n\nAsk about pricing.\n");
    expect(await listed((task) => task.nodeId === notesId)).toMatchObject({ id: 'MKT-2', status: 'todo', error: null, lastGoodVersion: 2 });
    // The counter moved on.
    expect((await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'After the repair' }).expect(201)).body.id).toBe('MKT-3');
  });

  it('refuses a stale baseVersion with 409 and the current task, and checks who may repair what', async () => {
    await saveByHand(PATH, '---\nid: MKT-1\ntitle: Draft launch emails\nstatus: doing!\n---\n\nThree emails.\n');
    const stale = await repair(alex, { nodeId, baseVersion: 3 }).expect(409);
    expect(stale.body.error).toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/MKT-1 changed after version 3: it is now at version 4/),
      current: { id: 'MKT-1', version: 4, status: 'in_progress', unreadFields: ['status'] },
    });
    expect(textAt(PATH)).toContain('status: doing!');

    // Not a task file; a file the person can't see; nothing at all.
    const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201)).body;
    const projectFile = nodeAt('/Marketing/Projects/Spring launch/project.md')!;
    expect(project.path).toBe('/Marketing/Projects/Spring launch');
    expect((await repair(alex, { nodeId: projectFile.id }).expect(400)).body.error.message).toMatch(/isn't a task file/);
    await repair(sam, { nodeId }).expect(404);
    await repair(alex, { nodeId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    await repair(alex, { nodeId: 'MKT-1' }).expect(400);
    expect(textAt(PATH)).toContain('status: doing!');
  });

  it('rewrites front matter that read only with recovery cleanly when the API changes the task', async () => {
    await saveByHand(PATH, '---\ntitle: Fix: the launch emails\nid: MKT-1\nstatus: Doing\nowner_notes: keep me\n---\n\nThree emails.\n');
    expect(await listed((task) => task.id === 'MKT-1')).toMatchObject({ title: 'Fix: the launch emails', status: 'in_progress', recovered: true, error: null, unreadFields: [] });
    const changed = await alex.agent.patch('/v1/tasks/MKT-1').send({ priority: 'low' }).expect(200);
    expect(changed.body).toMatchObject({ title: 'Fix: the launch emails', status: 'in_progress', priority: 'low', recovered: false, error: null });
    expect(textAt(PATH)).toBe('---\nid: MKT-1\ntitle: "Fix: the launch emails"\nstatus: in_progress\npriority: low\nowner_notes: keep me\n---\n\nThree emails.\n');
    // A change that changes nothing makes no version, even for a file that reads only with recovery.
    await saveByHand(PATH, '---\nid: MKT-1\ntitle: Fix: the launch emails\nstatus: in_progress\n---\n\nThree emails.\n');
    const before = nodeAt(PATH)!.versions.length;
    await alex.agent.patch('/v1/tasks/MKT-1').send({ status: 'in_progress' }).expect(200);
    expect(nodeAt(PATH)!.versions.length).toBe(before);
  });

  it('checks text as the index would read it at a path, saving nothing, for any member', async () => {
    const path = '/Marketing/Tasks/MKT-9 Plan the webinar.md';
    expect((await check(alex, { path, text: '---\nid: MKT-9\ntitle: Plan: the webinar\nstatus: wip\n---\n' }).expect(200)).body).toEqual({
      task: true,
      error: null,
      recovered: true,
      fields: { id: 'MKT-9', title: 'Plan: the webinar', status: 'in_progress', priority: 'none', assignee: null, reviewer: null, labels: [], due: null, design: null, parent: null },
    });
    const broken = (await check(sam, { path, text: '---\nid: MKT-9\nstatus: whenever\n---\n' }).expect(200)).body;
    expect(broken).toMatchObject({ task: true, recovered: false, fields: { status: null }, error: expect.stringMatching(/The status "whenever"/) });
    expect((await check(alex, { path: '/Marketing/notes.md', text: 'status: whenever' }).expect(200)).body).toEqual({ task: false, error: null, recovered: null, fields: null });
    expect(nodeAt(path)).toBeUndefined();
    await check(alex, { path }).expect(400);
    const stranger = await t.signUp('Reese Brooks');
    expect((await check(stranger, { path, text: '' })).status).toBeGreaterThanOrEqual(403);
  });

  it('adds taskProblem when an agent writes a task file that does not read cleanly', async () => {
    const path = '/Marketing/Tasks/MKT-40 From an agent.md';
    const wrote = await call('write_file', { path, content: '---\nid: MKT-40\ntitle: From an agent\nstatus: whenever\n---\n' });
    expect(wrote.isError, wrote.content[0]?.text).toBeFalsy();
    expect(JSON.parse(wrote.content[0]!.text)).toMatchObject({
      path,
      created: true,
      taskProblem: 'The status "whenever" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.',
    });
    // Its slip fixed, it reads; files outside tasks/ are never checked.
    const fixed = JSON.parse((await call('write_file', { path, content: '---\nid: MKT-40\ntitle: From: an agent\nstatus: todo\n---\n', baseVersion: 1 })).content[0]!.text);
    expect(fixed).not.toHaveProperty('taskProblem');
    const note = JSON.parse((await call('write_file', { path: '/Marketing/notes.md', content: '---\nstatus: whenever\n---\n' })).content[0]!.text);
    expect(note).not.toHaveProperty('taskProblem');
    expect(await eventually(async () => await listed((task) => task.id === 'MKT-40' && task.recovered === true))).toMatchObject({ title: 'From: an agent', error: null });
  });

  describe('routines', () => {
    let sales: Json;
    let routine: Json;
    const pending = async () => (await t.db.query(`SELECT * FROM routine_pending WHERE routine_id = $1`, [routine.id])).rows[0] as Json | undefined;

    beforeAll(async () => {
      sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body;
      const res = await alex.agent.post(`/v1/workspaces/${ws}/routines`).send({
        name: 'Status changes',
        folder: { teamId: sales.id },
        instruction: 'Note what moved.',
        triggers: [{ kind: 'event', on: ['task.status_changed'] }],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      routine = res.body;
    });
    // Suites share the database: a routine left with an open window would fire in another suite's scheduler tick.
    afterAll(async () => {
      if (routine) await alex.agent.delete(`/v1/routines/${routine.id}`).expect(204);
    });

    it('sees no status change when a file breaks, reads only with recovery, or is shown from its last good read', async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Call Acme', status: 'todo' }).expect(201)).body;
      const path = task.path as string;
      // A real change: the status reads, though the due date doesn't (so this isn't a last good read).
      await saveByHand(path, '---\nid: SAL-1\ntitle: Call Acme\nstatus: done\ndue: soon\n---\n');
      // The status can't be read: it is shown from the last good read (Todo), which is no change.
      await saveByHand(path, '---\nid: SAL-1\ntitle: Call Acme\nstatus: soonish\n---\n');
      expect(await listed((row) => row.nodeId === task.nodeId)).toMatchObject({ status: 'todo', unreadFields: ['status'] });
      // Read only with recovery, in another spelling of the same status.
      await saveByHand(path, '---\nid: SAL-1\ntitle: Call: Acme\nstatus: To Do\n---\n');
      // Nothing Otterflo can read: every field from the last good read.
      await saveByHand(path, 'Just notes now.\n');
      expect(await listed((row) => row.nodeId === task.nodeId)).toMatchObject({ id: 'SAL-1', status: 'todo', unreadFields: expect.arrayContaining(['status', 'title']) });
      // A file that never read cleanly, whose status then can't be read: unknown is no change.
      const visit = await writeFile('/Sales/Tasks', 'Visit.md', '---\ntitle: Visit Acme\nstatus: in_progress\n---\n');
      await eventually(async () => await listed((row) => row.nodeId === visit.node.id));
      await saveByHand('/Sales/Tasks/Visit.md', '---\ntitle: Visit Acme\nstatus: soonish\n---\n');
      expect(await listed((row) => row.nodeId === visit.node.id)).toMatchObject({ status: null, lastGoodVersion: null });

      // A real change, after them all.
      await alex.agent.patch(`/v1/tasks/SAL-1?workspaceId=${ws}`).send({ status: 'in_review' }).expect(200);
      await eventually(async () => ((await pending())?.changes.some((c: Json) => c.to === 'in_review') ? true : undefined));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect((await pending())!.changes).toEqual([
        expect.objectContaining({ kind: 'task.status_changed', taskId: 'SAL-1', from: 'todo', to: 'done' }),
        expect.objectContaining({ kind: 'task.status_changed', taskId: 'SAL-1', from: 'todo', to: 'in_review' }),
      ]);
    });
  });
});
