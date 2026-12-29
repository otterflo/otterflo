// Routines with lanes and a keeper end to end (contracts/routines.md, "Lanes", "Keeper", "Results"
// and "Combining copies"), with the test playing the runner: it reads a run's context and writes its
// events to otterflo:run-events. The scheduler's clock is driven with tick(now), never by waiting.
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const READ_WRITE = ['list', 'read', 'write'];
const HOUR = 3_600_000;

describe('routines with lanes (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner of the workspace: opens every folder. Owns the routines. */
  let alex: Person;
  /** Member of Studio, Fernway and Hearth: keeps the report. */
  let sam: Person;
  /** Fernway's client: a member of Fernway only. Keeps Fernway's lane. */
  let jordan: Person;
  /** Member of Studio only. */
  let dana: Person;
  let studio: Json;
  let fernway: Json;
  let hearth: Json;
  let coppervale: Json;
  let report: Json;
  let tick: (now: Date) => Promise<{ firings: string[] }>;
  const clients: Client[] = [];

  const join = async (person: Person) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    return person;
  };
  const team = async (name: string, color: string) => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
  const addTo = (teamRow: Json, person: Person) => alex.agent.post(`/v1/workspaces/${ws}/teams/${teamRow.id}/members`).send({ userId: person.userId }).expect(204);
  const takeOff = (teamRow: Json, person: Person) => alex.agent.delete(`/v1/workspaces/${ws}/teams/${teamRow.id}/members/${person.userId}`).expect(204);
  const create = (person: Person, body: Json) => person.agent.post(`/v1/workspaces/${ws}/routines`).send(body);
  const made = async (person: Person, body: Json) => {
    const res = await create(person, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const refused = async (person: Person, body: Json, status: number, message: string | RegExp) => {
    const res = await create(person, body);
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    expect(res.body.error.message).toMatch(message);
  };
  const get = async (id: string) => (await alex.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const firings = async (id: string) => (await alex.agent.get(`/v1/routines/${id}/firings`).expect(200)).body as Json[];
  const firing = async (routineId: string, firingId: string) => (await alex.agent.get(`/v1/routines/${routineId}/firings/${firingId}`).expect(200)).body as Json;
  const runNow = (id: string) => alex.agent.post(`/v1/routines/${id}/run`);
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const runRow = async (runId: string) => (await t.db.query(`SELECT * FROM runs WHERE id = $1`, [runId])).rows[0];
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = (runId: string, path: string, method = 'POST') =>
    fetch(`${t.url}/internal/runs/${runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const contextOf = async (runId: string): Promise<Json> => (await (await internal(runId, '/context', 'GET')).json()) as Json;
  /** The run's storage token's roots, as the runner gets them. */
  const tokenRoots = async (runId: string): Promise<Json> => {
    const res = await internal(runId, '/storage-token');
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')).roots;
  };
  /** Ends a run as the runner would, and waits for its run-ended listeners. */
  const end = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runRow(runId))?.ended_hook_at ? true : undefined));
  };
  const started = async (runId: string) => {
    await emit(runId, 'run.started', { run: await run(runId) });
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
  };
  const reviews = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/inbox/reviews`).expect(200)).body as Json[];
  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);
  const writeFile = async (parent: string, name: string, content: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${nodeAt(parent)!.id}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      body: content,
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  };
  const connect = async (token: string) => {
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const weekly = (cron = '0 9 * * 1') => [{ kind: 'schedule', cron, timeZone: 'UTC' }];
  const lanesOf = (firingRow: Json) => (firingRow.results as Json[]).map((result) => [result.lane?.name, result.state]);

  beforeAll(async () => {
    // Slots fire at their time here: the routines' own delays are off.
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    // The ticks below look at every workspace: only this suite's routines take part.
    await t.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "state" = 'active'`);
    await t.db.query(`DELETE FROM "routine_pending"`);
    await t.db.query(`DELETE FROM "routine_plugin_pending"`);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    sam = await join(await t.signUp('Sam Taylor'));
    jordan = await join(await t.signUp('Jordan Carter'));
    dana = await join(await t.signUp('Dana Brooks'));
    studio = await team('Studio', 'indigo');
    fernway = await team('Fernway', 'violet');
    hearth = await team('Hearth', 'red');
    coppervale = await team('Coppervale', 'saffron');
    for (const teamRow of [studio, fernway, hearth]) await addTo(teamRow, sam);
    await addTo(fernway, jordan);
    await addTo(studio, dana);
    await writeFile('/Fernway', 'brief.md', 'The Fernway brief');
    await writeFile('/Hearth', 'brief.md', 'The Hearth brief');
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    const scheduler = t.app.get(RoutineSchedulerService);
    tick = (now) => scheduler.tick(now);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    // Later suites tick every workspace: this one's routines stay out of them.
    await t?.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "workspace_id" = $1`, [ws]).catch(() => undefined);
    await t?.close();
  });

  const reportBody = (extra: Json = {}) => ({
    name: 'Monday client report',
    folder: { teamId: studio.id },
    instruction: "Write this week's report for {{lane}}. Save it in reports.",
    triggers: weekly(),
    lanes: [
      { name: 'Fernway', folder: { teamId: fernway.id }, keeperId: jordan.userId, inputs: [{ name: 'Project', value: 'Spring launch' }] },
      { name: 'Hearth', folder: { teamId: hearth.id } },
    ],
    keeper: { userId: sam.userId, backupUserId: alex.userId, deadline: { time: '11:30', timeZone: 'UTC' } },
    ...extra,
  });

  it('refuses lanes and keepers that would not hold', async () => {
    await refused(alex, reportBody({ action: { kind: 'chat' } }), 400, /makes a task in each lane's folder/);
    await refused(alex, reportBody({ triggers: [{ kind: 'event', on: ['file.created'] }] }), 400, 'A routine with lanes starts on a schedule, a webhook or Run now.');
    await refused(alex, reportBody({ limits: { maxRunsPerDay: 1 } }), 400, 'This routine has 2 lanes, so it needs at least 2 runs a day.');
    const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: fernway.id, name: 'Spring launch' }).expect(201)).body;
    await refused(alex, reportBody({ lanes: [{ name: 'Spring', folder: { teamId: fernway.id, projectId: project.id } }] }), 400, /A lane's folder is a team folder/);
    await refused(
      alex,
      reportBody({ keeper: { userId: dana.userId } }),
      400,
      "Dana Brooks can't open /Hearth, so they can't keep the Hearth lane. Give that lane a keeper of its own, or pick someone who opens every lane's folder.",
    );
    await refused(alex, reportBody({ lanes: [{ name: 'Hearth', folder: { teamId: hearth.id }, keeperId: jordan.userId }] }), 400, "Jordan Carter can't open /Hearth, so they can't keep the Hearth lane.");
    await refused(alex, reportBody({ keeper: { userId: sam.userId, backupUserId: dana.userId } }), 400, "Dana Brooks can't open /Fernway, so they can't be the backup.");
    // A lane, a routine and one combined from copies each need a folder.
    for (const folder of [undefined, null]) {
      await refused(alex, reportBody({ lanes: [{ name: 'Hearth', folder }] }), 400, /folder/);
      await refused(alex, reportBody({ folder }), 400, /folder/);
      await alex.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: [randomUUID(), randomUUID()], folder }).expect(400);
    }
    // A lane is a folder its owner opens.
    await refused(sam, reportBody({ lanes: [{ name: 'Coppervale', folder: { teamId: coppervale.id } }], keeper: null }), 403, "You can't open /Coppervale, so it can't be a lane of a routine of yours.");
    // A keeper reviews tasks: a chat routine can't have one.
    await refused(alex, { name: 'Digest', folder: { teamId: studio.id }, instruction: 'Sum up.', triggers: weekly(), keeper: { userId: sam.userId } }, 400, 'A keeper reviews the tasks a routine makes, so its action is a task.');
  });

  it('makes one that lives in /Studio, with a lane per client and a keeper', async () => {
    report = await made(alex, reportBody());
    expect(report).toMatchObject({
      folder: { teamId: studio.id, path: '/Studio' },
      action: { kind: 'task', title: '{{routine}}: {{lane}}, {{date}}', status: 'todo' },
      lanes: [
        {
          id: expect.stringMatching(/^ln_[A-Za-z0-9]{10}$/),
          name: 'Fernway',
          folder: { teamId: fernway.id, projectId: null, name: 'Fernway', path: '/Fernway' },
          keeper: { userId: jordan.userId, name: 'Jordan Carter' },
          inputs: [{ name: 'Project', value: 'Spring launch' }],
        },
        { name: 'Hearth', folder: { teamId: hearth.id, path: '/Hearth' }, keeper: null, inputs: [] },
      ],
      keeper: {
        userId: sam.userId,
        name: 'Sam Taylor',
        backup: { userId: alex.userId, name: 'Alex Morgan' },
        deadline: { time: '11:30', day: null, timeZone: 'UTC' },
      },
      limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
      combinedInto: null,
    });
    // A lane sent back with its id keeps it; the rest of the list is replaced.
    const fernwayLane = report.lanes[0];
    const kept = (await alex.agent.patch(`/v1/routines/${report.id}`).send({ lanes: [{ ...stripLane(fernwayLane) }, { name: 'Hearth', folder: { teamId: hearth.id } }] }).expect(200)).body;
    expect(kept.lanes[0].id).toBe(fernwayLane.id);
    expect(kept.lanes[1].id).not.toBe(report.lanes[1].id);
    report = kept;
  });

  it('starts one run per lane at a firing, each a task in its lane’s folder, kept to that folder', async () => {
    const slot = new Date(report.nextRunAt);
    expect((await tick(new Date(slot.getTime() + 1_000))).firings).toHaveLength(1);
    const [fired] = await firings(report.id);
    expect(fired).toMatchObject({ trigger: { kind: 'schedule' }, status: 'started', run: null });
    const due = new Date(slot.getTime() + 2.5 * HOUR).toISOString();
    expect(fired!.results).toMatchObject([
      {
        lane: { id: report.lanes[0].id, name: 'Fernway' },
        folder: { teamId: fernway.id, path: '/Fernway' },
        state: 'running',
        late: false,
        keeper: { userId: jordan.userId, name: 'Jordan Carter' },
        holder: { userId: jordan.userId, name: 'Jordan Carter' },
        handedOver: null,
        dueAt: due,
        run: { id: expect.any(String) },
      },
      { lane: { name: 'Hearth' }, folder: { path: '/Hearth' }, state: 'running', keeper: { userId: sam.userId }, holder: { userId: sam.userId }, dueAt: due },
    ]);
    const [fernwayResult, hearthResult] = fired!.results as Json[];
    const fernwayRun = await run(fernwayResult!.run.id);
    expect(fernwayRun).toMatchObject({ kind: 'task', routineId: report.id, firingId: fired!.id, startedBy: { userId: alex.userId } });
    const task = (await alex.agent.get(`/v1/tasks/${fernwayRun.taskId}?workspaceId=${ws}`).expect(200)).body;
    expect(task).toMatchObject({ teamId: fernway.id, title: expect.stringMatching(/^Monday client report: Fernway, \d{4}-\d{2}-\d{2}$/), status: 'in_progress' });
    expect(fernwayResult!.taskId).toBe(fernwayRun.taskId);
    expect((await run(hearthResult!.run.id)).taskId).not.toBe(fernwayRun.taskId);

    // What the lane's run is told: its lane, its inputs, and that it works in its folder only.
    const ctx = await contextOf(fernwayRun.id);
    expect(ctx.folder).toBe('/Fernway');
    expect(ctx.instruction).toContain('The routine "Monday client report" made this task for its lane "Fernway", and asks:\n\nWrite this week\'s report for Fernway. Save it in reports.');
    expect(ctx.instruction).toContain("This lane's inputs:\n- Project: Spring launch");
    expect(ctx.instruction).toContain("This run works in /Fernway only: it can't open other folders.");

    // Its storage tokens reach its lane's folder alone: not General, not the other lane, not /Studio.
    expect(await tokenRoots(fernwayRun.id)).toEqual({ [fernway.rootId]: READ_WRITE });
    expect(await tokenRoots(hearthResult!.run.id)).toEqual({ [hearth.rootId]: READ_WRITE });

    // Through the MCP server too: Hearth's files and tasks aren't there for Fernway's run.
    await started(fernwayRun.id);
    const agent = await connect(ctx.mcp.token);
    expect(errorOf(await call(agent, 'read_file', { path: '/Hearth/brief.md' }))).toMatch(/^No file at \/Hearth\/brief\.md/);
    const own = await call(agent, 'read_file', { path: '/Fernway/brief.md' });
    expect(own.isError, own.content[0]?.text).toBeFalsy();
    expect(own.content.map((part) => part.text).join('\n')).toContain('The Fernway brief');
    expect(errorOf(await call(agent, 'list_tasks', { team: 'Hearth' }))).toMatch(/works in the Fernway team only/);
  });

  it('lands each lane’s result for its keeper, and hands what isn’t kept by the deadline to the backup', async () => {
    const [fired] = await firings(report.id);
    const [fernwayResult, hearthResult] = fired!.results as Json[];
    await end(fernwayResult!.run.id);
    await end(hearthResult!.run.id);
    expect(lanesOf(await firing(report.id, fired!.id))).toEqual([
      ['Fernway', 'review'],
      ['Hearth', 'review'],
    ]);

    // In the Inbox: Fernway's for Jordan, Hearth's for Sam, neither for Alex, whose runs they are.
    const forJordan = (await reviews(jordan)).find((review) => review.runId === fernwayResult!.run.id);
    expect(forJordan).toMatchObject({
      kind: 'task',
      handledAt: null,
      routine: {
        id: report.id,
        name: 'Monday client report',
        lane: 'Fernway',
        dueAt: fernwayResult!.dueAt,
        late: false,
        holder: { userId: jordan.userId, name: 'Jordan Carter' },
        backup: { userId: alex.userId, name: 'Alex Morgan' },
      },
    });
    expect((await reviews(sam)).map((review) => review.runId)).toContain(hearthResult!.run.id);
    const forAlex = (await reviews(alex)).map((review) => review.runId);
    expect(forAlex).not.toContain(fernwayResult!.run.id);
    expect(forAlex).not.toContain(hearthResult!.run.id);
    // Only the holder marks it done.
    expect((await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [fernwayResult!.run.id] }).expect(200)).body).toEqual({ runIds: [] });
    expect((await jordan.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [fernwayResult!.run.id] }).expect(200)).body).toEqual({
      runIds: [fernwayResult!.run.id],
    });

    // Monday 11:31: Fernway's was kept on time; Hearth's is late, and goes to the backup.
    await tick(new Date(new Date(fernwayResult!.dueAt).getTime() + 60_000));
    const after = await firing(report.id, fired!.id);
    expect(after.results).toMatchObject([
      { lane: { name: 'Fernway' }, state: 'done', late: false, holder: { userId: jordan.userId }, handedOver: null, review: { files: 0, handledAt: expect.any(String) } },
      { lane: { name: 'Hearth' }, state: 'review', late: true, keeper: { userId: sam.userId }, holder: { userId: alex.userId }, handedOver: { why: 'late', at: expect.any(String) } },
    ]);
    expect((await reviews(sam)).map((review) => review.runId)).not.toContain(hearthResult!.run.id);
    expect((await reviews(alex)).find((review) => review.runId === hearthResult!.run.id)).toMatchObject({
      routine: { lane: 'Hearth', late: true, holder: { userId: alex.userId }, backup: null },
    });
    // The routine's keeper is the same for the next firing.
    expect((await get(report.id)).keeper).toMatchObject({ userId: sam.userId });
  });

  it('gives a result to the backup at once when its keeper is away (can no longer open its folder)', async () => {
    await takeOff(fernway, jordan);
    const now = (await runNow(report.id).expect(202)).body as Json;
    expect(now.results).toMatchObject([
      { lane: { name: 'Fernway' }, state: 'running', keeper: { userId: jordan.userId }, holder: { userId: alex.userId }, handedOver: { why: 'away' } },
      { lane: { name: 'Hearth' }, state: 'running', holder: { userId: sam.userId }, handedOver: null },
    ]);
    for (const result of now.results as Json[]) await end(result.run.id);
    await addTo(fernway, jordan);
  });

  it('runs at most maxLanesAtOnce lanes at once: the next starts when one ends', async () => {
    expect((await alex.agent.patch(`/v1/routines/${report.id}`).send({ limits: { maxLanesAtOnce: 1 } }).expect(200)).body.limits).toEqual({ maxLanesAtOnce: 1, maxRunsPerDay: 24, maxHelpers: 0 });
    const now = (await runNow(report.id).expect(202)).body as Json;
    expect(lanesOf(now)).toEqual([
      ['Fernway', 'running'],
      ['Hearth', 'queued'],
    ]);
    expect(now.results[1].run).toBeNull();
    await end(now.results[0].run.id);
    const next = await eventually(async () => {
      const row = await firing(report.id, now.id);
      return row.results[1].state === 'running' ? row : undefined;
    });
    await end(next.results[1].run.id);
    await alex.agent.patch(`/v1/routines/${report.id}`).send({ limits: { maxLanesAtOnce: 3 } }).expect(200);
  });

  it('skips only the lanes whose last run still goes, and skips the firing when every lane does', async () => {
    const first = (await runNow(report.id).expect(202)).body as Json;
    expect(lanesOf(first)).toEqual([
      ['Fernway', 'running'],
      ['Hearth', 'running'],
    ]);
    const busy = await runNow(report.id).expect(409);
    expect(busy.body.error.details).toMatchObject({ reason: 'still_running', firing: { status: 'skipped', reason: 'still_running' } });
    await end(first.results[0].run.id);
    const second = (await runNow(report.id).expect(202)).body as Json;
    expect(second.results).toMatchObject([
      { lane: { name: 'Fernway' }, state: 'running' },
      { lane: { name: 'Hearth' }, state: 'skipped', reason: 'still_running', error: "Hearth's run from an earlier firing is still going." },
    ]);
    await end(first.results[1].run.id);
    await end(second.results[0].run.id);
  });

  it('combines copies that differ only by their folder into one routine with lanes, pausing the copies', async () => {
    const copy = (folderTeam: Json, name: string, cron = '0 8 * * 5') =>
      made(alex, { name: `Weekly digest: ${name}`, folder: { teamId: folderTeam.id }, instruction: `Sum up ${name}'s week in /${name}/digests.`, triggers: weekly(cron) });
    const fernwayCopy = await copy(fernway, 'Fernway');
    const hearthCopy = await copy(hearth, 'Hearth');
    // Another time: not a copy of these.
    const coppervaleOther = await copy(coppervale, 'Coppervale', '0 8 * * 4');

    const groups = (await alex.agent.get(`/v1/workspaces/${ws}/routines/combinable`).expect(200)).body as Json[];
    expect(groups).toEqual([
      {
        name: 'Weekly digest',
        routineIds: [fernwayCopy.id, hearthCopy.id],
        lanes: [
          { routineId: fernwayCopy.id, name: 'Fernway', folder: { teamId: fernway.id, projectId: null, name: 'Fernway', path: '/Fernway' } },
          { routineId: hearthCopy.id, name: 'Hearth', folder: { teamId: hearth.id, projectId: null, name: 'Hearth', path: '/Hearth' } },
        ],
        instruction: "Sum up {{lane}}'s week in /{{lane}}/digests.",
      },
    ]);
    // Only one's own copies.
    expect((await sam.agent.get(`/v1/workspaces/${ws}/routines/combinable`).expect(200)).body).toEqual([]);
    await sam.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: [fernwayCopy.id, hearthCopy.id], folder: { teamId: studio.id } }).expect(403);
    const notCopies = await alex.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: [fernwayCopy.id, coppervaleOther.id], folder: { teamId: studio.id } }).expect(400);
    expect(notCopies.body.error.message).toBe("These routines aren't copies of each other: Weekly digest: Coppervale and Weekly digest: Fernway start at different times, besides their folders.");

    const combined = (await alex.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: [hearthCopy.id, fernwayCopy.id], folder: { teamId: studio.id } }).expect(201))
      .body as Json;
    expect(combined).toMatchObject({
      name: 'Weekly digest',
      folder: { teamId: studio.id, path: '/Studio' },
      owner: { userId: alex.userId },
      instruction: "Sum up {{lane}}'s week in /{{lane}}/digests.",
      action: { kind: 'task', title: '{{routine}}: {{lane}}, {{date}}' },
      triggers: [{ kind: 'schedule', cron: '0 8 * * 5', timeZone: 'UTC' }],
      lanes: [
        { name: 'Fernway', folder: { teamId: fernway.id } },
        { name: 'Hearth', folder: { teamId: hearth.id } },
      ],
      limits: { maxRunsPerDay: 48 },
      state: 'active',
      keeper: null,
    });
    // The copies stay, paused, saying where their lanes went.
    for (const copied of [fernwayCopy, hearthCopy]) {
      expect(await get(copied.id)).toMatchObject({ state: 'paused', pausedReason: 'combined', combinedInto: { id: combined.id, name: 'Weekly digest' } });
    }
    expect((await get(coppervaleOther.id)).combinedInto).toBeNull();
    expect((await alex.agent.get(`/v1/workspaces/${ws}/routines/combinable`).expect(200)).body).toEqual([]);
    await alex.agent.post(`/v1/routines/${combined.id}/pause`).expect(200);
  });

  it('keeps Plan first when copies are combined, also when only one of them had it', async () => {
    const copy = (folderTeam: Json, planFirst: boolean) =>
      made(alex, { name: `Invoices: ${folderTeam.name}`, folder: { teamId: folderTeam.id }, instruction: `Check ${folderTeam.name}'s invoices.`, planFirst, triggers: weekly('0 7 * * 2') });
    const combine = async (...copies: Json[]) =>
      (await alex.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: copies.map((one) => one.id), folder: { teamId: studio.id } }).expect(201)).body as Json;
    const cases: Array<[fernway: boolean, hearth: boolean, combined: boolean]> = [
      [true, true, true],
      [false, true, true],
      [false, false, false],
    ];
    for (const [first, second, planFirst] of cases) {
      const combined = await combine(await copy(fernway, first), await copy(hearth, second));
      expect(combined, JSON.stringify([first, second])).toMatchObject({ planFirst, state: 'active', lanes: [{ name: 'Fernway' }, { name: 'Hearth' }] });
      await alex.agent.delete(`/v1/routines/${combined.id}`).expect(204);
    }
  });

  it('combines nothing when a copy is changed at the same time', async () => {
    const copies: Json[] = [];
    for (const folderTeam of [fernway, hearth]) {
      copies.push(await made(alex, { name: `Stock: ${folderTeam.name}`, folder: { teamId: folderTeam.id }, instruction: `Count ${folderTeam.name}'s stock.`, mode: 'auto', triggers: weekly('0 7 * * 3') }));
    }
    const before = (await alex.agent.get(`/v1/workspaces/${ws}/routines`).expect(200)).body.length;
    // The combined routine is saved in this folder once the copies were read, and waits for its row.
    const answer = await savedMeanwhile(
      t,
      `SELECT 1 FROM teams WHERE id = '${studio.id}' FOR UPDATE`,
      (db) => db.query(`UPDATE routines SET mode = 'ask_before_changes', updated_at = now() WHERE id = $1`, [copies[1]!.id]),
      () => alex.agent.post(`/v1/workspaces/${ws}/routines/combine`).send({ routineIds: copies.map((one) => one.id), folder: { teamId: studio.id } }),
    );
    expect({ status: answer.status, message: answer.body.error?.message }).toEqual({ status: 409, message: "Stock: Hearth changed meanwhile, so it wasn't combined. Try again." });
    expect((await alex.agent.get(`/v1/workspaces/${ws}/routines`).expect(200)).body).toHaveLength(before);
    expect(await get(copies[0]!.id)).toMatchObject({ mode: 'auto', state: 'active', combinedInto: null });
    expect(await get(copies[1]!.id)).toMatchObject({ mode: 'ask_before_changes', state: 'active', combinedInto: null });
  });
});

/** A lane as the API shows it, as PATCH takes it back. */
function stripLane(lane: Json): Json {
  return {
    id: lane.id,
    name: lane.name,
    folder: { teamId: lane.folder.teamId },
    keeperId: lane.keeper?.userId ?? null,
    inputs: lane.inputs,
  };
}
