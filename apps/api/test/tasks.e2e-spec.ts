import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Agent = Awaited<ReturnType<TestApp['signUp']>>['agent'];

describe('team keys, projects and tasks (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  /** The live node at a path in the mock storage service. */
  const nodeAt = (workspaceId: string, path: string) =>
    [...t.storage.nodes.values()].find((n) => n.workspaceId === workspaceId && !n.deleted && t.storage.pathOf(n) === path);
  const textAt = (workspaceId: string, path: string) => nodeAt(workspaceId, path)?.versions.at(-1)?.content.toString('utf8');

  const storageToken = async (agent: Agent, workspaceId: string) =>
    (await agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body.token as string;

  /** Writes a file straight to the storage service, the way a desktop app or an agent would. */
  async function writeFile(token: string, parentId: string, name: string, content: string) {
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: content,
    });
    expect(res.status).toBe(201);
    return (await res.json()) as { node: { id: string } };
  }

  async function storageCallJson(token: string, method: string, path: string, json: unknown) {
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(json),
    });
    expect(res.status).toBeLessThan(300);
    return (await res.json()) as { id: string };
  }

  async function storageCall(token: string, method: string, path: string, json?: unknown) {
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    });
    expect(res.status).toBeLessThan(300);
  }

  it('derives team keys from names; owners and admins change them', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Keys');
    const create = (name: string, extra: Record<string, unknown> = {}) =>
      owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name, color: 'violet', ...extra });

    const general = (await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body[0];
    expect(general).toMatchObject({ name: 'General', key: 'GEN' });

    const keys: Record<string, string> = {};
    for (const name of ['Marketing', 'Sales', 'Development', 'Customer data', 'Customer success', 'Marketing ops']) {
      keys[name] = (await create(name).expect(201)).body.key;
    }
    expect(keys).toEqual({
      Marketing: 'MKT',
      Sales: 'SAL',
      Development: 'DEV',
      'Customer data': 'DATA',
      'Customer success': 'CS',
      'Marketing ops': 'MO',
    });

    // A chosen key, upper-cased; taken and malformed keys are refused.
    expect((await create('Growth', { key: 'grow' }).expect(201)).body.key).toBe('GROW');
    expect((await create('Field sales', { key: 'SAL' }).expect(409)).body.error.code).toBe('conflict');
    await create('Partners', { key: 'P1' }).expect(400);
    // A second team whose first choice is taken gets another key.
    expect((await create('Marketeers').expect(201)).body.key).toBe('MAR');

    const teams = (await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body as Array<{ id: string; name: string }>;
    const marketing = teams.find((team) => team.name === 'Marketing')!;
    const renamed = await owner.agent.patch(`/v1/workspaces/${workspaceId}/teams/${marketing.id}`).send({ key: 'mkg' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'Marketing', key: 'MKG' });
    await owner.agent.patch(`/v1/workspaces/${workspaceId}/teams/${marketing.id}`).send({ key: 'SAL' }).expect(409);
    await owner.agent.patch(`/v1/workspaces/${workspaceId}/teams/${marketing.id}`).send({ key: 'M' }).expect(400);

    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    await member.agent.patch(`/v1/workspaces/${workspaceId}/teams/${marketing.id}`).send({ key: 'SAM' }).expect(403);
  });

  describe('in one workspace', () => {
    let owner: Awaited<ReturnType<TestApp['signUp']>>;
    let workspaceId: string;
    let marketing: { id: string; rootId: string; key: string };
    let general: { id: string; rootId: string };
    let project: { id: string; path: string; nodeId: string };

    beforeAll(async () => {
      owner = await t.signUp('Alex Morgan');
      workspaceId = (await t.createWorkspace(owner.agent, 'Acme')).id;
      marketing = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
      general = (await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body[0];
    });

    const tasksOf = async (query = '') =>
      (await owner.agent.get(`/v1/workspaces/${workspaceId}/tasks${query}`).expect(200)).body as Array<Record<string, unknown>>;
    const idsOf = async (query = '') => (await tasksOf(query)).map((task) => task.id);

    it('creates a project: its folder, project.md and an empty tasks/ folder, written as the person', async () => {
      const res = await owner.agent
        .post(`/v1/workspaces/${workspaceId}/projects`)
        .send({ teamId: marketing.id, name: 'Spring launch', lead: owner.userId, targetDate: '2026-12-15' })
        .expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        teamId: marketing.id,
        name: 'Spring launch',
        status: 'planned',
        lead: { type: 'user', id: owner.userId, name: 'Alex Morgan' },
        targetDate: '2026-12-15',
        path: '/Marketing/Projects/Spring launch',
        nodeId: nodeAt(workspaceId, '/Marketing/Projects/Spring launch')!.id,
        progress: { done: 0, total: 0 },
        error: null,
        icon: null,
      });
      project = res.body;

      // In the team's projects folder, made for it (contracts/tasks-api.md, "The projects folder").
      expect(nodeAt(workspaceId, '/Marketing/Projects')?.kind).toBe('folder');
      expect(nodeAt(workspaceId, '/Marketing/Spring launch')).toBeUndefined();
      expect(nodeAt(workspaceId, '/Marketing/Projects/Spring launch/Tasks')?.kind).toBe('folder');
      expect(textAt(workspaceId, '/Marketing/Projects/Spring launch/project.md')).toBe(
        `---\nname: Spring launch\nstatus: planned\nlead: user:${owner.userId}\ntarget_date: 2026-12-15\n---\n`,
      );
      expect(nodeAt(workspaceId, '/Marketing/Projects/Spring launch/project.md')!.versions[0]!.createdBy).toEqual({
        userId: owner.userId,
        name: 'Alex Morgan',
        agent: null,
        runId: null,
        device: null,
      });

      expect((await owner.agent.get(`/v1/workspaces/${workspaceId}/projects`).expect(200)).body).toEqual([res.body]);
      expect((await owner.agent.get(`/v1/workspaces/${workspaceId}/projects?teamId=${general.id}`).expect(200)).body).toEqual([]);
      expect((await owner.agent.get(`/v1/projects/${project.id}`).expect(200)).body).toEqual(res.body);

      const again = await owner.agent.post(`/v1/workspaces/${workspaceId}/projects`).send({ teamId: marketing.id, name: 'spring launch' }).expect(409);
      expect(again.body.error.message).toMatch(/already a project/);
      await owner.agent.post(`/v1/workspaces/${workspaceId}/projects`).send({ teamId: marketing.id, name: 'a/b' }).expect(400);
      await owner.agent.get('/v1/projects/00000000-0000-4000-8000-000000000000').expect(404);
    });

    it('creates tasks with the next ID, as files in tasks/', async () => {
      const first = await owner.agent
        .post(`/v1/workspaces/${workspaceId}/tasks`)
        .send({ teamId: marketing.id, projectId: project.id, title: 'Draft launch emails', description: 'Three emails.', priority: 'high', labels: ['email', 'launch'], due: '2026-12-04' })
        .expect(201);
      expect(first.body).toEqual({
        id: 'MKT-1',
        title: 'Draft launch emails',
        status: 'todo',
        priority: 'high',
        assignee: null,
        reviewer: null,
        labels: ['email', 'launch'],
        due: '2026-12-04',
        design: null,
        icon: null,
        rank: 'a0',
        teamId: marketing.id,
        projectId: project.id,
        path: '/Marketing/Projects/Spring launch/Tasks/MKT-1 Draft launch emails.md',
        nodeId: expect.any(String),
        updatedAt: expect.any(String),
        error: null,
        recovered: false,
        lastGoodVersion: 1,
        unreadFields: [],
        running: null,
        lastRun: null,
        // Agents a run starts (contracts/agent-swarms.md): this task has no lead.
        parent: null,
        helperOf: null,
        description: 'Three emails.',
        version: 1,
        startedBy: null,
        createdAt: expect.any(String),
        createdBy: { userId: owner.userId, name: 'Alex Morgan', agent: null },
        updatedBy: { userId: owner.userId, name: 'Alex Morgan', agent: null },
      });
      expect(textAt(workspaceId, first.body.path)).toBe(
        '---\nid: MKT-1\ntitle: Draft launch emails\nstatus: todo\npriority: high\nlabels: [email, launch]\ndue: 2026-12-04\nrank: a0\n---\n\nThree emails.\n',
      );

      // Without a project, the task goes in the team folder's tasks/ (made on first use).
      const second = await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'Plan the webinar' }).expect(201);
      expect(second.body).toMatchObject({ id: 'MKT-2', projectId: null, path: '/Marketing/Tasks/MKT-2 Plan the webinar.md', rank: 'a1' });
      const inGeneral = await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: general.id, title: 'Order team lunch' }).expect(201);
      expect(inGeneral.body).toMatchObject({ id: 'GEN-1', path: '/General/Tasks/GEN-1 Order team lunch.md' });

      // Readable IDs, in the person's only workspace or the one named.
      expect((await owner.agent.get('/v1/tasks/MKT-1').expect(200)).body).toEqual({ ...first.body, updatedAt: expect.any(String) });
      expect((await owner.agent.get(`/v1/tasks/mkt-2?workspaceId=${workspaceId}`).expect(200)).body.title).toBe('Plan the webinar');
      expect((await owner.agent.get('/v1/tasks/MKT-99').expect(404)).body.error.code).toBe('not_found');

      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: '' }).expect(400);
      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'x', due: '2026-02-30' }).expect(400);
      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'x', status: 'doing' }).expect(400);
      const stranger = await t.signUp('Jordan Bailey');
      await owner.agent
        .post(`/v1/workspaces/${workspaceId}/tasks`)
        .send({ teamId: marketing.id, title: 'x', assignee: `user:${stranger.userId}` })
        .expect(400);
      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: general.id, projectId: project.id, title: 'x' }).expect(400);
    });

    it('lists the board from the index, with filters', async () => {
      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'Write the press release', status: 'in_progress', assignee: 'me' }).expect(201);
      await owner.agent
        .post(`/v1/workspaces/${workspaceId}/tasks`)
        .send({ teamId: marketing.id, projectId: project.id, title: 'Design the banner', assignee: 'agent:claude-code', labels: ['design'] })
        .expect(201);

      const board = await tasksOf(`?teamId=${marketing.id}`);
      expect(board.map((task) => [task.id, task.status])).toEqual([
        ['MKT-1', 'todo'],
        ['MKT-2', 'todo'],
        ['MKT-4', 'todo'],
        ['MKT-3', 'in_progress'],
      ]);
      expect(board[2]).toMatchObject({ assignee: { type: 'agent', id: 'claude-code', name: 'Claude Code' }, labels: ['design'], projectId: project.id });
      expect(board[3]!.assignee).toEqual({ type: 'user', id: owner.userId, name: 'Alex Morgan' });
      expect(Object.keys(board[0]!).sort()).toEqual(
        [
          'assignee', 'createdAt', 'createdBy', 'design', 'due', 'error', 'helperOf', 'icon', 'id', 'labels', 'lastGoodVersion', 'lastRun', 'nodeId', 'parent', 'path', 'priority',
          'projectId', 'rank', 'recovered', 'reviewer', 'running', 'startedBy', 'status', 'teamId', 'title', 'unreadFields', 'updatedAt',
        ].sort(),
      );
      // Who made each task, from its file's first version (lists show it, as the task does).
      expect(board[0]!.createdBy).toEqual({ userId: owner.userId, name: 'Alex Morgan', agent: null });
      expect(board[0]!.createdAt).toEqual(expect.any(String));

      // Every team ranks its own columns; across teams, equal ranks fall back to the path.
      expect(await idsOf()).toEqual(['GEN-1', 'MKT-1', 'MKT-2', 'MKT-4', 'MKT-3']);
      expect(await idsOf(`?projectId=${project.id}`)).toEqual(['MKT-1', 'MKT-4']);
      expect(await idsOf('?status=in_progress')).toEqual(['MKT-3']);
      expect(await idsOf('?status=todo,in_progress&teamId=' + general.id)).toEqual(['GEN-1']);
      expect(await idsOf('?assignee=me')).toEqual(['MKT-3']);
      expect(await idsOf('?assignee=agent:claude-code')).toEqual(['MKT-4']);
      expect(await idsOf('?assignee=none&teamId=' + marketing.id)).toEqual(['MKT-1', 'MKT-2']);
      expect(await idsOf('?q=WEBINAR')).toEqual(['MKT-2']);
      expect(await idsOf('?q=three emails')).toEqual(['MKT-1']);
      await owner.agent.get(`/v1/workspaces/${workspaceId}/tasks?status=doing`).expect(400);
      await owner.agent.get(`/v1/workspaces/${workspaceId}/tasks?nope=1`).expect(400);

      expect((await owner.agent.get(`/v1/projects/${project.id}`).expect(200)).body.progress).toEqual({ done: 0, total: 2 });
    });

    it('changes a task by rewriting its file; a stale baseVersion gets 409 with the current task', async () => {
      const path = '/Marketing/Projects/Spring launch/Tasks/MKT-1 Draft launch emails.md';
      const before = textAt(workspaceId, path)!;

      const moved = await owner.agent.patch('/v1/tasks/MKT-1').send({ status: 'in_progress', baseVersion: 1 }).expect(200);
      // Without a rank, it goes to the end of its new column (after MKT-3).
      expect(moved.body).toMatchObject({ id: 'MKT-1', status: 'in_progress', version: 2, rank: 'a1' });
      expect(textAt(workspaceId, path)).toBe(before.replace('status: todo', 'status: in_progress').replace('rank: a0', 'rank: a1'));

      const stale = await owner.agent.patch('/v1/tasks/MKT-1').send({ title: 'Draft the launch emails', baseVersion: 1 }).expect(409);
      expect(stale.body.error).toMatchObject({
        code: 'conflict',
        message: expect.stringMatching(/changed after version 1: it is now at version 2/),
        current: { id: 'MKT-1', status: 'in_progress', version: 2, path },
      });
      expect(textAt(workspaceId, path)).not.toContain('Draft the launch emails');

      // A new title renames the file too.
      const retitled = await owner.agent.patch('/v1/tasks/MKT-1').send({ title: 'Draft the launch emails', baseVersion: 2 }).expect(200);
      expect(retitled.body).toMatchObject({ version: 3, path: '/Marketing/Projects/Spring launch/Tasks/MKT-1 Draft the launch emails.md' });
      expect(nodeAt(workspaceId, path)).toBeUndefined();

      // Ranks order a column: put MKT-1 before MKT-3.
      await owner.agent.patch('/v1/tasks/MKT-1').send({ rank: 'Zz' }).expect(200);
      expect(await idsOf('?status=in_progress')).toEqual(['MKT-1', 'MKT-3']);
      await owner.agent.patch('/v1/tasks/MKT-1').send({ rank: 'a0!' }).expect(400);

      // Without baseVersion, a change applies to the latest version; clearing works with null.
      const cleared = await owner.agent.patch('/v1/tasks/MKT-1').send({ due: null, labels: [], assignee: 'me', priority: 'urgent' }).expect(200);
      expect(cleared.body).toMatchObject({ due: null, labels: [], priority: 'urgent', assignee: { type: 'user', id: owner.userId } });
      expect(textAt(workspaceId, retitled.body.path)).not.toMatch(/due:|labels:/);
      // Nothing to change: no new version.
      expect((await owner.agent.patch('/v1/tasks/MKT-1').send({ priority: 'urgent' }).expect(200)).body.version).toBe(cleared.body.version);

      await owner.agent.patch('/v1/tasks/MKT-1').send({ status: 'doing' }).expect(400);
      await owner.agent.patch('/v1/tasks/MKT-1').send({ assignee: 'alex' }).expect(400);
      await owner.agent.patch('/v1/tasks/MKT-404').send({ status: 'done' }).expect(404);

      // Every version is the person's.
      const versions = nodeAt(workspaceId, retitled.body.path)!.versions;
      expect(new Set(versions.map((v) => v.createdBy.name))).toEqual(new Set(['Alex Morgan']));
    });

    it('keeps comments in the database and merges them with file versions in the activity', async () => {
      const comment = await owner.agent.post('/v1/tasks/MKT-2/comments').send({ content: 'Thursday works best.' }).expect(201);
      expect(comment.body).toEqual({
        id: expect.any(String),
        taskId: 'MKT-2',
        content: 'Thursday works best.',
        author: { userId: owner.userId, name: 'Alex Morgan', agent: null, runId: null, lead: null },
        createdAt: expect.any(String),
      });
      await owner.agent.patch('/v1/tasks/MKT-2').send({ status: 'done' }).expect(200);
      await owner.agent.post('/v1/tasks/MKT-2/comments').send({ content: '   ' }).expect(400);

      const activity = (await owner.agent.get('/v1/tasks/MKT-2/activity').expect(200)).body as Array<Record<string, unknown>>;
      expect(activity.map((item) => item.type)).toEqual(['version', 'comment', 'version']);
      expect(activity[0]).toMatchObject({ version: 1, changes: [], by: { name: 'Alex Morgan' } });
      expect(activity[1]).toMatchObject({ comment: { content: 'Thursday works best.' } });
      expect(activity[2]).toMatchObject({
        version: 2,
        restoredFrom: null,
        changes: [
          { field: 'status', from: 'todo', to: 'done' },
          { field: 'rank', from: 'a1', to: expect.any(String) },
        ],
      });
      expect(textAt(workspaceId, '/Marketing/Tasks/MKT-2 Plan the webinar.md')).not.toContain('Thursday');
    });

    it('indexes task files that anyone writes, and lists files it cannot read with an error', async () => {
      const token = await storageToken(owner.agent, workspaceId);
      const tasksFolder = nodeAt(workspaceId, '/Marketing/Projects/Spring launch/Tasks')!;
      const written = await writeFile(
        token,
        tasksFolder.id,
        'MKT-50 Written by hand.md',
        '---\nid: MKT-50\ntitle: Written by hand\nstatus: backlog\nowner_notes: keep\n---\n\nFrom the desktop app.\n',
      );
      const listed = await eventually(async () => (await tasksOf()).find((task) => task.id === 'MKT-50'));
      expect(listed).toMatchObject({ title: 'Written by hand', status: 'backlog', projectId: project.id, error: null });
      // The counter moved past the number the file uses.
      expect((await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'After the gap' }).expect(201)).body.id).toBe('MKT-51');

      // A file that isn't a valid task stays listed, with an error (its title reads, line by line).
      const teamTasks = nodeAt(workspaceId, '/Marketing/Tasks')!;
      await writeFile(token, teamTasks.id, 'Notes.md', '---\ntitle: [unclosed\n---\nIdeas');
      const broken = await eventually(async () => (await tasksOf()).find((task) => String(task.path).endsWith('/Notes.md')));
      expect(broken).toMatchObject({ id: null, title: '[unclosed', status: 'todo', recovered: true, error: expect.stringMatching(/This task has no id/) });
      // A copy that claims an ID another file has is flagged.
      await writeFile(token, teamTasks.id, 'MKT-2 copy.md', '---\nid: MKT-2\ntitle: A copy\n---\n');
      const copy = await eventually(async () => (await tasksOf()).find((task) => String(task.path).endsWith('/MKT-2 copy.md')));
      expect(copy!.error).toMatch(/MKT-2 is also the ID of \/Marketing\/Tasks\/MKT-2 Plan the webinar\.md/);
      expect((await owner.agent.get('/v1/tasks/MKT-2').expect(200)).body.title).toBe('Plan the webinar');

      // Deleting a file takes it off the board.
      await storageCall(token, 'DELETE', `/v1/nodes/${written.node.id}`);
      await eventually(async () => ((await idsOf()).includes('MKT-50') ? undefined : true));
    });

    it('follows renamed folders: a project rename renames its folder and keeps its tasks', async () => {
      const mark = t.storage.treeQueries.length;
      const renamed = await owner.agent.patch(`/v1/projects/${project.id}`).send({ name: 'Summer launch', status: 'in_progress' }).expect(200);
      expect(renamed.body).toMatchObject({ id: project.id, name: 'Summer launch', status: 'in_progress', path: '/Marketing/Projects/Summer launch' });
      expect(textAt(workspaceId, '/Marketing/Projects/Summer launch/project.md')).toContain('name: Summer launch\nstatus: in_progress\n');
      expect(nodeAt(workspaceId, '/Marketing/Projects/Spring launch')).toBeUndefined();
      expect(await idsOf(`?projectId=${project.id}`)).toEqual(['MKT-4', 'MKT-1']);
      expect((await owner.agent.get('/v1/tasks/MKT-4').expect(200)).body.path).toBe('/Marketing/Projects/Summer launch/Tasks/MKT-4 Design the banner.md');
      expect(renamed.body.progress).toEqual({ done: 0, total: 2 });

      // Renaming the team folder moves every path in it (from the folder's change event).
      await owner.agent.patch(`/v1/workspaces/${workspaceId}/teams/${marketing.id}`).send({ name: 'Growth' }).expect(200);
      await eventually(async () => {
        const paths = (await tasksOf(`?teamId=${marketing.id}`)).map((task) => String(task.path));
        return paths.length && paths.every((path) => path.startsWith('/Growth/')) ? true : undefined;
      });
      expect((await owner.agent.get(`/v1/projects/${project.id}`).expect(200)).body.path).toBe('/Growth/Projects/Summer launch');
      // Each folder event read only that folder's subtree, never the whole tree.
      await eventually(async () => (t.storage.treeQueries.slice(mark).includes(`under=${project.nodeId}`) ? true : undefined));
      expect(t.storage.treeQueries.slice(mark)).toEqual(expect.arrayContaining([`under=${project.nodeId}`, `under=${marketing.rootId}`]));
      expect(t.storage.treeQueries.slice(mark)).not.toContain('');
    });

    it('rebuilds the index from the files on reindex (owners and admins)', async () => {
      const before = await tasksOf();
      await t.db.query(`DELETE FROM task_index WHERE workspace_id = $1`, [workspaceId]);
      expect(await tasksOf()).toEqual([]);

      await owner.agent.post(`/v1/workspaces/${workspaceId}/tasks/reindex`).expect(202, { status: 'started' });
      const after = await eventually(async () => {
        const rows = await tasksOf();
        return rows.length === before.length ? rows : undefined;
      });
      expect(after.map((task) => [task.id, task.path, task.projectId])).toEqual(before.map((task) => [task.id, task.path, task.projectId]));

      const member = await t.signUp('Sam Taylor');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
      await member.agent.post(`/v1/workspaces/${workspaceId}/tasks/reindex`).expect(403);
    });

    it("shows people only the tasks of their teams", async () => {
      const member = await t.signUp('Casey Carter');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
      const list = (await member.agent.get(`/v1/workspaces/${workspaceId}/tasks`).expect(200)).body as Array<{ id: string }>;
      expect(list.map((task) => task.id)).toEqual(['GEN-1']);
      await member.agent.get(`/v1/tasks/MKT-1?workspaceId=${workspaceId}`).expect(404);
      await member.agent.get(`/v1/workspaces/${workspaceId}/tasks?teamId=${marketing.id}`).expect(403);
      await member.agent.post(`/v1/workspaces/${workspaceId}/tasks`).send({ teamId: marketing.id, title: 'Sneaky' }).expect(403);
      await member.agent.get(`/v1/projects/${project.id}`).expect(404);
      expect((await member.agent.get(`/v1/workspaces/${workspaceId}/projects`).expect(200)).body).toEqual([]);

      await owner.agent.post(`/v1/workspaces/${workspaceId}/teams/${marketing.id}/members`).send({ userId: member.userId }).expect(204);
      expect((await member.agent.get(`/v1/tasks/MKT-1?workspaceId=${workspaceId}`).expect(200)).body.id).toBe('MKT-1');
    });

    it('records changes made with an API key as "<key name> for <person>"', async () => {
      const key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Nightly script' }).expect(201)).body.key;
      const bearer = { Authorization: `Bearer ${key}` };
      const updated = await t.browser().patch('/v1/tasks/MKT-51').set(bearer).send({ priority: 'low' }).expect(200);
      expect(updated.body.updatedBy).toEqual({ userId: owner.userId, name: 'Alex Morgan', agent: { id: 'api-key', name: 'Nightly script' } });
      const comment = await t.browser().post('/v1/tasks/MKT-51/comments').set(bearer).send({ content: 'Done overnight.' }).expect(201);
      expect(comment.body.author.agent).toEqual({ id: 'api-key', name: 'Nightly script' });
    });

    it('gives agent runs a status change as a person, and their Inbox', async () => {
      const { TasksService } = await import('../src/tasks/services/tasks.service.js');
      const tasks = t.app.get(TasksService);
      const claude = { id: 'claude-code', name: 'Claude Code' };

      const started = await tasks.setStatusAs({ workspaceId, taskId: 'MKT-51', userId: owner.userId, status: 'in_progress', agent: claude, startedBy: owner.userId });
      expect(started).toMatchObject({ status: 'in_progress', startedBy: { type: 'user', id: owner.userId, name: 'Alex Morgan' } });
      expect(started.updatedBy).toEqual({ userId: owner.userId, name: 'Alex Morgan', agent: claude });
      expect(textAt(workspaceId, started.path)).toContain(`started_by: user:${owner.userId}\n`);

      const review = await tasks.setStatusAs({ workspaceId, taskId: 'MKT-51', userId: owner.userId, status: 'in_review', agent: claude });
      expect(review).toMatchObject({ status: 'in_review', startedBy: { id: owner.userId } });
      expect((await tasks.listInReviewStartedBy(workspaceId, owner.userId)).map((task) => task.id)).toEqual(['MKT-51']);
      expect(await idsOf('?startedBy=me&status=in_review')).toEqual(['MKT-51']);
    });

    // --- review fixes: the index -------------------------------------------------------------------

    const generalTasks = () => nodeAt(workspaceId, '/General/Tasks')!;
    const indexService = async () => {
      const { TaskIndexService } = await import('../src/tasks/services/task-index.service.js');
      return t.app.get(TaskIndexService);
    };

    it('lists task files and project.md files over 512 KB with an error, without reading them', async () => {
      const token = await storageToken(owner.agent, workspaceId);
      const big = 'x'.repeat(600 * 1024);
      await writeFile(token, generalTasks().id, 'GEN-90 Huge.md', `---\nid: GEN-90\ntitle: Huge\nstatus: todo\n---\n\n${big}\n`);
      const tooLarge = "This task file is larger than 512 KB, so Otterflo doesn't read it. Make it smaller.";
      const listed = await eventually(async () => (await tasksOf()).find((task) => task.id === 'GEN-90'));
      expect(listed).toMatchObject({ title: 'Huge', status: null, error: tooLarge });
      expect((await owner.agent.get('/v1/tasks/GEN-90').expect(200)).body).toMatchObject({ id: 'GEN-90', error: tooLarge, description: '' });
      const refused = await owner.agent.patch('/v1/tasks/GEN-90').send({ status: 'done' }).expect(400);
      expect(refused.body.error.message).toBe("/General/Tasks/GEN-90 Huge.md is larger than 512 KB, so Otterflo doesn't read it. Make it smaller.");

      const folder = await storageCallJson(token, 'POST', '/v1/nodes', { parentId: general.rootId, name: 'Big plans', kind: 'folder' });
      await writeFile(token, folder.id, 'project.md', `---\nname: Big plans\n---\n${big}`);
      const bigProject = await eventually(async () =>
        ((await owner.agent.get(`/v1/workspaces/${workspaceId}/projects`).expect(200)).body as Array<Record<string, unknown>>).find((p) => p.name === 'Big plans'),
      );
      expect(bigProject.error).toBe("project.md is larger than 512 KB, so Otterflo doesn't read it. Make it smaller.");
    });

    it('keeps NUL in a task file out of the index, and indexes the file', async () => {
      const token = await storageToken(owner.agent, workspaceId);
      // Past the first 8 KB, so the file still reads as text.
      await writeFile(token, generalTasks().id, 'GEN-91 Nul.md', `---\nid: GEN-91\ntitle: Has a NUL\n---\n\n${'a'.repeat(9000)}\u0000 needle-after-nul\n`);
      const found = await eventually(async () => (await tasksOf('?q=needle-after-nul')).find((task) => task.id === 'GEN-91'));
      expect(found).toMatchObject({ title: 'Has a NUL', error: null });
      // Postgres can't hold NUL: the row exists because it was left out.
      const { rows } = await t.db.query(`SELECT description LIKE '%a needle-after-nul' AS kept FROM task_index WHERE task_id = 'GEN-91'`);
      expect(rows[0]).toEqual({ kept: true });
    });

    it("keeps the team's own folders, tasks and projects, out of project names", async () => {
      const refused = await owner.agent.post(`/v1/workspaces/${workspaceId}/projects`).send({ teamId: general.id, name: 'Tasks' }).expect(400);
      expect(refused.body.error.message).toBe(`"Tasks" isn't a project name: Tasks and Projects are the team's own folders. Pick another name.`);
      const projects = await owner.agent.post(`/v1/workspaces/${workspaceId}/projects`).send({ teamId: general.id, name: 'PROJECTS' }).expect(400);
      expect(projects.body.error.message).toBe(`"PROJECTS" isn't a project name: Tasks and Projects are the team's own folders. Pick another name.`);
      await owner.agent.patch(`/v1/projects/${project.id}`).send({ name: 'tasks' }).expect(400);
      await owner.agent.patch(`/v1/projects/${project.id}`).send({ name: 'Projects' }).expect(400);
      expect((await owner.agent.get(`/v1/projects/${project.id}`).expect(200)).body.name).toBe('Summer launch');
      // Nothing was made for them.
      expect(nodeAt(workspaceId, '/General/Projects')).toBeUndefined();
    });

    it('ignores a change event older than the last one a row took', async () => {
      const row = (await t.db.query(`SELECT node_id, root_id, path, version, event_seq FROM task_index WHERE task_id = 'GEN-91'`)).rows[0];
      expect(Number(row.event_seq)).toBeGreaterThan(1);
      const index = await indexService();
      const stale = { seq: 1, workspaceId, nodeId: row.node_id, rootId: row.root_id, parentId: null, nodeKind: 'file' as const, version: row.version };
      await index.applyEvent({ ...stale, kind: 'delete', path: row.path });
      await index.applyEvent({ ...stale, kind: 'move', path: '/General/Old place/Tasks/GEN-91 Nul.md' });
      expect((await t.db.query(`SELECT path FROM task_index WHERE node_id = $1`, [row.node_id])).rows).toEqual([{ path: row.path }]);
    });

    it('goes on past a file it cannot index when it rebuilds the index', async () => {
      const index = await indexService();
      const indexFile = index.indexFile;
      index.indexFile = async (storage, file, options) => {
        if (file.path.endsWith('/GEN-91 Nul.md')) throw new Error('The storage service failed (500).');
        return indexFile.call(index, storage, file, options);
      };
      try {
        await t.db.query(`DELETE FROM task_index WHERE workspace_id = $1 AND task_id <> 'GEN-91'`, [workspaceId]);
        const result = await index.reindex(workspaceId);
        expect(result).toMatchObject({ failed: 1 });
      } finally {
        index.indexFile = indexFile;
      }
      // The others are back, and the file that failed keeps its row.
      expect(await idsOf()).toEqual(expect.arrayContaining(['GEN-1', 'GEN-90', 'GEN-91', 'MKT-51']));
    });

    it("forgets a deleted folder's tasks, reading nothing", async () => {
      const token = await storageToken(owner.agent, workspaceId);
      const folder = await storageCallJson(token, 'POST', '/v1/nodes', { parentId: general.rootId, name: 'Archive', kind: 'folder' });
      const tasks = await storageCallJson(token, 'POST', '/v1/nodes', { parentId: folder.id, name: 'tasks', kind: 'folder' });
      await writeFile(token, tasks.id, 'GEN-93 Archived.md', '---\nid: GEN-93\ntitle: Archived\n---\n');
      await eventually(async () => ((await idsOf()).includes('GEN-93') ? true : undefined));
      const mark = t.storage.treeQueries.length;
      await storageCall(token, 'DELETE', `/v1/nodes/${folder.id}`);
      await eventually(async () => ((await idsOf()).includes('GEN-93') ? undefined : true));
      expect(t.storage.treeQueries.slice(mark)).toEqual([]);
    });

    it("forgets the project and the tasks of a folder that goes into someone's Private, until it comes back", async () => {
      const token = await storageToken(owner.agent, workspaceId);
      const folder = await storageCallJson(token, 'POST', '/v1/nodes', { parentId: general.rootId, name: 'Raises', kind: 'folder' });
      await writeFile(token, folder.id, 'project.md', '---\nstatus: active\n---\n');
      const tasks = await storageCallJson(token, 'POST', '/v1/nodes', { parentId: folder.id, name: 'tasks', kind: 'folder' });
      await writeFile(token, tasks.id, 'GEN-94 Raise for Quinn.md', '---\nid: GEN-94\ntitle: Raise for Quinn\n---\n');
      // Everyone in the workspace opens General.
      const reader = await t.signUp('Drew Ellis');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, reader.userId]);
      const listed = async (what: 'tasks' | 'projects') => JSON.stringify((await reader.agent.get(`/v1/workspaces/${workspaceId}/${what}`).expect(200)).body);
      const listsIt = async () => [(await listed('tasks')).includes('Raise for Quinn'), (await listed('projects')).includes('Raises')];
      const lists = (there: boolean) => eventually(async () => ((await listsIt()).every((one) => one === there) ? true : undefined));
      await lists(true);
      const others = (await idsOf()).filter((id) => id !== 'GEN-94');

      const { myFilesRootId } = (await owner.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body as { myFilesRootId: string };
      const move = async (parentId: string) => {
        const { ticket } = (await owner.agent.post(`/v1/workspaces/${workspaceId}/move-tickets`).send({ nodeId: folder.id, parentId }).expect(201)).body as { ticket: string };
        await storageCall(token, 'PATCH', `/v1/nodes/${folder.id}`, { parentId, moveTicket: ticket });
      };
      await move(myFilesRootId);
      await lists(false);
      expect(await idsOf()).toEqual(others);
      await move(general.rootId);
      await lists(true);
    });

    it('makes its consumer groups again when Redis loses the change stream', async () => {
      await t.redis.del('otterflo:changes');
      const token = await storageToken(owner.agent, workspaceId);
      const written = await writeFile(token, generalTasks().id, 'GEN-92 After the loss.md', '---\nid: GEN-92\ntitle: After the loss\n---\n');
      await eventually(async () => ((await idsOf()).includes('GEN-92') ? true : undefined), 30_000);
      // The activity log reads the stream again too.
      await eventually(
        async () => ((await t.db.query(`SELECT 1 FROM activity WHERE workspace_id = $1 AND event->>'nodeId' = $2`, [workspaceId, written.node.id])).rowCount ? true : undefined),
        30_000,
      );
    }, 60_000);
  });
});
