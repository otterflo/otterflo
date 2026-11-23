// A task can be started the moment it is created ("Create", then "Start with an agent"): the
// index row the API writes on create never goes away while the change consumer catches up with
// the same file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileRefOf, TaskIndexService } from '../src/tasks/services/task-index.service.js';
import { TaskStorageService } from '../src/tasks/services/task-storage.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

describe('starting a task the moment it is created (e2e)', () => {
  let t: TestApp;
  let priya: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };

  beforeAll(async () => {
    t = await startTestApp();
    priya = await t.signUp('Priya Shah');
    ws = (await t.createWorkspace(priya.agent, 'Create then start')).id;
    general = ((await priya.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await t?.close();
  });

  const create = async (title: string) =>
    (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title }).expect(201)).body as Json;
  const createAndStart = async (title: string) => {
    const task = await create(title);
    const started = await priya.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' });
    expect(started.status, `${task.id}: ${JSON.stringify(started.body)}`).toBe(201);
    await priya.agent.post(`/v1/runs/${started.body.id}/stop`).expect(202);
  };

  it("keeps the API's row while the consumer indexes the same new file, even when it looked before the row was there", async () => {
    const task = await create('Indexed twice');
    const index = t.app.get(TaskIndexService);
    const storage = await t.app.get(TaskStorageService).forIndex(ws);
    const node = (await storage.node(task.nodeId))!;
    const hasRow = async () => (await t.db.query(`SELECT 1 FROM task_index WHERE node_id = $1`, [task.nodeId])).rowCount === 1;

    // The consumer read the row's version before the API wrote it; while it reads the file, the
    // task must still be listed and startable.
    const seen: boolean[] = [];
    const indexer = index as unknown as { knownVersion: (nodeId: string, task: boolean) => Promise<number | null> };
    const knownVersion = indexer.knownVersion;
    indexer.knownVersion = async () => null;
    const readContent = storage.files.readContent.bind(storage.files);
    storage.files.readContent = async (...args: Parameters<typeof readContent>) => {
      seen.push(await hasRow());
      return readContent(...args);
    };
    try {
      await index.indexFile(storage, fileRefOf(ws, node));
    } finally {
      indexer.knownVersion = knownVersion;
    }
    expect(seen).toEqual([true]);
    expect(await hasRow()).toBe(true);
    await priya.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201);
  });

  it('starts a task right after creating it, every time', async () => {
    for (let i = 0; i < 30; i++) await createAndStart(`One after another ${i}`);
  });

  it('starts tasks right after creating them, many at once', async () => {
    for (let round = 0; round < 5; round++) {
      await Promise.all(Array.from({ length: 6 }, (_, i) => createAndStart(`At once ${round}.${i}`)));
    }
  });
});
