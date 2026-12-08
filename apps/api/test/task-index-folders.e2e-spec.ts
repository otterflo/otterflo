// A folder's delete event that is applied late (two API instances, or a retry after a database
// blip) must not take the live tasks of a folder that is at that path again.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TaskIndexService } from '../src/tasks/services/task-index.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

describe('the task index and late folder deletes (e2e)', () => {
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
  };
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

  it('still forgets every task under a folder that is gone', async () => {
    const { taskId, folderId } = await projectWithTask('Archive');
    await storage('DELETE', `/v1/nodes/${folderId}`);
    await eventually(async () => ((await ids()).includes(taskId) ? undefined : true));
  });
});
