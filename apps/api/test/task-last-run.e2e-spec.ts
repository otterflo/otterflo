// `lastRun` on tasks: each task's newest agent run, with its agent and how many files it changed,
// read in the list's own query, so In review cards don't fetch each task's activity.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

/** How many queries the API sends to Postgres while `work` runs; the fewest of a few tries. */
async function fewestQueries(work: () => Promise<unknown>, tries = 3): Promise<number> {
  let fewest = Infinity;
  for (let i = 0; i < tries; i++) {
    const original = pg.Client.prototype.query;
    let count = 0;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      count++;
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof original;
    try {
      await work();
    } finally {
      pg.Client.prototype.query = original;
    }
    fewest = Math.min(fewest, count);
  }
  return fewest;
}

/** The data of a run's `type` event, from its event stream's text. */
function eventIn(stream: string, type: string): Json {
  const block = stream.split('\n\n').find((part) => part.split('\n').includes(`event: ${type}`));
  return JSON.parse(block!.split('\n').find((line) => line.startsWith('data: '))!.slice('data: '.length)) as Json;
}

describe("tasks' last run (e2e)", () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Last runs')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await t?.close();
  });

  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title }).expect(201)).body.id as string;
  const list = async () => (await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[];
  const lastRunOf = async (taskId: string) => (await list()).find((task) => task.id === taskId)!.lastRun;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const statusOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status as string;
  const startRun = async (taskId: string) => (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body as Json;

  it('is null without runs, and follows the newest run: its agent, its status and how many files it changed', async () => {
    const agent = { id: 'otterflo', name: 'Otterflo' };
    const taskId = await newTask('Draft the launch email');
    const other = await newTask('Untouched');
    expect(await lastRunOf(taskId)).toBeNull();

    const first = await startRun(taskId);
    expect(await lastRunOf(taskId)).toEqual({ status: 'queued', changedFiles: 0, agent });
    await emit(first.id, 'run.started', { run: first });
    await eventually(async () => ((await statusOf(first.id)) === 'running' ? true : undefined));
    expect(await lastRunOf(taskId)).toEqual({ status: 'running', changedFiles: 0, agent });

    await emit(first.id, 'run.finished', { status: 'finished', summary: 'Drafted it.', usage: ZERO, changedFiles: ['/General/email.md', '/General/notes.md'] });
    await eventually(async () => ((await statusOf(first.id)) === 'finished' ? true : undefined));
    expect(await lastRunOf(taskId)).toEqual({ status: 'finished', changedFiles: 2, agent });
    // The task itself says the same, and other tasks are untouched.
    expect((await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body.lastRun).toEqual({ status: 'finished', changedFiles: 2, agent });
    expect(await lastRunOf(other)).toBeNull();

    // A newer run takes over, whatever the older one did.
    const second = await startRun(taskId);
    expect(await lastRunOf(taskId)).toEqual({ status: 'queued', changedFiles: 0, agent });
    await alex.agent.post(`/v1/runs/${second.id}/stop`).expect(202);
    await eventually(async () => ((await lastRunOf(taskId))?.status === 'stopped' ? true : undefined));
  });

  it('says who worked on it last in every answer with a task in it, whoever the task is assigned to since', async () => {
    const taskId = await newTask('Write the release notes');
    const run = await startRun(taskId);
    await emit(run.id, 'run.started', { run });
    await emit(run.id, 'run.finished', { status: 'finished', summary: 'Written.', usage: ZERO, changedFiles: ['/General/notes.md'] });
    await eventually(async () => ((await statusOf(run.id)) === 'finished' ? true : undefined));
    // The run handed the task back: nobody works on it now, and it is Alex's again.
    const task = await eventually(async () => {
      const read = (await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body as Json;
      return read.running === null && read.status === 'in_review' ? read : undefined;
    });
    expect(task.lastRun).toEqual({ status: 'finished', changedFiles: 1, agent: { id: 'otterflo', name: 'Otterflo' } });
    // And for whom: a card names the agent while the task is still with that person.
    const startedBy = { type: 'user', id: alex.userId, name: 'Alex Morgan' };
    const listed = ((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).find((row) => row.id === taskId)!;
    expect([task.startedBy, listed.startedBy, listed.assignee]).toEqual([startedBy, startedBy, startedBy]);
    expect((await alex.agent.patch(`/v1/tasks/${taskId}?workspaceId=${ws}`).send({ priority: 'high', assignee: 'me' }).expect(200)).body).toMatchObject({
      assignee: { type: 'user', name: 'Alex Morgan' },
      lastRun: task.lastRun,
    });
    expect(await lastRunOf(taskId)).toEqual(task.lastRun);
  });

  it("shows a colleague every file a task's run changed, also after the team folder has another name", async () => {
    // A task's agent writes in its task's team folder only, so whoever opens the task opens every
    // one of them: none is left out, on any of the ways a run is read, and none is lost to a rename.
    const [dana, casey] = [await t.signUp('Dana Brooks'), await t.signUp('Casey Reed')];
    for (const person of [dana, casey]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    const team = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body as Json;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: dana.userId }).expect(204);
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, title: 'Draft the banner' }).expect(201)).body.id as string;
    const run = await startRun(taskId);
    const changedFiles = ['/Marketing/banner.md', '/Marketing/Projects/Spring launch/copy.md'];
    const conflicts = ['/Marketing/plan.md'];
    await emit(run.id, 'run.started', { run });
    await emit(run.id, 'run.finished', { status: 'finished', summary: 'Drafted.', usage: ZERO, changedFiles, conflicts });
    await eventually(async () => ((await statusOf(run.id)) === 'finished' ? true : undefined));

    const asDanaReads = async () => {
      const activity = (await dana.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
      const task = ((await dana.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).find((row) => row.id === taskId)!;
      const events = await dana.agent.get(`/v1/runs/${run.id}/events`).expect(200);
      return {
        run: (await dana.agent.get(`/v1/runs/${run.id}`).expect(200)).body as Json,
        activity: activity.find((item) => item.type === 'run')!.run as Json,
        finished: eventIn(events.text, 'run.finished'),
        count: task.lastRun.changedFiles as number,
      };
    };
    for (const name of ['Marketing', 'Brand']) {
      if (name !== 'Marketing') await alex.agent.patch(`/v1/workspaces/${ws}/teams/${team.id}`).send({ name }).expect(200);
      const seen = await asDanaReads();
      expect(seen.run).toMatchObject({ changedFiles, conflicts });
      expect(seen.activity).toMatchObject({ changedFiles, conflicts });
      expect(seen.finished).toMatchObject({ changedFiles, conflicts });
      expect(seen.count).toBe(2);
    }
    // Who can't open the team folder has neither the task nor its run.
    await casey.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(404);
    await casey.agent.get(`/v1/runs/${run.id}`).expect(404);
    await casey.agent.get(`/v1/runs/${run.id}/events`).expect(404);
    expect(JSON.stringify((await casey.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body)).not.toContain(taskId);
  });

  it('costs the list the same queries for 3 tasks with runs as for 9: one query for the page', async () => {
    const withRuns = async (count: number) => {
      for (let i = 0; i < count; i++) {
        const taskId = await newTask(`Batch ${randomUUID().slice(0, 6)}`);
        const created = await startRun(taskId);
        await alex.agent.post(`/v1/runs/${created.id}/stop`).expect(202);
      }
      // Stopped runs hand their tasks back in the background: let that finish before counting.
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1 AND ended_hook_at IS NULL`, [ws]);
        return rows[0].n === 0 ? true : undefined;
      });
    };
    await withRuns(3);
    const few = await fewestQueries(() => alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200));
    await withRuns(6);
    const many = await fewestQueries(() => alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200));
    expect((await list()).filter((task) => task.lastRun).length).toBeGreaterThanOrEqual(9);
    expect(many).toBe(few);
  });
});
