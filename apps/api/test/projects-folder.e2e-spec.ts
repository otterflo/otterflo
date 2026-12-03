// The projects folder (contracts/tasks-api.md, "The projects folder"): new projects go in the team's
// projects/ folder, and projects made before move there once per workspace.
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectsFolderMoveService } from '../src/tasks/services/projects-folder-move.service.js';
import { PROJECTS_MOVER } from '../src/tasks/services/task-storage.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('the projects folder (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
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
    expect(nodeAt(ws, '/Marketing/Projects/Brief/tasks')?.kind).toBe('folder');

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

    /** Moves a project's folder out of projects/ into the team folder itself, as projects were made before. */
    async function makeOld(project: { id: string; nodeId: string }, rootId: string, oldPath: string) {
      await storage(alex, ws, 'PATCH', `/v1/nodes/${project.nodeId}`, { json: { parentId: rootId } });
      await eventually(async () => ((await projectOf(alex, project.id)).path === oldPath ? true : undefined));
    }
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
      await makeOld(spring, marketing.rootId, '/Marketing/Spring launch');
      // Brief, whose name is taken in projects/ by a folder made since.
      brief = await createProject(alex, ws, marketing.id, 'Brief');
      await makeOld(brief, marketing.rootId, '/Marketing/Brief');
      await folder(alex, ws, nodeAt(ws, '/Marketing/projects')!.id, 'Brief');
      // A folder without a project.md is no project: it stays.
      await folder(alex, ws, marketing.rootId, 'notes');

      // General: Ops, and no projects folder yet.
      ops = await createProject(alex, ws, general.id, 'Ops');
      await makeOld(ops, general.rootId, '/General/Ops');
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/General/projects')!.id}`);

      // Sales: Q3, and a file where its projects folder would go.
      q3 = await createProject(alex, ws, sales.id, 'Q3');
      await makeOld(q3, sales.rootId, '/Sales/Q3');
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/Sales/projects')!.id}`);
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

      expect(result!.moved).toEqual([
        { from: '/General/Ops', to: '/General/projects/Ops' },
        { from: '/Design/Logo', to: '/Design/Projects/Logo' },
        { from: '/Marketing/Spring launch', to: '/Marketing/projects/Spring launch' },
      ]);
      expect(result!.kept).toEqual([
        { path: '/Design/Projects', reason: "it is the team's projects folder itself" },
        { path: '/Marketing/Brief', reason: '/Marketing/projects/Brief is taken' },
        {
          path: '/Sales/Q3',
          reason: '/Sales/projects is a file, so the team has no projects folder to hold its projects. Rename or move that file, then try again.',
        },
      ]);

      // The same folder and files, by id, in projects/ (made for General); moved as Otterflo.
      const moved = nodeAt(ws, '/Marketing/projects/Spring launch')!;
      expect(moved.id).toBe(spring.nodeId);
      expect(nodeAt(ws, '/Marketing/projects/Spring launch/project.md')!.id).toBe(before.file);
      expect(moved.updatedBy).toMatchObject({ userId: PROJECTS_MOVER.userId, name: 'Otterflo', agent: null });
      expect(nodeAt(ws, '/Marketing/Spring launch')).toBeUndefined();
      expect(nodeAt(ws, '/General/projects')?.kind).toBe('folder');
      expect(nodeAt(ws, '/General/projects/Ops')!.id).toBe(ops.nodeId);

      // The index followed at once: same project id, new path; same task IDs, new paths, same project.
      expect(await projectOf(alex, spring.id)).toEqual({ ...before.spring, path: '/Marketing/projects/Spring launch' });
      expect((await projectOf(alex, ops.id)).path).toBe('/General/projects/Ops');
      const after = await tasksOf(`?projectId=${spring.id}`);
      expect(after.map((task) => task.id)).toEqual(before.tasks.map((task) => task.id));
      for (const task of after) {
        expect(task.projectId).toBe(spring.id);
        expect(task.path).toMatch(/^\/Marketing\/projects\/Spring launch\/tasks\//);
      }
      const first = (await alex.agent.get(`/v1/tasks/${taskIds[0]}?workspaceId=${ws}`).expect(200)).body;
      expect(first).toMatchObject({ id: taskIds[0], projectId: spring.id, path: `/Marketing/projects/Spring launch/tasks/${taskIds[0]} Draft launch emails.md` });
      const activity = (await alex.agent.get(`/v1/tasks/${taskIds[0]}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
      expect(activity.some((item) => item.type === 'comment' && item.comment.content === 'Thursday works best.')).toBe(true);
      // A new task in the project goes to its new folder.
      const next = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: spring.id, title: 'Book the venue' }).expect(201)).body;
      expect(next.path).toBe(`/Marketing/projects/Spring launch/tasks/${next.id} Book the venue.md`);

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
      await storage(alex, ws, 'DELETE', `/v1/nodes/${nodeAt(ws, '/Marketing/projects/Brief')!.id}`);
      const nodes = snapshot(ws);
      const events = t.storage.workspaces.get(ws)!.seq;

      expect(await service.moveWorkspace(ws)).toBeNull();
      expect(await service.movePending()).toEqual({ done: 0, waiting: 0 });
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
      expect(await service.movePending()).toEqual({ done: 0, waiting: 0 });
      // Once the lease runs out, it is moved (it has nothing to move).
      await t.db.query(`UPDATE project_folder_moves SET lease_until = now() - interval '1 second' WHERE workspace_id = $1`, [held]);
      expect(await service.movePending()).toEqual({ done: 1, waiting: 0 });
      expect((await t.db.query(`SELECT done_at FROM project_folder_moves WHERE workspace_id = $1`, [held])).rows[0].done_at).toBeInstanceOf(Date);
    });
  });
});
