// Words for a task's agent, end to end (contracts/tasks-api.md, "Words for the agent"): a start takes
// what the person asks for now, kept as their comment on the task and told to the agent after the
// task's own instruction, in one go. No comment without a run, no run without the words, and a run
// that goes on for another one hears them too, with no second comment.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { unavailable } from '../src/common/lib/errors.js';
import { RunStreamsService } from '../src/runs/services/run-streams.service.js';
import { TasksService } from '../src/tasks/services/tasks.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const NOTE = 'Make it shorter.\n\n- three emails, not five\n- no emoji';
/** What the agent reads before the words, with whose they are. */
const asks = (who: string) => `${who} asks for this now. Where the task was worked on before, change what is there instead of starting over:`;

describe("words for a task's agent (e2e)", () => {
  let t: TestApp;
  let ws: string;
  let marketing: Json;
  /** Owner. */
  let alex: Person;
  /** Members of Marketing. */
  let casey: Person;
  let riley: Person;
  /** A member who isn't in Marketing. */
  let sam: Person;
  const clients: Client[] = [];

  const join = async (name: string, ...teams: Json[]): Promise<Person> => {
    const person = await t.signUp(name);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    for (const team of teams) await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
    return person;
  };
  const newTask = async (title: string, description = '') =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title, ...(description ? { description } : {}) }).expect(201)).body.id as string;
  const start = (person: Person, taskId: string, body: Json = {}) => person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', ...body });
  const task = async (taskId: string, person: Person = alex) => (await person.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body as Json;
  const activity = async (taskId: string, person: Person = alex) => (await person.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
  /** The task's comments, oldest first: who wrote each, and what. */
  const comments = async (taskId: string) => (await activity(taskId)).filter((item) => item.type === 'comment').map((item) => [item.by.name, item.comment.content] as [string, string]);
  /** The task's runs, oldest first. */
  const runsOf = async (taskId: string) => (await t.db.query(`SELECT id, status, started_by FROM runs WHERE workspace_id = $1 AND task_id = $2 ORDER BY created_at`, [ws, taskId])).rows as Json[];
  /** What the run was made to do, and what its agent is asked, as its runner reads it. */
  const instruction = async (runId: string) => (await t.db.query(`SELECT instruction FROM runs WHERE id = $1`, [runId])).rows[0].instruction as string;
  const asked = async (runId: string) =>
    ((await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json).instruction as string;
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const statusOf = async (runId: string) => (await t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0].status as string;
  /** The run ends, and its task is back with its person. */
  const end = async (runId: string, taskId: string, type: 'finished' | 'failed' = 'finished') => {
    if (type === 'finished') await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    else await emit(runId, 'run.failed', { error: 'The model provider is down.', usage: ZERO });
    await eventually(async () => ((await statusOf(runId)) === type ? true : undefined));
    await eventually(async () => ((await task(taskId)).assignee?.type === 'user' ? true : undefined));
  };
  /** The run at work, with its agent's tools. */
  const atWork = async (runId: string): Promise<Client> => {
    await emit(runId, 'run.started');
    await eventually(async () => ((await statusOf(runId)) === 'running' ? true : undefined));
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  const tool = async (client: Client, name: string, args: Json): Promise<Json> => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    casey = await join('Casey Reed', marketing);
    riley = await join('Riley Moore', marketing);
    sam = await join('Sam Taylor');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it('starts a finished task again with the words: told after the task, and kept as their comment', async () => {
    const taskId = await newTask('Draft launch emails', 'Five emails, one a day.');
    const first = (await start(casey, taskId).expect(201)).body as Json;
    const plain = await instruction(first.id);
    expect(plain).toMatch(new RegExp(`^Work on the task ${taskId}: Draft launch emails\n\nFive emails, one a day\\.\n\n`));
    expect(plain).not.toContain('asks for this now');
    expect(await comments(taskId)).toEqual([]);
    await end(first.id, taskId);
    expect(await task(taskId)).toMatchObject({ status: 'in_review', assignee: { id: casey.userId } });

    const again = (await start(casey, taskId, { note: `  ${NOTE}\n` }).expect(201)).body as Json;
    expect(again).toMatchObject({ kind: 'task', taskId, status: 'queued', startedBy: { userId: casey.userId } });
    expect(await instruction(again.id)).toBe(`${plain}\n\n${asks('Casey Reed')}\n\n${NOTE}`);
    expect(await asked(again.id)).toContain(`${plain}\n\n${asks('Casey Reed')}\n\n${NOTE}`);
    expect(await task(taskId)).toMatchObject({ status: 'in_progress', running: { runId: again.id }, assignee: { type: 'agent', id: 'otterflo' } });
    // The comment is Casey's own, right before the run it started, for everyone who opens the task.
    const items = await activity(taskId, riley);
    const at = items.findIndex((item) => item.type === 'comment');
    expect(items[at]).toMatchObject({ by: { userId: casey.userId, name: 'Casey Reed', agent: null, runId: null }, comment: { taskId, content: NOTE } });
    expect(items[at + 1]).toMatchObject({ type: 'run', run: { id: again.id } });
    expect(items.filter((item) => item.type === 'comment')).toHaveLength(1);
    // Search finds it, as any comment.
    await eventually(async () => {
      const { results } = (await casey.agent.get(`/v1/workspaces/${ws}/search?q=emoji`).expect(200)).body as { results: Json[] };
      return results.some((found) => found.taskId === taskId && found.matchedIn === 'comment') ? true : undefined;
    });
    // The agent reads it on the task as well.
    const agent = await atWork(again.id);
    expect((await tool(agent, 'get_task', { id: taskId })).recentActivity).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'comment', by: 'Casey Reed', text: expect.stringContaining(NOTE) })]),
    );
    await end(again.id, taskId);
    expect((await task(taskId)).status).toBe('in_review');
  });

  it('saves nothing while a run is at work, and one comment for one of two starts at once', async () => {
    const taskId = await newTask('Plan the webinar');
    const [one, two] = await Promise.all([start(casey, taskId, { note: 'Thirty minutes, not sixty.' }), start(riley, taskId, { note: 'Add a poll.' })]);
    const [won, lost] = one.status === 201 ? [one, two] : [two, one];
    expect([won.status, lost.status]).toEqual([201, 409]);
    expect(lost.body.error).toMatchObject({ code: 'conflict', runId: won.body.id });
    const said = await comments(taskId);
    expect(said).toEqual([won === one ? ['Casey Reed', 'Thirty minutes, not sixty.'] : ['Riley Moore', 'Add a poll.']]);
    expect(await asked(won.body.id)).toContain(said[0]![1]);

    // At work, it takes no new words here: they go to the run itself.
    await atWork(won.body.id);
    expect((await start(casey, taskId, { note: 'And invite Dana.' }).expect(409)).body.error).toMatchObject({ code: 'conflict', runId: won.body.id });
    expect(await comments(taskId)).toEqual(said);
    expect(await runsOf(taskId)).toHaveLength(1);
    expect(await asked(won.body.id)).not.toContain('invite Dana');
  });

  it('takes 1 to 4,000 characters, and starts nothing for anything else', async () => {
    const taskId = await newTask('Write the FAQ');
    for (const note of ['', ' \n\t ', '\u0000', 'x'.repeat(4_001), 7, ['Shorter'], { text: 'Shorter' }]) {
      expect((await start(casey, taskId, { note }).expect(400)).body.error.code, JSON.stringify(note)).toBe('invalid');
    }
    expect(await runsOf(taskId)).toEqual([]);
    expect(await comments(taskId)).toEqual([]);
    expect((await task(taskId)).status).toBe('todo');
    // No words is a plain start; characters nobody can read are dropped.
    const plain = (await start(casey, taskId, { note: null }).expect(201)).body as Json;
    expect(await comments(taskId)).toEqual([]);
    await end(plain.id, taskId);
    const long = `Shorter\u0000 ${'y'.repeat(3_991)}`;
    const run = (await start(casey, taskId, { note: long }).expect(201)).body as Json;
    expect(await comments(taskId)).toEqual([['Casey Reed', long.replace('\u0000', '')]]);
    expect(await asked(run.id)).toContain(`\n\n${long.replace('\u0000', '')}`);
  });

  it("saves nothing for someone who can't open the task", async () => {
    const taskId = await newTask('Price the bundle');
    const outsider = await t.signUp('Drew Ellis');
    const missing = (await start(sam, 'MAR-999', { note: 'Hello' }).expect(404)).body.error;
    expect((await start(sam, taskId, { note: 'Hello' }).expect(404)).body.error).toEqual({ ...missing, message: missing.message.replace('MAR-999', taskId) });
    expect([403, 404]).toContain((await start(outsider, taskId, { note: 'Hello' })).status);
    expect(await comments(taskId)).toEqual([]);
    expect(await runsOf(taskId)).toEqual([]);
  });

  it("saves nothing when the run can't start, and one comment when it then does", async () => {
    const taskId = await newTask('Cut the trailer');
    // Its file can't be saved: the run is taken back, and the words with it.
    const moving = vi.spyOn(t.app.get(TasksService), 'setStatusAs').mockRejectedValueOnce(unavailable('Files are unavailable.'));
    await start(casey, taskId, { note: 'Under a minute.' }).expect(503);
    expect(moving).toHaveBeenCalledTimes(1);
    expect(await runsOf(taskId)).toEqual([]);
    expect(await comments(taskId)).toEqual([]);

    // Its run can't be queued: the run stays as one that failed, and says nothing in Casey's name.
    vi.spyOn(t.app.get(RunStreamsService), 'enqueue').mockRejectedValueOnce(new Error('Redis is down'));
    await start(casey, taskId, { note: 'Under a minute.' }).expect(503);
    expect((await runsOf(taskId)).map((run) => run.status)).toEqual(['failed']);
    expect(await comments(taskId)).toEqual([]);
    expect(await task(taskId)).toMatchObject({ status: 'todo', running: null });

    // Other refusals come before anything is saved.
    await start(casey, taskId, { note: 'Under a minute.', agent: 'nobody' }).expect(400);
    expect(await comments(taskId)).toEqual([]);

    const run = (await start(casey, taskId, { note: 'Under a minute.' }).expect(201)).body as Json;
    expect(await comments(taskId)).toEqual([['Casey Reed', 'Under a minute.']]);
    expect(await asked(run.id)).toContain('Under a minute.');
  });

  it('says so when a key wrote them', async () => {
    const taskId = await newTask('Sort the leads');
    const key = (await casey.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Nightly\ncheck' }).expect(201)).body.key as string;
    const run = (
      await t.browser().post(`/v1/tasks/${taskId}/runs`).set('Authorization', `Bearer ${key}`).send({ agent: 'otterflo', note: 'By region.' }).expect(201)
    ).body as Json;
    const [comment] = (await activity(taskId)).filter((item) => item.type === 'comment');
    expect(comment).toMatchObject({ by: { userId: casey.userId, name: 'Casey Reed', agent: { id: 'api-key' } }, comment: { content: 'By region.' } });
    expect(await asked(run.id)).toContain(`\n\n${asks('Nightly check, for Casey Reed,')}\n\nBy region.`);
  });

  it("tells them again to the run a card's answer starts, and to the next try when the run failed", async () => {
    const taskId = await newTask('Rewrite the pricing page');
    const first = (await start(casey, taskId, { note: 'Two tiers only.' }).expect(201)).body as Json;
    const words = `${asks('Casey Reed')}\n\nTwo tiers only.`;
    const { card } = await tool(await atWork(first.id), 'ask_person', { id: 'tiers', title: 'Which two?', options: [{ label: 'Pro and Team' }, { label: 'Free and Pro' }] });
    await end(first.id, taskId);
    await casey.agent.post(`/v1/approvals/${card.approvalId}`).send({ decision: 'allow_once', message: 'Pro and Team' }).expect(200);
    const next = async (count: number) => eventually(async () => (await runsOf(taskId))[count - 1]);
    const answered = await next(2);
    const heard = await asked(answered.id);
    expect(heard).toContain(`\n\n${words}\n\nCasey Reed answered your card "Which two?": Pro and Team (on tiers)`);

    // The run that went on asks too: the words stay with the work, however often it goes on.
    const second = await tool(await atWork(answered.id), 'ask_person', { id: 'order', title: 'Which first?', options: [{ label: 'Pro' }, { label: 'Team' }] });
    await end(answered.id, taskId);
    await casey.agent.post(`/v1/approvals/${second.card.approvalId}`).send({ decision: 'allow_once', message: 'Pro' }).expect(200);
    const third = await next(3);
    expect(await asked(third.id)).toContain(`\n\n${words}\n\nCasey Reed answered your card "Which first?": Pro (on order)`);

    // It failed, so what Casey asked for still isn't done: trying again tells it again.
    await end(third.id, taskId, 'failed');
    const retried = (await start(casey, taskId).expect(201)).body as Json;
    expect(await asked(retried.id)).toContain(`\n\n${words}`);
    // Someone else's start is their own: Casey's words don't speak for them.
    await end(retried.id, taskId, 'failed');
    const other = (await start(riley, taskId).expect(201)).body as Json;
    expect(await asked(other.id)).not.toContain('asks for this now');
    await end(other.id, taskId);
    // New words take the place of the old ones, and a run that finished needs none.
    const newer = (await start(casey, taskId, { note: 'Three tiers after all.' }).expect(201)).body as Json;
    expect(await asked(newer.id)).toContain('Three tiers after all.');
    expect(await asked(newer.id)).not.toContain('Two tiers only.');
    await end(newer.id, taskId);
    const plain = (await start(casey, taskId).expect(201)).body as Json;
    expect(await asked(plain.id)).not.toContain('asks for this now');
    expect(await comments(taskId)).toEqual([['Casey Reed', 'Two tiers only.'], ['Casey Reed', 'Three tiers after all.']]);
  });
});
