// The projects folder (contracts/tasks-api.md, "The projects folder"): new projects go in the team's
// projects/ folder, and projects made before move there once per workspace.
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FolderCaseRenameService } from '../src/tasks/services/folder-case-rename.service.js';
import { ProjectsFolderMoveService } from '../src/tasks/services/projects-folder-move.service.js';
import { PROJECTS_MOVER } from '../src/tasks/services/task-storage.js';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

// Task runs are started here (and left queued): the runner's token, as the runs suites set it.
process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';
const ADMIN_EMAIL = serverAdminEmail();

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('the projects folder (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    // The fake cloud's connect service, for a workspace plugin account's folder entry.
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
  });
  afterAll(async () => {
    await t?.close();
  });
  afterEach(() => vi.restoreAllMocks());

  /** Whether a node is deleted, or inside a deleted folder. */
  const isGone = (node: { deleted: boolean; parentId: string | null }): boolean => {
    for (let n: typeof node | undefined = node; n; n = n.parentId ? t.storage.nodes.get(n.parentId) : undefined) if (n.deleted) return true;
    return false;
  };
  /** The live node at a path in the mock storage service. */
  const nodeAt = (ws: string, path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !isGone(n) && t.storage.pathOf(n) === path);
  /** A workspace's live nodes, as they are now. */
  const snapshot = (ws: string) =>
    JSON.stringify([...t.storage.nodes.values()].filter((n) => n.workspaceId === ws && !isGone(n)).map((n) => [n.id, n.parentId, n.name, n.updatedAt]));

  /** Straight to the storage service, as the person (the desktop app, or an agent, would). */
  async function storage(person: Person, ws: string, method: string, path: string, body?: { json?: unknown; text?: string }) {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body?.json ? { 'content-type': 'application/json' } : body?.text !== undefined ? { 'content-type': 'text/markdown' } : {}),
      },
      body: body?.json ? JSON.stringify(body.json) : body?.text,
    });
    expect(res.status).toBeLessThan(300);
    return res.status === 204 ? null : ((await res.json()) as Json);
  }
  const folder = async (person: Person, ws: string, parentId: string, name: string) =>
    (await storage(person, ws, 'POST', '/v1/nodes', { json: { parentId, name, kind: 'folder' } }))!.id as string;
  const writeFile = (person: Person, ws: string, parentId: string, name: string, text: string) =>
    storage(person, ws, 'POST', `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, { text });

  const team = async (person: Person, ws: string, name: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color: 'violet' }).expect(201)).body as { id: string; rootId: string; key: string };
  const createProject = async (person: Person, ws: string, teamId: string, name: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId, name }).expect(201)).body as { id: string; path: string; nodeId: string };
  const projectOf = async (person: Person, id: string) => (await person.agent.get(`/v1/projects/${id}`).expect(200)).body as Json;
  /** Moves a project's folder out of projects/ into the team folder itself, as projects were made before. */
  async function makeOld(person: Person, ws: string, project: { id: string; nodeId: string }, rootId: string, oldPath: string) {
    await storage(person, ws, 'PATCH', `/v1/nodes/${project.nodeId}`, { json: { parentId: rootId } });
    await eventually(async () => ((await projectOf(person, project.id)).path === oldPath ? true : undefined));
  }
  const textAt = (ws: string, path: string) => nodeAt(ws, path)?.versions.at(-1)?.content.toString('utf8');

  it("creates projects in the team's projects folder, reusing one of any case, and refuses while a file has its name", async () => {
    const alex = await t.signUp('Alex Morgan');
    const { id: ws } = await t.createWorkspace(alex.agent, 'Acme');
    const marketing = await team(alex, ws, 'Marketing');
    const sales = await team(alex, ws, 'Sales');

    // The team's projects folder is there already, named in capitals: it is reused, not made again.
    const projectsId = await folder(alex, ws, marketing.rootId, 'Projects');
    const spring = await createProject(alex, ws, marketing.id, 'Spring launch');
    expect(spring.path).toBe('/Marketing/Projects/Spring launch');
    expect([...t.storage.nodes.values()].filter((n) => n.workspaceId === ws && n.parentId === marketing.rootId).map((n) => n.name)).toEqual(['Projects']);
    expect(nodeAt(ws, '/Marketing/Projects')!.id).toBe(projectsId);

    // A folder in projects/ without a project.md becomes the project, with what it holds.
    const brief = await folder(alex, ws, projectsId, 'Brief');
    await writeFile(alex, ws, brief, 'notes.md', 'Ideas.\n');
    const made = await createProject(alex, ws, marketing.id, 'Brief');
    expect(made).toMatchObject({ path: '/Marketing/Projects/Brief', nodeId: brief });
    expect(nodeAt(ws, '/Marketing/Projects/Brief/notes.md')).toBeDefined();
    expect(nodeAt(ws, '/Marketing/Projects/Brief/Tasks')?.kind).toBe('folder');

    // A file named projects leaves no room for the folder.
    await writeFile(alex, ws, sales.rootId, 'projects', 'Not a folder.\n');
    const refused = await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: sales.id, name: 'Q3' }).expect(409);
    expect(refused.body.error.message).toBe('/Sales/projects is a file, so the team has no projects folder to hold its projects. Rename or move that file, then try again.');
    expect(nodeAt(ws, '/Sales/Q3')).toBeUndefined();
  });

  describe('the one-time move of projects made before', () => {
    let alex: Person;
    let ws: string;
    let marketing: { id: string; rootId: string; key: string };
    let general: { id: string; rootId: string };
    let sales: { id: string; rootId: string };
    let design: { id: string; rootId: string };
    let spring: { id: string; path: string; nodeId: string };
    let ops: { id: string; path: string; nodeId: string };
    let brief: { id: string; path: string; nodeId: string };
    let q3: { id: string; path: string; nodeId: string };
    let taskIds: string[];

    const old = (project: { id: string; nodeId: string }, rootId: string, oldPath: string) => makeOld(alex, ws, project, rootId, oldPath);
    const tasksOf = async (query = '') => (await alex.agent.get(`/v1/workspaces/${ws}/tasks${query}`).expect(200)).body as Json[];

    beforeAll(async () => {
      alex = await t.signUp('Alex Morgan');
      ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
      marketing = await team(alex, ws, 'Marketing');
      sales = await team(alex, ws, 'Sales');
      design = await team(alex, ws, 'Design');
      general = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body.find((each: Json) => each.name === 'General');

      // Marketing: Spring launch, with tasks and a comment, right in the team folder.
      spring = await createProject(alex, ws, marketing.id, 'Spring launch');
      taskIds = [];
      for (const title of ['Draft launch emails', 'Design the banner']) {
        taskIds.push((await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: spring.id, title }).expect(201)).body.id);
      }
      await alex.agent.post(`/v1/tasks/${taskIds[0]}/comments?workspaceId=${ws}`).send({ content: 'Thursday works best.' }).expect(201);
      await old(spring, marketing.rootId, '/Marketing/Spring launch');
      // Brief, whose name is taken in projects/ by a folder made since.
      brief = await createProject(alex, ws, marketing.id, 'Brief');
      await old(brief, marketing.rootId, '/Marketing/Brief');
      await folder(alex, ws, nodeAt(ws, '/Marketing/Projects')!.id, 'Brief');
      // A folder without a project.md is no project: it stays.
      await folder(alex, ws, marketing.rootId, 'notes');

      // General: Ops, and no projects folder yet.
      ops = await createProject(alex, ws, general.id, 'Ops');
      await old(ops, general.rootId, '/General/Ops');
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/General/Projects')!.id}`);

      // Sales: Q3, and a file where its projects folder would go.
      q3 = await createProject(alex, ws, sales.id, 'Q3');
      await old(q3, sales.rootId, '/Sales/Q3');
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/Sales/Projects')!.id}`);
      await writeFile(alex, ws, sales.rootId, 'projects', 'Not a folder.\n');

      // Design: a project named Projects from before (it is the projects folder now), and Logo.
      for (const name of ['Projects', 'Logo']) {
        await writeFile(alex, ws, await folder(alex, ws, design.rootId, name), 'project.md', `---\nname: ${name}\nstatus: planned\n---\n`);
      }
      await eventually(async () => ((await alex.agent.get(`/v1/workspaces/${ws}/projects?teamId=${design.id}`).expect(200)).body.length === 2 ? true : undefined));

      // This workspace was made before the release: it waits for the move.
      await t.db.query(`INSERT INTO project_folder_moves (workspace_id) VALUES ($1)`, [ws]);
    });

    it('moves each folder whole, as Otterflo, keeping project ids, task IDs, comments and links', async () => {
      const before = {
        spring: await projectOf(alex, spring.id),
        tasks: await tasksOf(`?projectId=${spring.id}`),
        file: nodeAt(ws, '/Marketing/Spring launch/project.md')!.id,
      };
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const mark = t.storage.seenAccess.length;

      const result = await t.app.get(ProjectsFolderMoveService).moveWorkspace(ws);

      expect(result).toMatchObject({ done: true, waiting: [] });
      expect(result!.moved.map(({ from, to }) => ({ from, to }))).toEqual([
        { from: '/General/Ops', to: '/General/Projects/Ops' },
        { from: '/Design/Logo', to: '/Design/Projects/Logo' },
        { from: '/Marketing/Spring launch', to: '/Marketing/Projects/Spring launch' },
      ]);
      expect(result!.kept).toEqual([
        { path: '/Design/Projects', reason: "it is the team's Projects folder itself" },
        { path: '/Marketing/Brief', reason: '/Marketing/Projects/Brief is taken' },
        {
          path: '/Sales/Q3',
          reason: '/Sales/projects is a file, so the team has no projects folder to hold its projects. Rename or move that file, then try again.',
        },
      ]);

      // The same folder and files, by id, in projects/ (made for General); moved as Otterflo.
      const moved = nodeAt(ws, '/Marketing/Projects/Spring launch')!;
      expect(moved.id).toBe(spring.nodeId);
      expect(nodeAt(ws, '/Marketing/Projects/Spring launch/project.md')!.id).toBe(before.file);
      expect(moved.updatedBy).toMatchObject({ userId: PROJECTS_MOVER.userId, name: 'Otterflo', agent: null });
      expect(nodeAt(ws, '/Marketing/Spring launch')).toBeUndefined();
      expect(nodeAt(ws, '/General/Projects')?.kind).toBe('folder');
      expect(nodeAt(ws, '/General/Projects/Ops')!.id).toBe(ops.nodeId);

      // The index followed at once: same project id, new path; same task IDs, new paths, same project.
      expect(await projectOf(alex, spring.id)).toEqual({ ...before.spring, path: '/Marketing/Projects/Spring launch' });
      expect((await projectOf(alex, ops.id)).path).toBe('/General/Projects/Ops');
      const after = await tasksOf(`?projectId=${spring.id}`);
      expect(after.map((task) => task.id)).toEqual(before.tasks.map((task) => task.id));
      for (const task of after) {
        expect(task.projectId).toBe(spring.id);
        expect(task.path).toMatch(/^\/Marketing\/Projects\/Spring launch\/Tasks\//);
      }
      const first = (await alex.agent.get(`/v1/tasks/${taskIds[0]}?workspaceId=${ws}`).expect(200)).body;
      expect(first).toMatchObject({ id: taskIds[0], projectId: spring.id, path: `/Marketing/Projects/Spring launch/Tasks/${taskIds[0]} Draft launch emails.md` });
      const activity = (await alex.agent.get(`/v1/tasks/${taskIds[0]}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
      expect(activity.some((item) => item.type === 'comment' && item.comment.content === 'Thursday works best.')).toBe(true);
      // A new task in the project goes to its new folder.
      const next = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: spring.id, title: 'Book the venue' }).expect(201)).body;
      expect(next.path).toBe(`/Marketing/Projects/Spring launch/Tasks/${next.id} Book the venue.md`);

      // What stayed, stayed, and still counts; the log says which, by workspace and path.
      expect((await projectOf(alex, brief.id)).path).toBe('/Marketing/Brief');
      expect((await projectOf(alex, q3.id)).path).toBe('/Sales/Q3');
      expect(nodeAt(ws, '/Marketing/notes')?.kind).toBe('folder');
      const logged = warn.mock.calls.map((call) => String(call[0]));
      for (const path of ['/Marketing/Brief', '/Sales/Q3', '/Design/Projects']) {
        expect(logged).toContainEqual(expect.stringContaining(`workspace ${ws}: ${path} stays where it is`));
      }

      // The mover reached one team folder per token, to list and write, never read and never "*".
      const mover = t.storage.seenAccess.slice(mark).filter((access) => access.author.userId === PROJECTS_MOVER.userId);
      const teamRoots = [general.rootId, marketing.rootId, sales.rootId, design.rootId];
      expect(mover.length).toBeGreaterThan(0);
      for (const access of mover) {
        expect(Object.keys(access.roots)).toHaveLength(1);
        expect(teamRoots).toContain(Object.keys(access.roots)[0]);
        expect(Object.values(access.roots)[0]).toEqual(['list', 'write']);
      }

      const row = (await t.db.query(`SELECT done_at, lease_until, moved, kept FROM project_folder_moves WHERE workspace_id = $1`, [ws])).rows[0];
      expect(row).toMatchObject({ done_at: expect.any(Date), lease_until: null, moved: 3, kept: 3 });
    });

    it('runs once: a second run, or a pass over every workspace, changes nothing', async () => {
      const service = t.app.get(ProjectsFolderMoveService);
      // Even with the folder that took Brief's name out of the way, Brief stays: the move ran.
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/Marketing/Projects/Brief')!.id}`);
      const nodes = snapshot(ws);
      const events = t.storage.workspaces.get(ws)!.seq;

      expect(await service.moveWorkspace(ws)).toBeNull();
      expect(await service.movePending()).toEqual({ done: 0, waiting: 0, failed: 0 });
      expect(snapshot(ws)).toBe(nodes);
      expect(t.storage.workspaces.get(ws)!.seq).toBe(events);
      expect(nodeAt(ws, '/Marketing/Brief/project.md')).toBeDefined();
    });

    it('never moves a workspace made after the release, nor one another instance holds', async () => {
      const service = t.app.get(ProjectsFolderMoveService);
      const later = (await t.createWorkspace(alex.agent, 'Later')).id;
      expect(await service.moveWorkspace(later)).toBeNull();

      const held = (await t.createWorkspace(alex.agent, 'Held')).id;
      await t.db.query(`INSERT INTO project_folder_moves (workspace_id, lease_until) VALUES ($1, now() + interval '5 minutes')`, [held]);
      expect(await service.moveWorkspace(held)).toBeNull();
      expect(await service.movePending()).toEqual({ done: 0, waiting: 0, failed: 0 });
      // Once the lease runs out, it is moved (it has nothing to move).
      await t.db.query(`UPDATE project_folder_moves SET lease_until = now() - interval '1 second' WHERE workspace_id = $1`, [held]);
      expect(await service.movePending()).toEqual({ done: 1, waiting: 0, failed: 0 });
      expect((await t.db.query(`SELECT done_at FROM project_folder_moves WHERE workspace_id = $1`, [held])).rows[0].done_at).toBeInstanceOf(Date);
    });
  });

  describe('what names a moved folder by its path, and runs working in a project', () => {
    let alex: Person;
    let ws: string;
    let marketing: { id: string; rootId: string };
    let sales: { id: string; rootId: string };
    let general: { id: string; rootId: string };
    let spring: { id: string; nodeId: string };
    let q4: { id: string; nodeId: string };
    let q4Task: string;
    let account: Json;
    let routine: Json;
    let designTask: Json;
    let otherTask: Json;
    let runId: string;

    const service = () => t.app.get(ProjectsFolderMoveService);
    const taskOf = async (id: string) => (await alex.agent.get(`/v1/tasks/${id}?workspaceId=${ws}`).expect(200)).body as Json;
    const secretPaths = async () =>
      Object.fromEntries(((await alex.agent.get(`/v1/workspaces/${ws}/secrets`).expect(200)).body as Json[]).map((secret) => [secret.name, secret.scope.path]));

    beforeAll(async () => {
      alex = await t.signUp('Alex Morgan');
      ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
      marketing = await team(alex, ws, 'Marketing');
      sales = await team(alex, ws, 'Sales');
      general = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body.find((each: Json) => each.name === 'General');

      // Projects from before: Spring launch in Marketing, Q4 in Sales with a task.
      spring = await createProject(alex, ws, marketing.id, 'Spring launch');
      await makeOld(alex, ws, spring, marketing.rootId, '/Marketing/Spring launch');
      q4 = await createProject(alex, ws, sales.id, 'Q4');
      q4Task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, projectId: q4.id, title: 'Plan the quarter' }).expect(201)).body.id;
      await makeOld(alex, ws, q4, sales.rootId, '/Sales/Q4');

      // Folder-scoped secrets: in Spring launch, below it (any case), next to it by a prefix, and the team folder.
      const secret = (name: string, path: string) =>
        alex.agent.post(`/v1/workspaces/${ws}/secrets`).send({ name, value: 'sample-value-0001', scope: { kind: 'folder', path }, uses: ['chats'] }).expect(201);
      await secret('LAUNCH_TOKEN', '/Marketing/Spring launch');
      await secret('ASSETS_TOKEN', '/marketing/spring launch/assets');
      await secret('SPRING_TOKEN', '/Marketing/Spring');
      await secret('TEAM_TOKEN', '/Marketing');

      // A workspace plugin account for Spring launch's folder and Sales whole.
      await resetCloud(t);
      await linkWithKey(await signUpWith(t, 'Morgan Reed', ADMIN_EMAIL), undefined, { models: false });
      account = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
          .send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: marketing.id, folder: '/Marketing/Spring launch' }, { teamId: sales.id }], apiKey: 'sample-key-acme-launch-0001' })
          .expect(201)
      ).body;

      // Tasks in General that track designs: one in Spring launch, one in a folder that only starts like it.
      const task = (title: string, design: string) =>
        alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title, design }).expect(201);
      designTask = (await task('Review the posts', '/Marketing/Spring launch/social-posts.design')).body;
      otherTask = (await task('Review the banner', '/Marketing/Spring/banner.design')).body;

      // A routine on the Marketing folder, one of whose triggers spells out a path into Spring launch.
      routine = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({
            name: 'Launch notes',
            folder: { teamId: marketing.id },
            instruction: 'Sum up the new launch notes.',
            triggers: [
              { kind: 'event', on: ['file.created'], path: 'spring launch/**/*.md' },
              { kind: 'event', on: ['file.created'], path: '**/*.csv' },
            ],
          })
          .expect(201)
      ).body;

      // An agent run on Q4's task, queued: it works in Q4's folder.
      runId = (await alex.agent.post(`/v1/tasks/${q4Task}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id;

      await t.db.query(`INSERT INTO project_folder_moves (workspace_id) VALUES ($1)`, [ws]);
    });
    afterAll(async () => {
      await t.db.query(`UPDATE routines SET state = 'paused' WHERE id = $1`, [routine.id]);
      await t.db.query(`UPDATE runs SET status = 'stopped' WHERE id = $1`, [runId]);
    });

    it('moves the team folders no run works in, and what names their projects by path follows', async () => {
      const designBefore = textAt(ws, designTask.path)!;
      const otherBefore = textAt(ws, otherTask.path);
      const mark = t.storage.seenAccess.length;

      const result = await service().moveWorkspace(ws);

      // Sales waits for the run on Q4's task; Marketing moved.
      expect(result).toMatchObject({ done: false, kept: [], waiting: [{ path: '/Sales', runs: [runId] }] });
      expect(result!.moved).toEqual([
        {
          from: '/Marketing/Spring launch',
          to: '/Marketing/Projects/Spring launch',
          followed: { secrets: 2, pluginAccess: 1, connectFlows: 0, routines: 1, taskFiles: 1, kept: [] },
        },
      ]);

      // Secrets in the folder and below it follow, in their own spelling below it; the others stay.
      expect(await secretPaths()).toEqual({
        LAUNCH_TOKEN: '/Marketing/Projects/Spring launch',
        ASSETS_TOKEN: '/Marketing/Projects/Spring launch/assets',
        SPRING_TOKEN: '/Marketing/Spring',
        TEAM_TOKEN: '/Marketing',
      });
      // The plugin account's folder entry follows.
      expect((await alex.agent.get(`/v1/plugins/accounts/${account.id}`).expect(200)).body.usedBy).toEqual([
        { teamId: marketing.id, name: 'Marketing', folder: '/Marketing/Projects/Spring launch' },
        { teamId: sales.id, name: 'Sales', folder: null },
      ]);
      // The routine's glob into Spring launch follows; the one that names no folder stays.
      expect((await alex.agent.get(`/v1/routines/${routine.id}`).expect(200)).body.triggers.map((trigger: Json) => trigger.path)).toEqual([
        'Projects/Spring launch/**/*.md',
        '**/*.csv',
      ]);

      // The task file's design line, and only it, changed: saved as Otterflo, and on the board at once.
      const design = '/Marketing/Projects/Spring launch/social-posts.design';
      expect(textAt(ws, designTask.path)).toBe(designBefore.replace('design: /Marketing/Spring launch/social-posts.design', `design: ${design}`));
      expect(nodeAt(ws, designTask.path)!.versions.at(-1)!.createdBy).toMatchObject({ userId: PROJECTS_MOVER.userId, name: 'Otterflo', agent: null });
      expect(await taskOf(designTask.id)).toMatchObject({ design, error: null });
      expect(textAt(ws, otherTask.path)).toBe(otherBefore);
      expect((await taskOf(otherTask.id)).design).toBe('/Marketing/Spring/banner.design');

      // Q4 stays until its run ends.
      expect((await projectOf(alex, q4.id)).path).toBe('/Sales/Q4');
      expect(nodeAt(ws, '/Sales/Projects/Q4')).toBeUndefined();
      const row = (await t.db.query(`SELECT done_at, lease_until, moved, following FROM project_folder_moves WHERE workspace_id = $1`, [ws])).rows[0];
      expect(row).toMatchObject({ done_at: null, lease_until: null, moved: 1, following: [] });

      // The mover read only to rewrite that task file: in its team folder, General, alone.
      const mover = t.storage.seenAccess.slice(mark).filter((access) => access.author.userId === PROJECTS_MOVER.userId);
      const reading = mover.filter((access) => Object.values(access.roots).some((actions) => actions.includes('read')));
      expect(reading.length).toBeGreaterThan(0);
      for (const access of reading) expect(access.roots).toEqual({ [general.rootId]: ['list', 'read', 'write'] });
      for (const access of mover.filter((each) => !reading.includes(each))) {
        expect(Object.values(access.roots)).toEqual([['list', 'write']]);
        expect([marketing.rootId, sales.rootId, general.rootId]).toContain(Object.keys(access.roots)[0]);
      }
    });

    it('moves a team folder on a later pass, once no run works in its projects', async () => {
      // Still running: it waits again.
      expect(await service().moveWorkspace(ws)).toMatchObject({ done: false, moved: [], waiting: [{ path: '/Sales', runs: [runId] }] });
      await t.db.query(`UPDATE runs SET status = 'stopped' WHERE id = $1`, [runId]);

      const result = await service().moveWorkspace(ws);
      expect(result).toMatchObject({ done: true, waiting: [], kept: [] });
      expect(result!.moved.map(({ from, to }) => ({ from, to }))).toEqual([{ from: '/Sales/Q4', to: '/Sales/Projects/Q4' }]);
      expect((await projectOf(alex, q4.id)).path).toBe('/Sales/Projects/Q4');
      expect(await taskOf(q4Task)).toMatchObject({ projectId: q4.id, path: expect.stringMatching(/^\/Sales\/Projects\/Q4\/Tasks\//) });
      // Marketing was moved already: nothing of it moved twice.
      expect((await projectOf(alex, spring.id)).path).toBe('/Marketing/Projects/Spring launch');
      const row = (await t.db.query(`SELECT done_at, moved FROM project_folder_moves WHERE workspace_id = $1`, [ws])).rows[0];
      expect(row).toMatchObject({ done_at: expect.any(Date), moved: 2 });
      expect(await service().moveWorkspace(ws)).toBeNull();
    });

    it('finishes a pass cut short: a move that was made follows, and one that never was is made again', async () => {
      const other = (await t.createWorkspace(alex.agent, 'Acme two')).id;
      const team2 = await team(alex, other, 'Marketing');
      // Summer moved into projects/ just before the API stopped: its secret still names where it was.
      const summer = await createProject(alex, other, team2.id, 'Summer');
      await alex.agent
        .post(`/v1/workspaces/${other}/secrets`)
        .send({ name: 'SUMMER_TOKEN', value: 'sample-value-0002', scope: { kind: 'folder', path: '/Marketing/Summer' }, uses: ['chats'] })
        .expect(201);
      // Winter's move was recorded, then the API stopped before it was made.
      const winter = await createProject(alex, other, team2.id, 'Winter');
      await makeOld(alex, other, winter, team2.rootId, '/Marketing/Winter');
      const following = [
        { nodeId: summer.nodeId, rootId: team2.rootId, from: '/Marketing/Summer', to: '/Marketing/Projects/Summer' },
        { nodeId: winter.nodeId, rootId: team2.rootId, from: '/Marketing/Winter', to: '/Marketing/Projects/Winter' },
      ];
      await t.db.query(`INSERT INTO project_folder_moves (workspace_id, following) VALUES ($1, $2::jsonb)`, [other, JSON.stringify(following)]);

      const result = await service().moveWorkspace(other);
      expect(result).toMatchObject({ done: true, kept: [], waiting: [] });
      expect(result!.moved.map(({ from, to, followed }) => ({ from, to, secrets: followed.secrets }))).toEqual([
        { from: '/Marketing/Summer', to: '/Marketing/Projects/Summer', secrets: 1 },
        { from: '/Marketing/Winter', to: '/Marketing/Projects/Winter', secrets: 0 },
      ]);
      const secrets = (await alex.agent.get(`/v1/workspaces/${other}/secrets`).expect(200)).body as Json[];
      expect(secrets.map((secret) => secret.scope.path)).toEqual(['/Marketing/Projects/Summer']);
      expect((await projectOf(alex, winter.id)).path).toBe('/Marketing/Projects/Winter');
      expect((await t.db.query(`SELECT following FROM project_folder_moves WHERE workspace_id = $1`, [other])).rows[0].following).toEqual([]);
    });
  });

  describe('the one-time rename of tasks and projects folders to Tasks and Projects', () => {
    const renamer = () => t.app.get(FolderCaseRenameService);

    it("capitalizes a team's folders and its projects' tasks folders once, after the projects' move, keeping ids, tasks and the index", async () => {
      const alex = await t.signUp('Alex Morgan');
      const ws = (await t.createWorkspace(alex.agent, 'Acme lower')).id;
      const marketing = await team(alex, ws, 'Marketing');
      const spring = await createProject(alex, ws, marketing.id, 'Spring launch');
      const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: spring.id, title: 'Draft launch emails' }).expect(201))
        .body.id as string;
      const own = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the quarter' }).expect(201)).body.id as string;
      // As folders were named before 2026-12-08.
      for (const [path, name] of [
        ['/Marketing/Projects/Spring launch/Tasks', 'tasks'],
        ['/Marketing/Projects', 'projects'],
        ['/Marketing/Tasks', 'tasks'],
      ] as const) {
        await storage(alex, ws, 'PATCH', `/v1/nodes/${nodeAt(ws, path)!.id}`, { json: { name } });
      }
      // A plain folder named tasks elsewhere is no team's nor project's: it keeps its name.
      const notes = await folder(alex, ws, marketing.rootId, 'Notes');
      const elsewhere = await folder(alex, ws, notes, 'tasks');
      const pathOfTask = async (id: string) => (await alex.agent.get(`/v1/tasks/${id}?workspaceId=${ws}`).expect(200)).body.path as string;
      await eventually(async () => ((await pathOfTask(taskId)).startsWith('/Marketing/projects/Spring launch/tasks/') ? true : undefined));

      // Waits while its projects' move hasn't run.
      await t.db.query(`INSERT INTO project_folder_moves (workspace_id) VALUES ($1)`, [ws]);
      await t.db.query(`INSERT INTO folder_case_renames (workspace_id) VALUES ($1)`, [ws]);
      expect(await renamer().renameWorkspace(ws)).toBeNull();
      await t.db.query(`UPDATE project_folder_moves SET done_at = now() WHERE workspace_id = $1`, [ws]);

      const result = await renamer().renameWorkspace(ws);
      expect(result).toMatchObject({ done: true, kept: [], waiting: [] });
      expect(result!.renamed.map((each) => each.to)).toEqual(['/Marketing/projects/Spring launch/Tasks', '/Marketing/Projects', '/Marketing/Tasks']);
      expect(nodeAt(ws, '/Marketing/Projects/Spring launch/Tasks')).toBeDefined();
      expect(nodeAt(ws, '/Marketing/Tasks')).toBeDefined();
      expect(nodeAt(ws, '/Marketing/Notes/tasks')!.id).toBe(elsewhere);
      // Every renamed by Otterflo, ids kept.
      expect(nodeAt(ws, '/Marketing/Projects')!.updatedBy).toMatchObject({ userId: PROJECTS_MOVER.userId });
      // The index has the new spelling, and both tasks are where they were.
      expect((await pathOfTask(taskId)).startsWith('/Marketing/Projects/Spring launch/Tasks/')).toBe(true);
      expect((await pathOfTask(own)).startsWith('/Marketing/Tasks/')).toBe(true);
      expect((await projectOf(alex, spring.id)).path).toBe('/Marketing/Projects/Spring launch');

      // Once: done, and a second run finds nothing to do.
      expect((await t.db.query(`SELECT done_at, renamed FROM folder_case_renames WHERE workspace_id = $1`, [ws])).rows[0]).toMatchObject({ renamed: 3 });
      expect(await renamer().renameWorkspace(ws)).toBeNull();
    });

    it('creates the folders capitalized in a new workspace, and never renames one made after the release', async () => {
      const alex = await t.signUp('Alex Morgan');
      const ws = (await t.createWorkspace(alex.agent, 'Acme new')).id;
      const marketing = await team(alex, ws, 'Marketing');
      const spring = await createProject(alex, ws, marketing.id, 'Spring launch');
      expect(spring.path).toBe('/Marketing/Projects/Spring launch');
      expect(nodeAt(ws, '/Marketing/Projects/Spring launch/Tasks')).toBeDefined();
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the quarter' }).expect(201);
      expect(nodeAt(ws, '/Marketing/Tasks')).toBeDefined();
      expect(await renamer().renameWorkspace(ws)).toBeNull();
    });
  });
});
