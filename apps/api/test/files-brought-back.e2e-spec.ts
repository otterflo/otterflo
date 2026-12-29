// Something deleted that someone brings back (contracts/change-events.md, "Restores"). Storage sends
// one `restore`, for the file or folder itself: a folder's files come back without events of their
// own. Everything that follows the events must find them again, as they were: tasks with their IDs,
// makers and dates, memory with who said it, skills turned off as they were, and search. What was
// deleted in the folder before stays gone, and nothing in it is new.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INDEX_DEBOUNCE_MS } from '../src/design/lib/design-index.js';
import { TaskChangeHooks } from '../src/tasks/services/task-change-hooks.js';
import { TaskIndexService } from '../src/tasks/services/task-index.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('files brought back (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: every team folder. Deletes and brings back what others made. */
  let alex: Person;
  /** In Studio: makes most of what is deleted. */
  let sam: Person;
  /** Not in Studio: never learns of any of it. */
  let dana: Person;
  let studio: Json;

  const call = async (person: Person, method: string, path: string, body?: string | Json): Promise<{ status: number; body: Json }> => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': typeof body === 'string' ? 'text/markdown' : 'application/json' }) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const write = async (person: Person, parentId: string, name: string, content: string) => {
    const made = await call(person, 'POST', `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, content);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.node as Json;
  };
  const remove = async (nodeId: string) => expect((await call(alex, 'DELETE', `/v1/nodes/${nodeId}`)).status).toBe(204);
  /** Alex brings back what someone else made: nothing of it may read as Alex's afterwards. */
  const bringBack = async (nodeId: string) => {
    const back = await call(alex, 'POST', `/v1/nodes/${nodeId}/undelete`);
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    return back.body;
  };

  const newProject = async (person: Person, name: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: studio.id, name }).expect(201)).body as Json;
  const newTask = async (person: Person, project: Json, title: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: studio.id, projectId: project.id, title }).expect(201)).body as Json;
  /** The tasks a person has in their list, by title. */
  const titles = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).map((task) => task.title as string).sort();
  const listed = (expected: string[]) =>
    eventually(async () => (JSON.stringify(await titles(sam)) === JSON.stringify([...expected].sort()) ? true : undefined));
  /** What the index holds about these tasks' files: who made and last changed each, and when. */
  const rowsOf = async (tasks: Json[]) =>
    (
      await t.db.query(
        `SELECT node_id, task_id, title, status, path, version, created_at, created_by, updated_at, updated_by FROM task_index WHERE node_id = ANY($1::uuid[]) ORDER BY task_id`,
        [tasks.map((task) => task.nodeId)],
      )
    ).rows as Json[];

  /** As when the routine ran. An open window lists a change once, so it would hide that one is heard again. */
  const closeWindow = (routine: Json) => t.db.query(`DELETE FROM routine_pending WHERE routine_id = $1`, [routine.id]);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    studio = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Studio', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${studio.id}/members`).send({ userId: sam.userId }).expect(204);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('a folder: its tasks are the ones they were, under a new name when its own is taken, and one deleted before stays gone', async () => {
    const launch = await newProject(sam, 'Launch');
    const tasks = [await newTask(sam, launch, 'Write the email'), await newTask(alex, launch, 'Book the room')];
    const dropped = await newTask(sam, launch, 'Order the cake');
    await remove(dropped.nodeId);
    await listed(['Write the email', 'Book the room']);
    const before = await rowsOf(tasks);
    expect(before.map((row) => row.created_by.name)).toEqual(['Sam Taylor', 'Alex Morgan']);

    await remove(launch.nodeId);
    await listed([]);
    expect(await bringBack(launch.nodeId)).toMatchObject({ id: launch.nodeId, kind: 'folder', name: 'Launch', version: null });
    await listed(['Write the email', 'Book the room']);
    expect(await rowsOf(tasks)).toEqual(before);
    expect(await titles(dana)).toEqual([]);

    // Deleted again, and someone makes a project of that name before it comes back.
    await remove(launch.nodeId);
    await listed([]);
    const second = await newProject(sam, 'Launch');
    await newTask(sam, second, 'Start over');
    const back = await bringBack(launch.nodeId);
    expect(back.name).toBe('Launch 2');
    await listed(['Write the email', 'Book the room', 'Start over']);
    expect(await rowsOf(tasks)).toEqual(before.map((row) => ({ ...row, path: row.path.replace('/Launch/', '/Launch 2/') })));
    const projects = (await sam.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[];
    expect(projects.map((project) => project.path).sort()).toEqual([second.path, back.path]);
  });

  it('a single task file: the same', async () => {
    const plans = await newProject(sam, 'Plans');
    const task = await newTask(sam, plans, 'Draw the map');
    const [before] = await rowsOf([task]);
    await remove(task.nodeId);
    await eventually(async () => ((await rowsOf([task])).length ? undefined : true));
    expect(await bringBack(task.nodeId)).toMatchObject({ id: task.nodeId, version: before!.version, updatedBy: { name: 'Sam Taylor' } });
    expect(await eventually(async () => (await rowsOf([task]))[0])).toEqual(before);
  });

  it('memory: a folder\'s facts are there again, still by the person who wrote them', async () => {
    const trail = await newProject(sam, 'Trail');
    await write(sam, trail.nodeId, 'MEMORY.md', '- Launch day is December 15, 2026. <!-- id=m_7k2x9d4t1b since=2026-11-02 kind=date -->\n- Paid social pushes Trail.\n');
    const facts = async (person: Person) => {
      const parts = (await person.agent.get(`/v1/workspaces/${ws}/memory`).expect(200)).body.parts as Json[];
      return parts.filter((part) => part.scope === 'project').flatMap((part) => part.facts as Json[]);
    };
    const facing = (fact: Json) => ({ id: fact.id, text: fact.text, since: fact.since, addedBy: fact.addedBy, confirmedBy: fact.confirmedBy });
    const before = (await eventually(async () => ((await facts(sam)).length === 2 ? await facts(sam) : undefined))).map(facing);
    expect(before.map((fact) => fact.addedBy.name)).toEqual(['Sam Taylor', 'Sam Taylor']);

    await remove(trail.nodeId);
    await eventually(async () => ((await facts(sam)).length ? undefined : true));
    await bringBack(trail.nodeId);
    const after = await eventually(async () => ((await facts(sam)).length === 2 ? await facts(sam) : undefined));
    expect(after.map(facing)).toEqual(before);
    expect(await facts(dana)).toEqual([]);
  });

  it('skills: a folder\'s skill comes back as it was, turned off by the person who did', async () => {
    const made = (
      await sam.agent
        .post(`/v1/workspaces/${ws}/skills`)
        .send({ scope: 'team', teamId: studio.id, title: 'Launch email', description: 'Use this when writing a launch email.', instructions: '1. Start from template.md.', files: [{ path: 'template.md', content: 'Subject: {{news}}\n' }] })
        .expect(201)
    ).body as Json;
    await sam.agent.post(`/v1/workspaces/${ws}/skills/${made.id}/turn-off`).send({ reason: 'Rewriting it' }).expect(200);
    const skill = (person: Person) => person.agent.get(`/v1/workspaces/${ws}/skills/${made.id}`);
    const before = (await skill(sam).expect(200)).body as Json;
    expect(before).toMatchObject({ state: 'off', source: { kind: 'person', by: { name: 'Sam Taylor' } } });

    // The folder that holds the skill's folder: the skill comes back without an event of its own.
    const skills = t.storage.nodes.get(t.storage.nodes.get(made.id)!.parentId!)!;
    await remove(skills.id);
    await eventually(async () => ((await skill(sam)).status === 404 ? true : undefined));
    await bringBack(skills.id);
    await eventually(async () => ((await skill(sam)).status === 200 ? true : undefined));
    // Its scan holds, dated again when the index wrote it.
    expect((await skill(sam).expect(200)).body).toEqual({ ...before, scan: { ...before.scan, at: expect.any(String) } });
    await skill(dana).expect(404);
  });

  it('a design, alone or with a folder it is in: its icon is in lists again, and its index.html has the name it came back under', async () => {
    const hero = (await sam.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Studio', name: 'Hero' }).expect(201)).body as Json;
    await sam.agent.put(`/v1/workspaces/${ws}/icons/${hero.nodeId}`).send({ icon: '🎄' }).expect(200);
    const icon = async () => ((await sam.agent.get(`/v1/workspaces/${ws}/icons`).expect(200)).body.icons as Json[]).find((row) => row.nodeId === hero.nodeId)?.icon as string | undefined;
    const title = () => {
      const index = [...t.storage.nodes.values()].find((node) => node.parentId === hero.nodeId && node.name === 'index.html');
      return /<title>(.*)<\/title>/.exec(index?.versions.at(-1)?.content.toString('utf8') ?? '')?.[1];
    };
    await eventually(async () => (title() === 'Hero' && (await icon()) === '🎄' ? true : undefined));

    await remove(hero.nodeId);
    await eventually(async () => ((await icon()) ? undefined : true));
    await call(sam, 'POST', '/v1/nodes', { parentId: studio.rootId, name: 'Hero', kind: 'folder' });
    expect(await bringBack(hero.nodeId)).toMatchObject({ name: 'Hero 2' });
    await eventually(async () => (title() === 'Hero 2' && (await icon()) === '🎄' ? true : undefined));

    // With a folder it was in, the only one the log has a line for. A refresh from before finds
    // nothing while that is deleted.
    const season = (await call(sam, 'POST', '/v1/nodes', { parentId: studio.rootId, name: 'Season', kind: 'folder' })).body;
    const cards = (await call(sam, 'POST', '/v1/nodes', { parentId: season.id, name: 'Cards', kind: 'folder' })).body;
    expect((await call(sam, 'PATCH', `/v1/nodes/${hero.nodeId}`, { parentId: cards.id })).status).toBe(200);
    await remove(season.id);
    await eventually(async () => ((await icon()) ? undefined : true));
    await new Promise((resolve) => setTimeout(resolve, INDEX_DEBOUNCE_MS + 500));
    expect(await icon()).toBeUndefined();
    await bringBack(season.id);
    await eventually(async () => ((await icon()) === '🎄' ? true : undefined));
  });

  it('search finds a folder\'s files again, for those who may open them', async () => {
    const notes = (await call(sam, 'POST', '/v1/nodes', { parentId: studio.rootId, name: 'Notes', kind: 'folder' })).body;
    const inner = (await call(sam, 'POST', '/v1/nodes', { parentId: notes.id, name: '2026', kind: 'folder' })).body;
    await write(sam, inner.id, 'colors.md', '# Colors\n\nThe boat is periwinkle.\n');
    const found = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search?q=periwinkle`).expect(200)).body.results as Json[]).map((result) => result.path as string);
    await eventually(async () => ((await found(sam)).length ? true : undefined));
    await remove(notes.id);
    await eventually(async () => ((await found(sam)).length ? undefined : true));
    await bringBack(notes.id);
    expect(await eventually(async () => ((await found(sam)).length ? await found(sam) : undefined))).toEqual(['/Studio/Notes/2026/colors.md']);
    expect(await found(dana)).toEqual([]);
  });

  it('a project: it is the one it was, so what names it by its id finds it again', async () => {
    const orchard = await newProject(sam, 'Orchard');
    const routine = (
      await sam.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'Count the trees', folder: { teamId: studio.id, projectId: orchard.id }, instruction: 'Count them.', triggers: [{ kind: 'event', on: ['file.created'] }] })
        .expect(201)
    ).body as Json;
    const listedAs = async () => ((await sam.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[]).find((project) => project.nodeId === orchard.nodeId);
    const folderOf = async () => ((await sam.agent.get(`/v1/routines/${routine.id}`).expect(200)).body as Json).folder as Json;
    const heard = async () => (((await t.db.query(`SELECT changes FROM routine_pending WHERE routine_id = $1`, [routine.id])).rows[0]?.changes ?? []) as Json[]).map((change) => change.path);
    const folder = await folderOf();
    expect(folder).toMatchObject({ projectId: orchard.id });

    // With its folder, then its project.md alone, then with its folder again while the rows are built anew.
    const file = (await t.db.query(`SELECT file_node_id FROM project_index WHERE id = $1`, [orchard.id])).rows[0].file_node_id as string;
    for (const nodeId of [orchard.nodeId, file, orchard.nodeId]) {
      await remove(nodeId);
      await eventually(async () => ((await listedAs()) ? undefined : true));
      await t.app.get(TaskIndexService).reindex(ws);
      await bringBack(nodeId);
      expect((await eventually(listedAs)).id).toBe(orchard.id);
    }
    expect(await folderOf()).toEqual(folder);
    await write(sam, orchard.nodeId, 'trees.md', 'Forty.');
    await eventually(async () => ((await heard()).includes('/Studio/Projects/Orchard/trees.md') ? true : undefined));
    // Nobody else is told more: a project of the same name is another one.
    await remove(orchard.nodeId);
    await eventually(async () => ((await listedAs()) ? undefined : true));
    expect((await newProject(sam, 'Orchard')).id).not.toBe(orchard.id);
  });

  it('nothing of it is new: a routine that waits for new files hears none of it, and the log has one line for each', async () => {
    const routine = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'New files', folder: { teamId: studio.id }, instruction: 'Read what is new.', triggers: [{ kind: 'event', on: ['file.created'] }] })
        .expect(201)
    ).body as Json;
    const heard = async () => ((await t.db.query(`SELECT changes FROM routine_pending WHERE routine_id = $1`, [routine.id])).rows[0]?.changes ?? []) as Json[];
    const reports = (await call(sam, 'POST', '/v1/nodes', { parentId: studio.rootId, name: 'Reports', kind: 'folder' })).body;
    const first = await write(sam, reports.id, 'q1.md', 'First quarter');
    await write(sam, reports.id, 'q2.md', 'Second quarter');
    await eventually(async () => ((await heard()).length === 2 ? true : undefined));
    await closeWindow(routine);

    await remove(first.id);
    await bringBack(first.id);
    await remove(reports.id);
    await bringBack(reports.id);
    // The events are read in order: once the next new file is heard, all of these were read.
    await write(sam, reports.id, 'q3.md', 'Third quarter');
    await eventually(async () => ((await heard()).some((change) => change.path === '/Studio/Reports/q3.md') ? true : undefined));
    expect((await heard()).map((change) => change.path)).toEqual(['/Studio/Reports/q3.md']);

    const log = async () =>
      (await t.db.query(`SELECT event FROM activity WHERE workspace_id = $1 AND event->>'kind' = 'restore' AND event->>'path' LIKE '/Studio/Reports%' ORDER BY seq`, [ws])).rows.map((row) => row.event as Json);
    const lines = await eventually(async () => ((await log()).length >= 2 ? await log() : undefined));
    expect(lines.map((line) => [line.nodeKind, line.path, line.version, line.by.name])).toEqual([
      ['file', '/Studio/Reports/q1.md', 1, 'Alex Morgan'],
      ['folder', '/Studio/Reports', null, 'Alex Morgan'],
    ]);
  });

  it('nor do its tasks start a routine that waits for new tasks', async () => {
    const routine = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'New tasks', folder: { teamId: studio.id }, instruction: 'Look at the new tasks.', triggers: [{ kind: 'event', on: ['task.created', 'task.status_changed'] }] })
        .expect(201)
    ).body as Json;
    const heard = async () =>
      (((await t.db.query(`SELECT changes FROM routine_pending WHERE routine_id = $1`, [routine.id])).rows[0]?.changes ?? []) as Json[]).map((change) => [change.kind, change.title]);
    const garden = await newProject(sam, 'Garden');
    const seeds = await newTask(sam, garden, 'Buy the seeds');
    await newTask(sam, garden, 'Dig the beds');
    await eventually(async () => ((await heard()).length === 2 ? true : undefined));
    await closeWindow(routine);

    // One on its own, then the whole project: each is gone from the list before it comes back.
    for (const nodeId of [seeds.nodeId, garden.nodeId]) {
      await remove(nodeId);
      await eventually(async () => ((await titles(sam)).includes('Buy the seeds') ? undefined : true));
      await bringBack(nodeId);
      await eventually(async () => ((await titles(sam)).includes('Buy the seeds') ? true : undefined));
    }
    await eventually(async () => ((await titles(sam)).includes('Dig the beds') ? true : undefined));
    // Listeners hear a change just after it is stored: once the next new task is heard, so were these.
    const projects = (await sam.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[];
    await newTask(sam, projects.find((project) => project.nodeId === garden.nodeId)!, 'Water the plants');
    await eventually(async () => ((await heard()).some(([, title]) => title === 'Water the plants') ? true : undefined));
    expect(await heard()).toEqual([['task.created', 'Water the plants']]);

    // The line can be read late. What was made in the folder since it came back is new all the same.
    const line = await eventually(
      async () => (await t.db.query(`SELECT event FROM activity WHERE workspace_id = $1 AND event->>'kind' = 'restore' AND event->>'nodeId' = $2`, [ws, garden.nodeId])).rows[0]?.event,
    );
    const told: string[] = [];
    const stop = t.app.get(TaskChangeHooks).add((change) => void told.push(change.title));
    await t.db.query(`DELETE FROM task_index WHERE workspace_id = $1 AND starts_with(path, $2 || '/')`, [ws, garden.path]);
    await t.app.get(TaskIndexService).applyEvent(line);
    stop();
    expect(told).toEqual(['Water the plants']);
    expect((await titles(sam)).filter((title) => ['Buy the seeds', 'Dig the beds', 'Water the plants'].includes(title))).toHaveLength(3);
  });
});
