// The runs at work a person can open (`GET /v1/workspaces/:id/runs/active`, the web app's
// Running list): their own, their chats' (shared ones included) and their teams' task runs,
// never a run they couldn't open, with what each waits for from them, its newest step, where it
// runs and whether they may stop it. The test plays the runner through Redis.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const FIX_PATH = '/Marketing/Tasks/MKT-2 Plan the webinar.md';

describe('the runs at work a person can open (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let casey: Person;
  let robin: Person;
  let ws: string;
  let marketing: Json;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const runOf = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await runOf(runId)).status === status ? true : undefined));
  const active = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[];
  const entry = async (person: Person, runId: string) => (await active(person)).find((item) => item.id === runId);
  const ids = async (person: Person) => (await active(person)).map((item) => item.id as string);

  /** A chat (shared with `share`, if given) and a run of the built-in agent in it, for `person`. */
  const chatRun = async (person: Person, content: string, share?: Array<[Person, 'view' | 'reply']>) => {
    const chatId = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    if (share) {
      await person.agent
        .put(`/v1/chats/${chatId}/members`)
        .send({ people: share.map(([who, access]) => ({ userId: who.userId, access })) })
        .expect(200);
    }
    const runId = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    return { chatId, runId };
  };

  /** Saves a new version of a file by hand, as Alex, and waits for the task index to read it. */
  const saveByHand = async (path: string, text: string) => {
    const node = [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path)!;
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${node.id}/content?baseVersion=${node.versions.at(-1)!.version}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: text,
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const version = ((await res.json()) as Json).version.version as number;
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT version FROM task_index WHERE node_id = $1`, [node.id]);
      return rows[0]?.version === version ? true : undefined;
    });
  };

  let alexChat: { chatId: string; runId: string };
  let sharedChat: { chatId: string; runId: string };
  let samChat: { chatId: string; runId: string };
  let taskRun: string;
  let fixRun: string;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    const join = async (person: Person) => {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
      return person;
    };
    // Sam is in Marketing; Casey is a member outside it; Robin isn't in the workspace.
    sam = await join(await t.signUp('Sam Taylor'));
    casey = await join(await t.signUp('Casey Carter'));
    robin = await t.signUp('Robin Carter');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    // A fix runs on the workspace's fast model: a provider that is only named (no model is called).
    await alex.agent
      .post(`/v1/workspaces/${ws}/model-providers`)
      .send({ provider: 'openai-compatible', label: 'Scripted', baseUrl: 'http://127.0.0.1:9999/v1', models: ['scripted-model'] })
      .expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft launch emails' }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the webinar' }).expect(201);

    alexChat = await chatRun(alex, 'Write the launch plan\nwith three emails');
    sharedChat = await chatRun(alex, 'Summarize the spring campaign', [[sam, 'view']]);
    await alex.agent.patch(`/v1/chats/${sharedChat.chatId}`).send({ title: 'Spring campaign' }).expect(200);
    samChat = await chatRun(sam, 'Plan my week');
    taskRun = (await alex.agent.post(`/v1/tasks/MKT-1/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await saveByHand(FIX_PATH, '---\nid: MKT-2\ntitle: Plan the webinar\nstatus: doing!\n---\n');
    fixRun = (await alex.agent.post(`/v1/workspaces/${ws}/fixes`).send({ path: FIX_PATH }).expect(201)).body.runId as string;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("lists a person's own runs of every kind, each with what it is, what it opens, where it runs and what it cost", async () => {
    const mine = await active(alex);
    // Newest first.
    expect(mine.map((item) => item.id)).toEqual([fixRun, taskRun, sharedChat.runId, alexChat.runId]);
    expect(mine.find((item) => item.id === alexChat.runId)).toEqual({
      id: alexChat.runId,
      kind: 'chat',
      title: 'Write the launch plan',
      target: { chatId: alexChat.chatId },
      status: 'queued',
      waiting: null,
      currentStep: null,
      place: { kind: 'cloud', name: 'Otterflo cloud' },
      startedAt: expect.any(String),
      costUsd: 0,
      agent: { id: 'otterflo', name: 'Otterflo' },
      startedBy: { userId: alex.userId, name: 'Alex Morgan' },
      canStop: true,
      // It started no agents (contracts/agent-runs.md, "Endpoints").
      helpers: null,
    });
    expect(mine.find((item) => item.id === sharedChat.runId)).toMatchObject({ kind: 'chat', title: 'Spring campaign', target: { chatId: sharedChat.chatId } });
    expect(mine.find((item) => item.id === taskRun)).toMatchObject({ kind: 'task', title: 'Draft launch emails', target: { taskId: 'MKT-1' }, canStop: true });
    expect(mine.find((item) => item.id === fixRun)).toMatchObject({
      kind: 'fix',
      title: 'Fixing MKT-2 Plan the webinar.md',
      target: { path: FIX_PATH },
      canStop: true,
    });
    // A fix run says which file it fixes; other runs have no path.
    expect((await runOf(fixRun)).path).toBe(FIX_PATH);
    expect((await runOf(alexChat.runId)).path).toBeNull();
  });

  it("shows a member their chats, chats shared with them and their team's task runs, and never a run they couldn't open", async () => {
    const seen = await active(sam);
    expect(seen.map((item) => item.id).sort()).toEqual([samChat.runId, sharedChat.runId, taskRun].sort());
    // Shared with him to read: he sees it, as Alex's, but can't stop it.
    expect(seen.find((item) => item.id === sharedChat.runId)).toMatchObject({ startedBy: { userId: alex.userId, name: 'Alex Morgan' }, canStop: false });
    expect(seen.find((item) => item.id === taskRun)).toMatchObject({ title: 'Draft launch emails', canStop: false });
    expect(seen.find((item) => item.id === samChat.runId)).toMatchObject({ title: 'Plan my week', canStop: true });
    // Each of those he can open; Alex's private chat run and her fix run don't exist for him.
    for (const runId of [samChat.runId, sharedChat.runId, taskRun]) await runOf(runId, sam);
    await sam.agent.get(`/v1/runs/${alexChat.runId}`).expect(404);
    await sam.agent.get(`/v1/runs/${fixRun}`).expect(404);

    // Casey isn't in Marketing, and nothing is shared with him.
    expect(await active(casey)).toEqual([]);
    // Alex owns the workspace, but Sam's private chat isn't hers to open.
    expect(await ids(alex)).not.toContain(samChat.runId);
    // Someone outside the workspace gets nothing.
    await robin.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(404);
  });

  it('says a run waits for a person only when its card asks them', async () => {
    await emit(taskRun, 'run.started');
    await emit(taskRun, 'approval.requested', {
      approval: { id: randomUUID(), tool: 'write_file', title: 'Save banner.md', details: 'Otterflo wants to save /Marketing/banner.md.', input: {} },
    });
    await waitForStatus(taskRun, 'waiting_approval');
    expect(await entry(alex, taskRun)).toMatchObject({ status: 'waiting_approval', waiting: { kind: 'approval', label: 'Save banner.md' } });
    // Sam sees the same run wait, but not for him.
    expect(await entry(sam, taskRun)).toMatchObject({ status: 'waiting_approval', waiting: null });
  });

  it("gives the newest step's line to the run's person and its task's team, never a shared chat's to its readers", async () => {
    const step = (runId: string, title: string) =>
      emit(runId, 'step.started', { stepId: randomUUID(), tool: { name: 'read_file', server: 'otterflo' }, title });
    await emit(alexChat.runId, 'run.started');
    await step(alexChat.runId, 'Read brief.md');
    await step(alexChat.runId, 'Read Q4 roadmap.md');
    await emit(sharedChat.runId, 'run.started');
    await step(sharedChat.runId, 'Read campaign.md');
    await step(taskRun, 'Read the brief');

    await eventually(async () => ((await entry(alex, alexChat.runId))?.currentStep === 'Reading Q4 roadmap.md' ? true : undefined));
    expect(await entry(alex, alexChat.runId)).toMatchObject({ status: 'running', currentStep: 'Reading Q4 roadmap.md' });
    await eventually(async () => ((await entry(alex, sharedChat.runId))?.currentStep === 'Reading campaign.md' ? true : undefined));
    // Sam reads the shared chat's steps through its events, as his access shows them.
    expect(await entry(sam, sharedChat.runId)).toMatchObject({ status: 'running', currentStep: null });
    await eventually(async () => ((await entry(sam, taskRun))?.currentStep === 'Reading the brief' ? true : undefined));
  });

  it('drops a run once it ends', async () => {
    await emit(alexChat.runId, 'run.finished', { status: 'finished', summary: 'Wrote the plan.', usage: ZERO, changedFiles: [] });
    await waitForStatus(alexChat.runId, 'finished');
    expect(await ids(alex)).not.toContain(alexChat.runId);
    // A queued run its person stops ends at once.
    await sam.agent.post(`/v1/runs/${samChat.runId}/stop`).expect(202);
    await eventually(async () => ((await ids(sam)).includes(samChat.runId) ? undefined : true));
    expect((await ids(sam)).sort()).toEqual([sharedChat.runId, taskRun].sort());
  });
});
