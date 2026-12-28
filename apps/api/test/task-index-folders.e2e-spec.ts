// Folders' events that are applied late (two API instances, or a retry after a database blip): a
// delete must not take the live tasks of a folder that is at that path again, and a move must not
// leave a folder's tasks with the team folder it is no longer in.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SecondLookService } from '../src/activity/services/second-look.service.js';
import { RunsService } from '../src/runs/services/runs.service.js';
import { TaskChangeHooks } from '../src/tasks/services/task-change-hooks.js';
import { TaskIndexCleanupService } from '../src/tasks/services/task-index-cleanup.service.js';
import { TaskIndexService } from '../src/tasks/services/task-index.service.js';
import { TaskRemovals } from '../src/tasks/services/task-removals.js';
import type { ChangeEvent } from './mock-storage/mock-storage.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

describe("the task index and folders' late events (e2e)", () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string; rootId: string };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Late deletes')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; rootId: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await t?.close();
  });

  const ids = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).map((task) => task.id as string);
  /** A project folder in General with one task in its tasks/ folder. */
  const projectWithTask = async (name: string) => {
    const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name }).expect(201)).body;
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, projectId: project.id, title: `${name} task` }).expect(201)).body.id as string;
    await eventually(async () => ((await ids()).includes(taskId) ? true : undefined));
    return { project, taskId, folderId: project.nodeId as string };
  };
  const storage = async (method: string, path: string, json?: unknown) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    });
    expect(res.status).toBeLessThan(300);
    return (res.status === 204 ? null : await res.json()) as Json | null;
  };
  /** A new folder in General, or in another folder. */
  const folder = async (name: string, parentId = general.rootId) => (await storage('POST', '/v1/nodes', { parentId, name, kind: 'folder' }))!.id as string;
  /** The folder a file or folder is in. */
  const homeOf = (nodeId: string) => [...t.storage.nodes.values()].find((node) => node.id === nodeId)!.parentId!;
  const write = async (parentId: string, name: string, text: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: text,
    });
    expect(res.status).toBe(201);
  };
  const team = async (name: string) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color: 'violet' }).expect(201)).body as { id: string; rootId: string };
  /** Moves a file or folder into another share root, as Alex would in Files. */
  const moveInto = async (nodeId: string, parentId: string) => {
    const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId, parentId }).expect(201)).body as { ticket: string };
    await storage('PATCH', `/v1/nodes/${nodeId}`, { parentId, moveTicket: ticket });
  };
  const privateOfAlex = async () => (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
  /** The index has applied every change event so far. */
  const quiet = () =>
    eventually(async () => {
      const groups = ((await t.redis.xinfo('GROUPS', 'otterflo:changes')) as unknown[][]).map((fields) =>
        Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])),
      );
      const group = groups.find((one) => one.name === 'api-tasks');
      return group && Number(group.pending) === 0 && Number(group.lag ?? 0) === 0 ? true : undefined;
    });
  /** The changes `work` makes, kept from the index. */
  const changesOf = async (work: () => Promise<void>): Promise<ChangeEvent[]> => {
    await quiet();
    const { options } = t.storage as unknown as { options: { onEvent: (event: ChangeEvent) => Promise<void> } };
    const send = options.onEvent;
    const changes: ChangeEvent[] = [];
    options.onEvent = async (event) => void changes.push(event);
    try {
      await work();
    } finally {
      options.onEvent = send;
    }
    return changes;
  };
  /** Does `work` while the index is behind: it hears of the changes once all of them are made. */
  const behind = async (work: () => Promise<void>) => {
    const changes = await changesOf(work);
    for (const event of changes) await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
    await quiet();
  };
  /** Storage's next answer to a request like this is the one of that moment, and arrives once `work` is done. */
  const meanwhile = (query: string, work: () => Promise<void>) => {
    const mock = t.storage as unknown as { route: (method: string, url: URL, ...rest: unknown[]) => Promise<unknown> };
    const route = mock.route;
    mock.route = async (method, url, ...rest) => {
      const answer = await route.call(t.storage, method, url, ...rest);
      if (`${url.pathname}${url.search}` === query) {
        mock.route = route;
        await work();
      }
      return answer;
    };
  };
  const projects = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[]).map((project) => project.path as string);
  /** The newest change event a task's row took. */
  const seqOf = async (taskId: string) => Number((await t.db.query(`SELECT event_seq FROM task_index WHERE workspace_id = $1 AND task_id = $2`, [ws, taskId])).rows[0].event_seq);
  /** A folder's delete event, as it would come late: newer than the rows under its path. */
  const lateDelete = (folderId: string, path: string, seq: number) =>
    t.app.get(TaskIndexService).applyEvent({ seq, workspaceId: ws, nodeId: folderId, rootId: general.rootId, parentId: general.rootId, kind: 'delete', nodeKind: 'folder', path, version: null } as never);

  it('keeps the tasks of a folder that came back before its delete was applied', async () => {
    const { taskId, folderId } = await projectWithTask('Plans');
    // Deleted at seq n+1 and restored straight after; the restore was applied first, and left the
    // rows as they were. Now the delete comes.
    await lateDelete(folderId, '/General/Projects/Plans', (await seqOf(taskId)) + 1);
    expect(await ids()).toContain(taskId);
  });

  it('keeps the tasks of a folder renamed to the deleted one\'s path, and drops the deleted one\'s', async () => {
    const old = await projectWithTask('Roadmap');
    const moved = await projectWithTask('Drafts');
    await storage('DELETE', `/v1/nodes/${old.folderId}`);
    await eventually(async () => ((await ids()).includes(old.taskId) ? undefined : true));
    await storage('PATCH', `/v1/nodes/${moved.folderId}`, { name: 'Roadmap' });
    await eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).find((task) => task.id === moved.taskId)?.path.startsWith('/General/Projects/Roadmap/')
        ? true
        : undefined,
    );
    // A row left from the deleted folder's files, as if its file's own delete never came.
    await t.db.query(
      `INSERT INTO task_index SELECT (jsonb_populate_record(t, jsonb_build_object('node_id', gen_random_uuid(), 'task_id', 'GEN-999',
         'path', '/General/Projects/Roadmap/Tasks/GEN-999 Left behind.md', 'event_seq', 1))).* FROM task_index t WHERE t.workspace_id = $1 AND t.task_id = $2`,
      [ws, moved.taskId],
    );
    expect(await ids()).toContain('GEN-999');
    // The old folder's delete again, late, and newer than the moved rows' last event.
    await lateDelete(old.folderId, '/General/Projects/Roadmap', (await seqOf(moved.taskId)) + 1);
    const after = await ids();
    expect(after).toContain(moved.taskId);
    expect(after).not.toContain('GEN-999');
    expect(after).not.toContain(old.taskId);
  });

  it('forgets the tasks and the project of a folder that had gone on from the next team folder before its move was read', async () => {
    const [finance, sales] = [await team('Finance'), await team('Sales')];
    const [intoPrivate, deleted, toSales] = [await projectWithTask('Bonuses'), await projectWithTask('Offers'), await projectWithTask('Thanks')];
    const mine = await privateOfAlex();
    await behind(async () => {
      for (const { folderId } of [intoPrivate, deleted, toSales]) await moveInto(folderId, finance.rootId);
      await moveInto(intoPrivate.folderId, mine);
      await storage('DELETE', `/v1/nodes/${deleted.folderId}`);
      await moveInto(toSales.folderId, sales.rootId);
    });
    // Alex sees every team folder.
    const after = await ids();
    expect(after).not.toContain(intoPrivate.taskId);
    expect(after).not.toContain(deleted.taskId);
    expect(after).toContain(toSales.taskId);
    expect((await projects()).filter((path) => /Bonuses|Offers|Thanks/.test(path))).toEqual(['/Sales/Thanks']);
  });

  it('keeps what comes back, or is made, while the index looks at what left', async () => {
    const index = t.app.get(TaskIndexService);
    const mine = await privateOfAlex();
    const { taskId, folderId } = await projectWithTask('Awards');
    const whole = async () => [(await ids()).includes(taskId), (await projects()).includes('/General/Projects/Awards')];
    const home = homeOf(folderId);

    // The folder comes back while its move into Private is applied, and another API instance reads of it first.
    const [away] = await changesOf(() => moveInto(folderId, mine));
    meanwhile(`/v1/tree?under=${general.rootId}`, async () => {
      const [back] = await changesOf(() => moveInto(folderId, home));
      await index.applyEvent(back as never);
    });
    await index.applyEvent(away as never);
    expect.soft(await whole()).toEqual([true, true]);

    // A task is made while another folder's move is applied, and its own change is still to be read.
    const notes = await folder('Old notes');
    const [left] = await changesOf(() => moveInto(notes, mine));
    let made = '';
    meanwhile(`/v1/tree?under=${general.rootId}`, async () => {
      await changesOf(async () => {
        made = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Book the venue' }).expect(201)).body.id as string;
      });
    });
    await index.applyEvent(left as never);
    expect.soft(await ids()).toContain(made);
  });

  it('tells of no new task when one comes back with its folder, or moves as another folder leaves', async () => {
    const mine = await privateOfAlex();
    const launch = await projectWithTask('Launch');
    const home = homeOf(launch.folderId);
    const venue = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Pay the venue' }).expect(201)).body as Json;
    const events = await team('Events');
    const [notes, theirs] = [await folder('Older notes'), await folder('Tasks', events.rootId)];
    // A task written in Private is new to the team that gets it.
    const errands = await folder('Errands', mine);
    await write(await folder('tasks', errands), 'GEN-900 Book the band.md', '---\nid: GEN-900\ntitle: Book the band\n---\n');
    await quiet();
    const told: string[] = [];
    const stop = t.app.get(TaskChangeHooks).add((change) => void told.push(`${change.created ? 'new' : 'changed'}: ${change.taskId}`));

    await moveInto(launch.folderId, mine);
    await quiet();
    expect(await ids()).not.toContain(launch.taskId);
    await moveInto(launch.folderId, home);
    await quiet();
    expect(await ids()).toContain(launch.taskId);
    await behind(async () => {
      await moveInto(notes, mine);
      await moveInto(venue.nodeId, theirs);
    });
    expect(await ids()).toContain(venue.id);
    await moveInto(errands, general.rootId);
    await quiet();
    stop();
    expect(told).toEqual(['new: GEN-900']);
  });

  it('knows a project that comes back by the ID it had', async () => {
    const { project, folderId } = await projectWithTask('Retreat');
    const home = homeOf(folderId);
    const listed = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[]).filter((one) => one.name === 'Retreat').map((one) => one.id);
    await moveInto(folderId, await privateOfAlex());
    await quiet();
    expect(await listed()).toEqual([]);
    await moveInto(folderId, home);
    await quiet();
    expect(await listed()).toEqual([project.id]);
  });

  it('says that a task is gone, also when its file was deleted right after another folder left', async () => {
    const mine = await privateOfAlex();
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Draft the emails' }).expect(201)).body as Json;
    const notes = await folder('Oldest notes');
    const gone: string[] = [];
    t.app.get(TaskRemovals).set(async ({ taskIds }) => void gone.push(...taskIds));
    await behind(async () => {
      await moveInto(notes, mine);
      await storage('DELETE', `/v1/nodes/${task.nodeId}`);
    });
    expect(gone).toEqual([task.id]);
  });

  it('cleans up once what an older version had left of folders that went into Private', async () => {
    const cleanup = t.app.get(TaskIndexCleanupService);
    const [mine, sales] = [await privateOfAlex(), await team('Shipping')];
    const [layoffs, bonus] = [await projectWithTask('Layoffs'), await projectWithTask('Bonus round')];
    const home = homeOf(layoffs.folderId);
    await moveInto(bonus.folderId, sales.rootId);
    await quiet();
    const before = await ids();
    // As the older version did: it heard of the moves, and forgot nothing.
    await changesOf(async () => {
      for (const { folderId } of [layoffs, bonus]) await moveInto(folderId, mine);
    });
    expect(await ids()).toEqual(before);

    // One team folder can't be read the first time: the others are cleaned up, and it is once it can.
    meanwhile(`/v1/tree?under=${sales.rootId}`, async () => {
      throw new Error('The disk is busy');
    });
    expect(await cleanup.cleanUp()).toBe(false);
    expect(await ids()).toEqual(before.filter((id) => id !== layoffs.taskId));
    expect(await cleanup.cleanUp()).toBe(true);
    expect(await ids()).toEqual(before.filter((id) => id !== layoffs.taskId && id !== bonus.taskId));
    expect((await projects()).filter((path) => /Layoffs|Bonus round/.test(path))).toEqual([]);

    // The project is the one it was when it comes back.
    await moveInto(layoffs.folderId, home);
    await quiet();
    expect(await ids()).toContain(layoffs.taskId);
    await alex.agent.get(`/v1/projects/${layoffs.project.id}`).expect(200);
  });

  it('takes a second look at what an older server read after an update', async () => {
    const sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    const { taskId, folderId } = await projectWithTask('Severance');
    await write(folderId, 'Offer.md', 'Only the ocelot knows.');
    await write(await folder('Exit letters', folderId), 'SKILL.md', '---\nname: exit-letters\ndescription: Use this for exit letters.\n---\n\nKind words.\n');
    /** What Sam, who isn't an admin, finds of the folder. */
    const found = async () => {
      const get = async (path: string) => (await sam.agent.get(`/v1/workspaces/${ws}/${path}`).expect(200)).body;
      return {
        task: ((await get('tasks')) as Json[]).some((one) => one.id === taskId),
        project: ((await get('projects')) as Json[]).some((one) => one.name === 'Severance'),
        file: ((await get('search?q=ocelot')).results as Json[]).length > 0,
        skill: ((await get('skills')).parts as Json[]).some((part) => (part.skills as Json[]).some((one) => one.name === 'exit-letters')),
      };
    };
    const all = { task: true, project: true, file: true, skill: true };
    await eventually(async () => (Object.values(await found()).every(Boolean) ? true : undefined));

    // As an older server beside this one does: it writes the move down, and forgets nothing.
    const moves = await changesOf(async () => moveInto(folderId, await privateOfAlex()));
    for (const event of moves) await t.db.query(`INSERT INTO activity (workspace_id, seq, event) VALUES ($1, $2, $3)`, [ws, event.seq, JSON.stringify(event)]);
    expect(await found()).toEqual(all);
    expect(await t.app.get(SecondLookService).look()).toBe(true);
    expect(await found()).toEqual({ task: false, project: false, file: false, skill: false });
  });

  it('still forgets every task under a folder that is gone', async () => {
    const { taskId, folderId } = await projectWithTask('Archive');
    await storage('DELETE', `/v1/nodes/${folderId}`);
    await eventually(async () => ((await ids()).includes(taskId) ? undefined : true));
  });

  it("ends a run's stream for someone who can't open its task any more", async () => {
    const casey = await t.signUp('Casey Reed');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    const { taskId, folderId } = await projectWithTask('Night shift');
    const runId = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', mode: 'full_access' }).expect(201)).body.id as string;
    const says = (text: string) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'message.delta', 'data', JSON.stringify({ text }));
    const follow = async (person: typeof alex) => {
      const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
      const stop = new AbortController();
      const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${key}` }, signal: stop.signal });
      const stream = { status: res.status, text: '', ended: false, stop: () => stop.abort() };
      void (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) stream.text += decoder.decode(chunk, { stream: true });
        stream.ended = true;
      })().catch(() => undefined);
      return stream;
    };
    // An open stream looks around every 25 seconds: here, right away.
    const every = globalThis.setInterval;
    const sooner = vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms?: number) => every(run, ms === 25_000 ? 50 : ms)) as typeof setInterval);
    const [alexs, caseys] = [await follow(alex), await follow(casey)];
    sooner.mockRestore();
    try {
      await says('I read the plan.');
      for (const stream of [alexs, caseys]) await eventually(async () => (stream.text.includes('I read the plan.') ? true : undefined));

      await moveInto(folderId, await privateOfAlex());
      await eventually(async () => (caseys.ended ? true : undefined));
      expect((await follow(casey)).status).toBe(404);
      await says('Riley Moore takes the nights.');
      await eventually(async () => (alexs.text.includes('Riley Moore takes the nights.') ? true : undefined));
      expect(alexs.ended).toBe(false);
      expect(caseys.text).not.toContain('Riley');

      // Only a no ends it: a database that is busy for a moment doesn't.
      const runs = t.app.get(RunsService);
      const asCasey = { userId: casey.userId, name: 'Casey Reed', email: '', image: null, apiKey: null, activeWorkspaceId: ws };
      expect(await runs.canFollow(asCasey, runId)).toBe(false);
      const busy = vi.spyOn(runs, 'findForActor').mockRejectedValueOnce(new Error('The database is busy'));
      expect(await runs.canFollow(asCasey, runId)).toBe(true);
      busy.mockRestore();
    } finally {
      for (const stream of [alexs, caseys]) stream.stop();
    }
  });
});
