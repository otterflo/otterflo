// The Inbox's `only=routines` (contracts/product-api.md, "Inbox"): the routines' results someone was
// named to check, for whoever holds them, however many of that person's runs ended since. The test
// plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe("the Inbox's results of routines (e2e)", () => {
  let t: TestApp;
  let ws: string;
  /** Owns the routines, and the workspace. */
  let alex: Person;
  /** Keeps what the routines make. */
  let sam: Person;
  /** Keeps one lane. */
  let jordan: Person;
  /** A member who keeps nothing. */
  let dana: Person;
  /** Not in the workspace. */
  let riley: Person;
  let studio: Json;
  let design: Json;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const list = async (person: Person, query = '?only=routines') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/reviews${query}`).expect(200)).body as Json[];
  const ids = async (person: Person, query?: string) => (await list(person, query)).map((item) => item.runId as string);
  const team = async (name: string, color: string) => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
  const addTo = (teamRow: Json, person: Person) => alex.agent.post(`/v1/workspaces/${ws}/teams/${teamRow.id}/members`).send({ userId: person.userId }).expect(204);
  const routine = async (name: string, body: Json = {}) => {
    const res = await alex.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name, folder: { teamId: studio.id }, instruction: 'Write the report.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }], action: { kind: 'task', title: '{{routine}}, {{date}}' }, ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const end = async (runId: string) => {
    await emit(runId, 'run.started');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: ['/Studio/report.md'] });
    await eventually(async () => ((await t.db.query(`SELECT ended_hook_at FROM runs WHERE id = $1`, [runId])).rows[0]?.ended_hook_at ? true : undefined));
  };
  /** Fires a routine once and ends what it started: its runs, in its lanes' order. */
  const fire = async (made: Json): Promise<string[]> => {
    const firing = (await alex.agent.post(`/v1/routines/${made.id}/run`).expect(202)).body as Json;
    const runs = firing.results ? (firing.results as Json[]).map((result) => result.run.id as string) : [firing.run.id as string];
    for (const runId of runs) await end(runId);
    return runs;
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    jordan = await t.signUp('Jordan Hayes');
    dana = await t.signUp('Dana Brooks');
    riley = await t.signUp('Riley Moore');
    for (const person of [sam, jordan, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    studio = await team('Studio', 'indigo');
    design = await team('Design', 'violet');
    for (const person of [sam, dana]) for (const teamRow of [studio, design]) await addTo(teamRow, person);
    await addTo(design, jordan);
  });
  afterAll(async () => {
    // Later suites tick every workspace: this one's routines stay out of them.
    await t?.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "workspace_id" = $1`, [ws]).catch(() => undefined);
    await t?.close();
  });

  it("lists a keeper's results to the keeper, by the routine's name and its task's", async () => {
    const made = await routine('Weekly report', { keeper: { userId: sam.userId } });
    const [runId] = await fire(made);
    const taskId = (await t.db.query(`SELECT task_id FROM runs WHERE id = $1`, [runId])).rows[0].task_id as string;
    expect((await list(sam)).find((item) => item.runId === runId)).toMatchObject({ taskId, title: expect.stringMatching(/^Weekly report, /), routine: { id: made.id, name: 'Weekly report', lane: null, holder: { userId: sam.userId } }, handledAt: null });
    // Not the owner's, whose run it is; nor another member's, who can open the folder; nor anyone's outside.
    for (const person of [alex, jordan, dana]) expect(await ids(person)).not.toContain(runId);
    await riley.agent.get(`/v1/workspaces/${ws}/inbox/reviews?only=routines`).expect(404);

    // Marked done, it is among the handled ones.
    await sam.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [runId] }).expect(200);
    expect(await ids(sam, '?only=routines&status=open')).not.toContain(runId);
    expect(await ids(sam, '?only=routines&status=handled')).toContain(runId);
    await sam.agent.get(`/v1/workspaces/${ws}/inbox/reviews?only=tasks`).expect(400);
  });

  it("keeps out what nobody was named for: a routine without a keeper, a lane that is its owner's by default, and every other run", async () => {
    const [plain] = await fire(await routine('Tidy up'));
    const lanes = await fire(await routine('Folder digest', { lanes: [{ name: 'Studio', folder: { teamId: studio.id } }, { name: 'Design', folder: { teamId: design.id }, keeperId: jordan.userId }] }));
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: studio.id, title: 'Draft launch emails' }).expect(201)).body as Json;
    const own = (await alex.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await end(own);
    const every = await ids(alex, '');
    expect(every).toEqual(expect.arrayContaining([plain, lanes[0], own]));
    for (const runId of [plain, lanes[0], own]) expect(await ids(alex)).not.toContain(runId);
    // The lane with a keeper of its own is that keeper's.
    expect(await ids(jordan)).toEqual([lanes[1]]);
    expect(every).not.toContain(lanes[1]);
  });

  it('counts an owner who named themselves, for the routine or for one lane', async () => {
    const [kept] = await fire(await routine('Numbers', { keeper: { userId: alex.userId } }));
    const lanes = await fire(
      await routine('Folder numbers', { lanes: [{ name: 'Studio', folder: { teamId: studio.id }, keeperId: alex.userId }, { name: 'Design', folder: { teamId: design.id } }] }),
    );
    const named = await ids(alex);
    expect(named).toEqual(expect.arrayContaining([kept, lanes[0]]));
    expect(named).not.toContain(lanes[1]);
  });

  it('gives the owner what a keeper who left would have had', async () => {
    const leaver = await t.signUp('Quinn Foster');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, leaver.userId]);
    await addTo(studio, leaver);
    const made = await routine('Minutes', { keeper: { userId: leaver.userId } });
    const [before] = await fire(made);
    expect(await ids(leaver)).toEqual([before]);
    // They left: they see nothing of the workspace, and the next result is the owner's to check.
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${leaver.userId}`).expect(204);
    await leaver.agent.get(`/v1/workspaces/${ws}/inbox/reviews?only=routines`).expect(404);
    const [after] = await fire(made);
    expect((await list(alex)).find((item) => item.runId === after)).toMatchObject({ routine: { holder: { userId: alex.userId } } });
    // Their account is gone: what they still held goes back to the run's person.
    await t.db.query(`DELETE FROM users WHERE id = $1`, [leaver.userId]);
    expect(await ids(alex)).toEqual(expect.arrayContaining([before, after]));
  });

  it("stays as it was when someone takes the routine over: a lane that was its old owner's by default was nobody's to check", async () => {
    const made = await routine('Handed on', { lanes: [{ name: 'Studio', folder: { teamId: studio.id } }] });
    const [runId] = await fire(made);
    await t.db.query(`UPDATE routines SET owner_id = $2 WHERE id = $1`, [made.id, dana.userId]);
    expect(await ids(alex)).not.toContain(runId);
    expect(await ids(alex, '')).toContain(runId);
    expect(await ids(dana)).not.toContain(runId);
  });

  it('finds a result behind any number of newer runs, and an open one behind newer results already done', async () => {
    const made = await routine('Old one', { keeper: { userId: sam.userId } });
    const [runId] = await fire(made);
    await t.db.query(`UPDATE runs SET finished_at = now() - interval '30 days' WHERE id = $1`, [runId]);
    /** Finished runs of Sam's that changed a file, newer than the result. */
    const newer = (count: number) =>
      t.db.query(
        `INSERT INTO runs (kind, status, workspace_id, started_by, agent, model, budget, instruction, changed_files, finished_at, ended_hook_at)
         SELECT 'fix', 'finished', workspace_id, $2, agent, model, budget, 'Fix it', '["/Studio/a.md"]', now() - make_interval(mins => n), now() FROM runs, generate_series(1, $3) n WHERE id = $1 RETURNING id`,
        [runId, sam.userId, count],
      );
    const runs = (await newer(600)).rows as Array<{ id: string }>;
    expect(await ids(sam, '?limit=200')).not.toContain(runId);
    expect(await ids(sam, '?only=routines')).toContain(runId);
    // 600 newer results of the same routine, each marked done.
    await t.db.query(
      `INSERT INTO routine_results (routine_id, firing_id, workspace_id, status, run_id, keeper_id, holder_id)
       SELECT rr.routine_id, rr.firing_id, rr.workspace_id, 'started', id.run_id, rr.keeper_id, rr.holder_id FROM routine_results rr, unnest($2::uuid[]) AS id(run_id) WHERE rr.run_id = $1`,
      [runId, runs.map((run) => run.id)],
    );
    await t.db.query(`UPDATE runs SET review_done_at = now() WHERE id = ANY($1::uuid[])`, [runs.map((run) => run.id)]);
    expect(await ids(sam, '?only=routines&status=open')).toContain(runId);
  });
});
