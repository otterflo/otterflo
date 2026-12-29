// Changes to routines in History (GET /v1/workspaces/:id/history, contracts/product-api.md,
// "History"): each person reads those made while the routine was in a folder they can open, among
// the changes to files, on pages of any size.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FileWork, type Json, type Person } from './setup/file-work.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

describe('routines in History (e2e)', () => {
  let t: TestApp;
  let alex: Person; // workspace owner
  let casey: Person; // member, in Marketing
  let sam: Person; // member, in Support
  let avery: Person; // member, in neither
  let ws: string;
  let marketing: Json;
  let support: Json;
  let files: FileWork;

  const made = async (name: string, team: Json, instruction = 'Write the digest.') => {
    const triggers = [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }];
    return (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send({ name, folder: { teamId: team.id }, instruction, triggers }).expect(201)).body as Json;
  };
  const page = async (person: Person, query = '', status = 200) => (await person.agent.get(`/v1/workspaces/${ws}/history?${query}`).expect(status)).body as Json;
  /** Everything there is, page by page. */
  const walk = async (person: Person, query: string, limit: number) => {
    const [routines, changes]: [Json[], Json[]] = [[], []];
    let before = '';
    for (let pages = 0; pages < 300; pages += 1) {
      const got = await page(person, `${query}&limit=${limit}${before}`);
      expect(got.changes.length + got.routineChanges.length).toBeLessThanOrEqual(limit);
      routines.push(...got.routineChanges);
      changes.push(...got.changes);
      if (!got.nextCursor) return { routines, changes };
      before = `&before=${encodeURIComponent(got.nextCursor)}`;
    }
    throw new Error('Its pages never ended.');
  };
  const short = (list: Json[]) => list.map((each) => [each.routine.name, each.kind, each.teamId]);

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    [casey, sam, avery] = [await t.signUp('Casey Reed'), await t.signUp('Sam Taylor'), await t.signUp('Avery Cole')];
    for (const person of [casey, sam, avery]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    support = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Support', color: 'orange' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${support.id}/members`).send({ userId: sam.userId }).expect(204);
    files = new FileWork(t, ws);
  });
  afterAll(() => t?.close());

  it('are told as each person may read them, among the files, on pages of any size', async () => {
    const ours = await made('Ours', marketing);
    await files.file(alex, marketing.rootId, 'one.md');
    const moved = await made('Moved', marketing, 'Kestrel ships in May.');
    await files.file(alex, support.rootId, 'two.md');
    await alex.agent.patch(`/v1/routines/${moved.id}`).send({ folder: { teamId: support.id }, name: 'Moved to Support' }).expect(200);
    await made('Theirs', support);
    await files.file(alex, marketing.rootId, 'three.md');
    await alex.agent.post(`/v1/routines/${ours.id}/pause`).expect(200);
    await files.settled();

    const all = [
      ['Ours', 'paused', marketing.id],
      ['Theirs', 'created', support.id],
      ['Moved to Support', 'changed', support.id],
      ['Moved to Support', 'created', marketing.id],
      ['Ours', 'created', marketing.id],
    ];
    const theirs: Array<[Person, Json[]]> = [[alex, all], [casey, [all[0]!, all[4]!]], [sam, [all[1]!, all[2]!]], [avery, []]];
    for (const [person, expected] of theirs) {
      const whole = await walk(person, '', 100);
      expect(short(whole.routines)).toEqual(expected);
      for (const limit of [1, 2, 3, 7]) expect(await walk(person, '', limit)).toEqual(whole);
    }
    // What the one that moved said before it came to Support isn't Sam's.
    expect(JSON.stringify(await page(sam, 'limit=100'))).not.toMatch(/Kestrel|"Moved"|Ours/);
    expect(JSON.stringify(await page(avery, 'limit=100'))).not.toMatch(/Kestrel|Moved|Ours|Theirs/);

    // The newest of all kinds together: the pause, and the file made before it.
    const newest = await page(alex, 'limit=2');
    expect(newest.changes.map((each: Json) => each.name)).toEqual(['three.md']);
    expect(newest.routineChanges).toEqual([
      {
        id: expect.any(String),
        routine: { id: ours.id, name: 'Ours' },
        teamId: marketing.id,
        version: 2,
        kind: 'paused',
        reason: 'manual',
        fields: [],
        by: { userId: alex.userId, name: 'Alex Morgan' },
        agent: null,
        runId: null,
        chatId: null,
        before: null,
        after: null,
        at: expect.stringMatching(/Z$/),
      },
    ]);

    expect(short((await walk(alex, `teamId=${support.id}`, 2)).routines)).toEqual([all[1], all[2]]);
    expect(short((await walk(alex, 'who=people', 2)).routines)).toEqual(all);
    for (const query of ['who=agents', 'teamId=private', `folderId=${marketing.rootId}`]) expect((await walk(alex, query, 2)).routines).toEqual([]);
    await page(casey, `teamId=${support.id}`, 404);
  });

  it('lose none of many made at one moment, as when someone who had many leaves', async () => {
    const routine = await made('Many', marketing);
    await t.db.query(
      `INSERT INTO routine_versions (routine_id, workspace_id, team_id, version, kind, reason, fields, created_at)
       SELECT $1, $2, $3, 100 + i, 'paused', 'owner_left', '{}', now() FROM generate_series(1, 150) AS i`,
      [routine.id, ws, marketing.id],
    );
    await made('After', marketing);
    const ids = (await walk(casey, '', 100)).routines.map((each) => each.id);
    const { rows } = await t.db.query(
      `SELECT v.id FROM routine_versions v JOIN routines r ON r.id = v.routine_id WHERE v.workspace_id = $1 AND v.team_id = $2 AND r.team_id = $2 ORDER BY v.created_at DESC, v.id DESC`,
      [ws, marketing.id],
    );
    expect(ids).toEqual(rows.map((row: Json) => row.id));
    expect(ids.length).toBeGreaterThan(150);
    for (const limit of [1, 7, 40]) expect((await walk(casey, '', limit)).routines.map((each) => each.id)).toEqual(ids);
  });
});
