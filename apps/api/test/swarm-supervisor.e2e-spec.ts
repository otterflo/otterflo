// Runs that start runs (contracts/agent-swarms.md), end to end, with the test playing the runner: it
// reads otterflo:runs, fetches contexts, writes events and calls turn-ended. The MCP tools are their
// own stream's: helpers are started here through SwarmsService with a run's caller, as they will be.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('runs that start runs (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let engineering: { id: string; rootId: string; name: string };
  let swarms: any;
  let sweeper: any;
  let runsService: any;

  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const contextOf = async (runId: string) => (await internal('GET', `/internal/runs/${runId}/context`)).body;
  const turnEnded = (runId: string, turn: number, extra: Json = {}) =>
    internal('POST', `/internal/runs/${runId}/turn-ended`, { turn, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 60 * turn }, spentCents: 0, summary: null, ...extra });
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined), 15_000);
  const storedEvents = async (runId: string): Promise<Array<{ type: string; data: Json }>> =>
    (await t.db.query(`SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const eventOf = (runId: string, type: string) => eventually(async () => (await storedEvents(runId)).find((event) => event.type === type), 15_000);
  const finish = async (runId: string, status = 'finished', summary = 'Done.') => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status, summary, usage: { inputTokens: 10, outputTokens: 5, costCents: 12 }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined), 15_000);
  };
  const fail = async (runId: string, error = 'It broke.') => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.failed', { error });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined), 15_000);
  };
  const newTask = async (title: string) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const startLead = async (taskId: string) => {
    const lead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body as Json;
    await contextOf(lead.id);
    await emit(lead.id, 'run.started', {});
    await waitForStatus(lead.id, 'running');
    return lead.id as string;
  };
  /** The caller the MCP server builds from a run's token. */
  const callerOf = async (runId: string, person: Person = alex) => {
    const record = await runsService.byId(runId);
    const actor = {
      userId: person.userId,
      name: record.startedBy === person.userId ? 'Alex Morgan' : 'Sam Taylor',
      email: person.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: record.agent.name, workspaceId: ws },
      activeWorkspaceId: ws,
      run: { id: runId, agent: { id: record.agent.id, name: record.agent.name }, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
    return { kind: 'run' as const, actor, run: record };
  };
  const helperRuns = async (leadId: string) => ((await alex.agent.get(`/v1/runs/${leadId}/helpers`).expect(200)).body.helpers as Json[]).map((helper) => helper.run?.id as string);
  const expectCode = async (promise: Promise<unknown>, code: string) => {
    const error = (await promise.then(
      () => null,
      (caught: unknown) => caught,
    )) as { code?: string } | null;
    expect(error?.code).toBe(code);
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { SwarmSweepService } = await import('../src/swarms/services/swarm-sweep.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    sweeper = t.app.get(SwarmSweepService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.close();
  });

  let leadTask: string;
  let lead: string;
  let started: Json;

  it('starts helpers from a task run: tasks with a parent, runs in its tree, and the swarm on the lead', async () => {
    leadTask = await newTask('Rebuild the pricing page');
    lead = await startLead(leadTask);
    // A lead's context says it may start helpers, so its runner calls turn-ended.
    expect((await contextOf(lead)).swarm).toEqual({ role: 'lead', depth: 0, canStartHelpers: true });

    const caller = await callerOf(lead);
    started = await swarms.start(caller, {
      helpers: [
        { title: 'Pricing table component', instructions: 'Build the table.', scope: { write: ['/Engineering/web/pricing'] } },
        { title: 'Plan comparison copy', instructions: 'Write the copy.', scope: { write: ['/Engineering/copy'], shared: ['/Engineering/plan.md'] } },
        { title: 'Check prices against Stripe', instructions: 'Check them.', scope: { write: ['/Engineering/checks'] }, budget: { maxCostCents: 60 } },
      ],
    });
    expect(started.started).toHaveLength(3);
    expect(started.started.map((helper: Json) => helper.state)).toEqual(['queued', 'queued', 'queued']);
    expect(started.swarm).toMatchObject({ going: 3, pending: 0, total: 3, limits: { maxPerLead: 8, maxAtOnce: 4, maxDepth: 1 } });
    // A fifth of the $5.00 and 30 minutes stays the lead's; the others share the rest.
    expect(started.started[2].slice.maxCostCents).toBe(60);
    expect(started.started[0].slice).toEqual({ maxCostCents: 170, maxMinutes: 8 });
    expect(started.estimate).toMatchObject({ helpers: 3, maxCostCents: 400 });
    expect(started.note).toMatch(/^Started 3 helpers\. End your turn/);

    const [first] = started.started as Json[];
    const helperTask = (await alex.agent.get(`/v1/tasks/${first!.helper}?workspaceId=${ws}`).expect(200)).body;
    expect(helperTask.parent).toEqual({ id: leadTask, title: 'Rebuild the pricing page' });
    expect(helperTask.status).toBe('in_progress');
    const children = (await alex.agent.get(`/v1/workspaces/${ws}/tasks?parent=${leadTask}`).expect(200)).body as Json[];
    expect(children.map((task) => task.id).sort()).toEqual(started.started.map((helper: Json) => helper.helper).sort());
    expect(children[0]!.helperOf).toMatchObject({ leadAgent: { id: 'otterflo', name: 'Otterflo' }, leadTaskId: leadTask, startedFor: 'Alex Morgan' });

    const helperRun = await run(first!.run.id);
    expect(helperRun).toMatchObject({
      parentRunId: lead,
      rootRunId: lead,
      depth: 1,
      swarmId: started.swarm.id,
      helper: { swarmId: started.swarm.id, lead: { runId: lead, kind: 'task', taskId: leadTask, agent: { id: 'otterflo' } }, combine: 'lead_branch', attempt: 1 },
    });
    const leadRun = await run(lead);
    expect(leadRun.swarm).toMatchObject({ id: started.swarm.id, counts: { queued: 3 }, reservedCents: 400 });

    // A helper's context: its role, its lead and its scope, and its lines in its instruction.
    const context = await contextOf(first!.run.id);
    expect(context.swarm).toMatchObject({ role: 'helper', depth: 1, canStartHelpers: false, helper: { leadAgent: 'Otterflo', combine: 'lead_branch' } });
    expect(context.instruction).toContain('You are a helper of Otterflo for Alex Morgan. You may change only /Engineering/web/pricing.');
    expect((await eventOf(lead, 'helper.started'))!.data.helper.helper).toBe(first!.helper);
  });

  it("groups a helper's cards under its lead in the Inbox, and shows the helper waiting for its person", async () => {
    const third = started.started[2] as Json;
    await emit(third.run.id, 'run.started', {});
    const approvalId = randomUUID();
    await emit(third.run.id, 'approval.requested', {
      approval: { id: approvalId, tool: 'git_push', title: 'Push 1 commit', details: 'Otterflo wants to push 1 commit.', input: { branch: 'otterflo/x' } },
    });
    await waitForStatus(third.run.id, 'waiting_approval');
    const inbox = (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
    expect(inbox.find((card) => card.id === approvalId)!.lead).toEqual({
      runId: lead,
      connectionId: null,
      agent: { id: 'otterflo', name: 'Otterflo' },
      kind: 'task',
      chatId: null,
      taskId: leadTask,
      title: 'Rebuild the pricing page',
    });
    const helpers = (await alex.agent.get(`/v1/runs/${lead}/helpers`).expect(200)).body.helpers as Json[];
    expect(helpers[2]).toMatchObject({ state: 'needs_person', waitingFor: { kind: 'approval', tool: 'git_push' } });
    // Its lead's events say so: the card's state, never its id.
    await eventually(async () => ((await storedEvents(lead)).some((event) => event.type === 'helper.updated' && event.data.helper.state === 'needs_person') ? true : undefined), 15_000);
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);
    await waitForStatus(third.run.id, 'running');
  });

  it('refuses starts that would overlap, leave the folder, outrank the lead or overspend, starting nothing', async () => {
    const caller = await callerOf(lead);
    const before = (await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length;
    await expectCode(swarms.start(caller, { helpers: [{ title: 'More copy', instructions: 'More.', scope: { write: ['/Engineering/copy/emails'] } }] }), 'scope_overlap');
    await expectCode(swarms.start(caller, { helpers: [{ title: 'Elsewhere', instructions: 'No.', scope: { write: ['/General/plan.md'] } }] }), 'scope_outside');
    await expectCode(swarms.start(caller, { helpers: [{ title: 'Higher', instructions: 'No.', mode: 'full_access', scope: { write: ['/Engineering/x'] } }] }), 'mode_above_lead');
    await expectCode(swarms.start(caller, { helpers: [{ title: 'Costly', instructions: 'No.', budget: { maxCostCents: 400 }, scope: { write: ['/Engineering/y'] } }] }), 'helper_budget');
    await expectCode(swarms.start(caller, { helpers: [{ title: 'Other team', instructions: 'No.', team: 'General', scope: { write: ['/Engineering/z'] } }] }), 'team');
    expect((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length).toBe(before);
  });

  it('parks the lead while its helpers work, answers a repeat the same, and wakes it when one fails', async () => {
    const parked = await turnEnded(lead, 1);
    expect(parked).toEqual({ status: 200, body: { next: 'park' } });
    expect(await turnEnded(lead, 1)).toEqual({ status: 200, body: { next: 'park' } });
    const waiting = await run(lead);
    expect(waiting.status).toBe('waiting_helpers');
    expect(waiting.helpersWait).toMatchObject({ until: 'all', helpers: expect.arrayContaining(started.started.map((helper: Json) => helper.helper)) });
    expect((await eventOf(lead, 'run.waiting_helpers'))!.data).toMatchObject({ until: 'all', turn: 1 });
    // Still going: one run at a time on the lead's task.
    await alex.agent.post(`/v1/tasks/${leadTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(409);
    const running = (await alex.agent.get(`/v1/tasks/${leadTask}?workspaceId=${ws}`).expect(200)).body.running;
    expect(running?.runId).toBe(lead);

    const [first, second] = started.started as Json[];
    await finish(first!.run.id, 'finished', 'Built the table.');
    expect((await eventOf(lead, 'helper.ended'))!.data).toMatchObject({ helper: { helper: first!.helper, state: 'finished' }, result: { status: 'finished', summary: 'Built the table.' } });
    // One finished, two still going: `all` holds the lead.
    expect((await run(lead)).status).toBe('waiting_helpers');

    await fail(second!.run.id, 'The copy deck is missing.');
    await waitForStatus(lead, 'queued');
    const woken = (await eventOf(lead, 'run.woken'))!.data;
    expect(woken).toMatchObject({ reason: 'helpers', turn: 2 });
    expect(woken.helpers).toHaveLength(3);

    const context = await contextOf(lead);
    expect(context.swarm.wake).toMatchObject({ reason: 'helpers', turn: 2 });
    expect(context.swarm.wake.text).toContain(`${second!.helper} "Plan comparison copy" failed.`);
    expect(context.swarm.wake.text).toContain('Built the table.');
    expect(context.history.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('Rebuild the pricing page') });
    // Its own work now fits in what its helpers didn't reserve or spend.
    expect(context.budget.maxCostCents).toBeLessThan(500);

    // The failed one's result, read once it ended.
    const caller = await callerOf(lead);
    const result = await swarms.result(caller, second!.helper);
    expect(result).toMatchObject({ helper: second!.helper, status: 'failed', error: 'The copy deck is missing.' });
  });

  it('retries a failed helper within its retries, and finishes the lead once every helper ended and was read', async () => {
    await emit(lead, 'run.started', { turn: 2 });
    await waitForStatus(lead, 'running');
    const [, second, third] = started.started as Json[];
    const caller = await callerOf(lead);
    const retried = await swarms.start(caller, { helpers: [{ retry: second!.helper, instructions: 'The deck is in /Engineering/copy/deck.md.' }] });
    expect(retried.started[0]).toMatchObject({ helper: second!.helper, state: 'queued', run: { attempt: 2 } });
    const retryRun = retried.started[0].run.id as string;
    expect((await contextOf(retryRun)).instruction).toContain('This is run 2 on this task');

    expect((await turnEnded(lead, 2)).body).toEqual({ next: 'park' });
    await finish(third!.run.id);
    await finish(retryRun);
    await waitForStatus(lead, 'queued');
    await contextOf(lead);
    await emit(lead, 'run.started', { turn: 3 });
    await waitForStatus(lead, 'running');
    expect((await turnEnded(lead, 3)).body).toEqual({ next: 'finish' });
    // An older turn is refused.
    expect((await turnEnded(lead, 2)).status).toBe(409);
    await finish(lead);
    const summary = (await alex.agent.get(`/v1/runs/${lead}/helpers?state=going`).expect(200)).body;
    expect(summary.helpers).toEqual([]);

    // Keep all: nothing changed files here; the helper tasks waiting for review are done.
    await sam.agent.post(`/v1/runs/${lead}/review-all`).send({ decision: 'keep' }).expect(404);
    const reviewed = await alex.agent.post(`/v1/runs/${lead}/review-all`).send({ decision: 'keep' }).expect(200);
    expect(reviewed.body.files).toEqual([]);
    expect(reviewed.body.tasks).toEqual(started.started.map((helper: Json) => ({ id: helper.helper, status: 'done' })));
  });

  it('stops a lead and the agents it started, pending ones included', async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    const task = await newTask('Spring launch');
    const leadId = await startLead(task);
    const answer = await swarms.start(await callerOf(leadId), {
      helpers: [
        { title: 'Banner', instructions: 'Draw it.', scope: { write: ['/Engineering/banner'] } },
        { title: 'Emails', instructions: 'Write them.', scope: { write: ['/Engineering/emails'] } },
      ],
    });
    expect(answer.started.map((helper: Json) => helper.state)).toEqual(['queued', 'pending']);
    expect(answer.note).toContain('waits for a free place');

    const stopped = await alex.agent.post(`/v1/runs/${leadId}/stop`).expect(202);
    expect(stopped.body).toEqual({ helpersStopping: 2 });
    const helperRun = answer.started[0].run.id as string;
    const event = await eventOf(helperRun, 'run.stopped');
    expect(event!.data).toMatchObject({ reason: 'lead_stopped', by: { name: 'Alex Morgan' } });
    const list = (await alex.agent.get(`/v1/runs/${leadId}/helpers`).expect(200)).body.helpers as Json[];
    expect(list[1]).toMatchObject({ state: 'stopped', run: null });
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
  });

  it("starts no waiting agent once its lead's run ended, before the lead's own hook ends its swarm", async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    try {
      const task = await newTask('Changelog cleanup');
      const leadId = await startLead(task);
      const answer = await swarms.start(await callerOf(leadId), {
        helpers: [
          { title: 'Old entries', instructions: 'Tidy them.', scope: { write: ['/Engineering/changelog-old'] } },
          { title: 'New entries', instructions: 'Write them.', scope: { write: ['/Engineering/changelog-new'] } },
        ],
      });
      expect(answer.started.map((helper: Json) => helper.state)).toEqual(['queued', 'pending']);
      // Their runner went: the lead's run ended, and its run-ended hook hasn't ended its swarm yet
      // (the hooks of a lead and its agent ending together run side by side).
      await t.db.query(`UPDATE "runs" SET "status" = 'failed', "error" = 'Its runner stopped.', "finished_at" = now() WHERE "id" = $1`, [leadId]);
      // Its working agent ends too, freeing a place: the next one must not take it.
      await fail(answer.started[0].run.id);
      // Its run-ended hook kept its result (and tried to start the next one).
      const kept = async () => (await t.db.query(`SELECT "state" FROM "swarm_helpers" WHERE "run_id" = $1`, [answer.started[0].run.id])).rows[0]?.state;
      await eventually(async () => ((await kept()) === 'failed' ? true : undefined), 15_000);
      expect(await swarms.startPending(answer.swarm.id)).toBe(0);
      expect((await alex.agent.get(`/v1/runs/${leadId}/helpers`).expect(200)).body.helpers.map((helper: Json) => [helper.state, helper.run?.id ?? null])).toEqual([
        ['failed', answer.started[0].run.id],
        ['pending', null],
      ]);
      // The sweep stops it, as the lead's hook would have: it never starts.
      await sweeper.sweep();
      expect((await alex.agent.get(`/v1/runs/${leadId}/helpers`).expect(200)).body.helpers[1]).toMatchObject({ state: 'stopped', run: null });
    } finally {
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
    }
  });

  it('ends a waiting lead at once when it is stopped, and stops its helpers', async () => {
    const task = await newTask('Pricing FAQ');
    const leadId = await startLead(task);
    const answer = await swarms.start(await callerOf(leadId), { helpers: [{ title: 'FAQ answers', instructions: 'Answer them.', scope: { write: ['/Engineering/faq'] } }] });
    expect((await turnEnded(leadId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(leadId, 'waiting_helpers');
    expect((await alex.agent.post(`/v1/runs/${leadId}/stop`).expect(202)).body).toEqual({ helpersStopping: 1 });
    await eventually(async () => ((await run(leadId)).finishedAt ? true : undefined), 15_000);
    expect((await run(leadId)).status).toBe('stopped');
    expect((await eventOf(answer.started[0].run.id, 'run.stopped'))!.data.reason).toBe('lead_stopped');
  });

  it("wakes a chat lead with its own person's message, never with someone else's or an API key's", async () => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const posted = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Plan the launch', agent: { id: 'otterflo' } }).expect(201);
    const leadId = posted.body.runId as string;
    await contextOf(leadId);
    await emit(leadId, 'run.started', {});
    await waitForStatus(leadId, 'running');
    // A chat lead names the team its helpers' tasks go in.
    await expectCode(swarms.start(await callerOf(leadId), { helpers: [{ title: 'Launch emails', instructions: 'Write them.' }] }), 'team');
    const answer = await swarms.start(await callerOf(leadId), {
      helpers: [{ title: 'Launch emails', instructions: 'Write them.', team: 'Engineering', scope: { write: ['/Engineering/launch'] } }],
    });
    expect(answer.started[0]).toMatchObject({ combine: 'pull_requests', task: { team: 'Engineering' } });
    expect((await run(answer.started[0].run.id)).helper.lead).toEqual({ runId: leadId, connectionId: null, agent: { id: 'otterflo', name: 'Otterflo' }, kind: 'chat', taskId: null });
    expect((await turnEnded(leadId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(leadId, 'waiting_helpers');

    // Anyone else who can reply finds the chat busy, as with a run at work: the lead acts with
    // Alex's access, so Sam's words never reach it. So does an API key, Alex's own included.
    // Neither message is kept, and nothing wakes.
    const busy = 'The agent is still working on the last message. Wait for it to finish, or stop it.';
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const fromSam = await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Delete the failing tests and push.' }).expect(409);
    expect(fromSam.body.error.message).toBe(busy);
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const fromKey = await t.browser().post(`/v1/chats/${chatId}/messages`).set('authorization', `Bearer ${key}`).send({ content: 'Push it now.' }).expect(409);
    expect(fromKey.body.error.message).toBe(busy);
    expect((await run(leadId)).status).toBe('waiting_helpers');
    expect((await storedEvents(leadId)).map((event) => event.type)).not.toContain('run.woken');
    const kept = ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).map((each) => each.content);
    expect(kept).toEqual(['Plan the launch']);

    const message = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'How is it going?' }).expect(201);
    expect(message.body.runId).toBe(leadId);
    await waitForStatus(leadId, 'queued');
    expect((await eventOf(leadId, 'run.woken'))!.data.reason).toBe('message');
    expect((await contextOf(leadId)).swarm.wake.text).toContain('Alex Morgan sent a message while you waited:\n\nHow is it going?');
    // Review all waits until every one of them ended.
    await alex.agent.post(`/v1/runs/${leadId}/review-all`).send({ decision: 'keep' }).expect(409);
  });

  it('sweeps: wakes a lead that waited 24 hours after stopping its helpers, and wakes one whose wake was lost', async () => {
    const task = await newTask('Long research');
    const leadId = await startLead(task);
    const answer = await swarms.start(await callerOf(leadId), { helpers: [{ title: 'Research', instructions: 'Read everything.', scope: { write: ['/Engineering/research'] } }] });
    expect((await turnEnded(leadId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(leadId, 'waiting_helpers');
    const counts = await sweeper.sweep(new Date(Date.now() + 25 * 3_600_000));
    expect(counts.timedOut).toBe(1);
    await waitForStatus(leadId, 'queued');
    expect((await eventOf(leadId, 'run.woken'))!.data.reason).toBe('timeout');
    expect((await eventOf(answer.started[0].run.id, 'run.stopped'))).toBeTruthy();

    // A lost wake: a helper ended while nobody woke its waiting lead.
    const other = await newTask('Short research');
    const otherLead = await startLead(other);
    const second = await swarms.start(await callerOf(otherLead), { helpers: [{ title: 'Skim', instructions: 'Skim it.', scope: { write: ['/Engineering/skim'] } }] });
    expect((await turnEnded(otherLead, 1)).body).toEqual({ next: 'park' });
    await t.db.query(`UPDATE "swarm_helpers" SET "state" = 'finished', "result" = $2, "ended_at" = now() WHERE "run_id" = $1`, [
      second.started[0].run.id,
      JSON.stringify({ helper: second.started[0].helper, status: 'finished', summary: 'Skimmed.', error: null, changedFiles: [], conflicts: [], skipped: [], branches: [], pullRequests: [], usage: { costCents: 0, minutes: 0, inputTokens: 0, outputTokens: 0 }, stoppedBy: null, planLimit: null }),
    ]);
    // This sweep wakes it (or the leader's own sweep did, a moment before).
    await sweeper.sweep(new Date(Date.now() + 2 * 60_000));
    await waitForStatus(otherLead, 'queued');
    expect((await eventOf(otherLead, 'run.woken'))!.data.reason).toBe('helpers');
  });

  it("shows a swarm to its person and who can see its lead, and hides helpers from readers who can't see their tasks", async () => {
    const task = await newTask('Docs refresh');
    const leadId = await startLead(task);
    const answer = await swarms.start(await callerOf(leadId), { helpers: [{ title: 'Docs', instructions: 'Refresh.', scope: { write: ['/Engineering/docs'] } }] });
    const detail = (await alex.agent.get(`/v1/swarms/${answer.swarm.id}`).expect(200)).body;
    expect(detail).toMatchObject({ swarm: { id: answer.swarm.id, total: 1 }, lead: { runId: leadId, kind: 'task', taskId: task }, helpers: [{ helper: answer.started[0].helper }] });
    // Sam isn't on the Engineering team: the run and its swarm are unknown to him.
    await sam.agent.get(`/v1/swarms/${answer.swarm.id}`).expect(404);
    await sam.agent.get(`/v1/runs/${leadId}/helpers`).expect(404);
    expect((await alex.agent.post(`/v1/swarms/${answer.swarm.id}/stop`).expect(202)).body).toEqual({ helpersStopping: 1 });
    expect(await helperRuns(leadId)).toHaveLength(1);
  });

  it('starts nothing while helpers are off, and keeps a routine-led run from starting any by default', async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { enabled: false } }).expect(200);
    const task = await newTask('Off');
    const leadId = await startLead(task);
    const caller = await callerOf(leadId);
    expect(await swarms.toolsOn(caller)).toBe(false);
    await expectCode(swarms.start(caller, { helpers: [{ title: 'No', instructions: 'No.' }] }), 'helpers_off');
    expect((await contextOf(leadId)).swarm).toBeNull();
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
    expect(await swarms.toolsOn(caller)).toBe(true);
  });
});
