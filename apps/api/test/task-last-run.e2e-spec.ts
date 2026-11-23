// `lastRun` on tasks: each task's newest agent run, with how many files it changed, read in the
// list's own query, so In review cards don't fetch each task's activity.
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

describe("tasks' last run (e2e)", () => {
  let t: TestApp;
  let priya: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let general: { id: string };

  beforeAll(async () => {
    t = await startTestApp();
    priya = await t.signUp('Priya Shah');
    ws = (await t.createWorkspace(priya.agent, 'Last runs')).id;
    general = ((await priya.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Array<{ id: string; isGeneral: boolean }>).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await t?.close();
  });

  const newTask = async (title: string) => (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title }).expect(201)).body.id as string;
  const list = async () => (await priya.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[];
  const lastRunOf = async (taskId: string) => (await list()).find((task) => task.id === taskId)!.lastRun;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const statusOf = async (runId: string) => (await priya.agent.get(`/v1/runs/${runId}`).expect(200)).body.status as string;
  const startRun = async (taskId: string) => (await priya.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body as Json;

  it('is null without runs, and follows the newest run: its status and how many files it changed', async () => {
    const taskId = await newTask('Draft the launch email');
    const other = await newTask('Untouched');
    expect(await lastRunOf(taskId)).toBeNull();

    const first = await startRun(taskId);
    expect(await lastRunOf(taskId)).toEqual({ status: 'queued', changedFiles: 0 });
    await emit(first.id, 'run.started', { run: first });
    await eventually(async () => ((await statusOf(first.id)) === 'running' ? true : undefined));
    expect(await lastRunOf(taskId)).toEqual({ status: 'running', changedFiles: 0 });

    await emit(first.id, 'run.finished', { status: 'finished', summary: 'Drafted it.', usage: ZERO, changedFiles: ['/General/email.md', '/General/notes.md'] });
    await eventually(async () => ((await statusOf(first.id)) === 'finished' ? true : undefined));
    expect(await lastRunOf(taskId)).toEqual({ status: 'finished', changedFiles: 2 });
    // The task itself says the same, and other tasks are untouched.
    expect((await priya.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body.lastRun).toEqual({ status: 'finished', changedFiles: 2 });
    expect(await lastRunOf(other)).toBeNull();

    // A newer run takes over, whatever the older one did.
    const second = await startRun(taskId);
    expect(await lastRunOf(taskId)).toEqual({ status: 'queued', changedFiles: 0 });
    await priya.agent.post(`/v1/runs/${second.id}/stop`).expect(202);
    await eventually(async () => ((await lastRunOf(taskId))?.status === 'stopped' ? true : undefined));
  });

  it('costs the list the same queries for 3 tasks with runs as for 9: one query for the page', async () => {
    const withRuns = async (count: number) => {
      for (let i = 0; i < count; i++) {
        const taskId = await newTask(`Batch ${randomUUID().slice(0, 6)}`);
        const created = await startRun(taskId);
        await priya.agent.post(`/v1/runs/${created.id}/stop`).expect(202);
      }
      // Stopped runs hand their tasks back in the background: let that finish before counting.
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1 AND ended_hook_at IS NULL`, [ws]);
        return rows[0].n === 0 ? true : undefined;
      });
    };
    await withRuns(3);
    const few = await fewestQueries(() => priya.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200));
    await withRuns(6);
    const many = await fewestQueries(() => priya.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200));
    expect((await list()).filter((task) => task.lastRun).length).toBeGreaterThanOrEqual(9);
    expect(many).toBe(few);
  });
});
