// The built-in agent gets the Guide (contracts/builtin-agent.md, "Run file"): a run's context has
// `guide`, "Your access" and the instruction sections of the run's own AGENTS.md, by the same code
// and the same rules as coding agents: the workspace's for every run, a task run's team's only, a chat run's
// teams it reaches (a shared chat: those every reader can open), and the person's own in every
// run that acts for them, never in anyone else's. Each run reads them at its start, so the next
// message in a chat has the latest. The test plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

const WORKSPACE = 'Write in American English.';
const MARKETING = 'Write for people, not search engines.';
const FINANCE = 'Round money to two decimals.';
const ALEX_OWN = 'Call me Alex. Alex-only note 7Q2X.';
const SAM_OWN = 'Call me Sam. Sam-only note 4HD8.';

describe("the built-in agent's guide (e2e)", () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let sam: Person;
  let marketing: Json;
  let finance: Json;
  let marketingTask: string;

  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const finish = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
  };
  const say = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const writeTeamFile = async (team: Json, body: string) => {
    // People write a team's instructions in Files: through storage, as any document.
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${team.rootId}&name=AGENTS.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body,
    });
    expect(res.status).toBeLessThan(300);
  };
  const personal = (person: Person, content: string) => person.agent.put(`/v1/workspaces/${ws}/instructions/personal`).send({ content }).expect(200);
  /** The run's AGENTS.md, as a coding agent's sandbox gets it. */
  const agentsMd = (context: Json) => (context.agentFiles.files as Json[]).find((file) => file.path === 'AGENTS.md')!.content as string;
  const headings = (text: string) => text.split('\n').filter((line) => line.startsWith('#'));
  /** The guide's sections after "Your access", which it starts with. */
  const instructionsOf = (guide: string) => guide.slice(guide.indexOf('\n## ', '## Your access'.length) + 1);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await alex.agent.put(`/v1/workspaces/${ws}/instructions/workspace`).send({ content: WORKSPACE }).expect(200);
    await writeTeamFile(marketing, `${MARKETING}\n`);
    await writeTeamFile(finance, `${FINANCE}\n`);
    await personal(alex, ALEX_OWN);
    await personal(sam, SAM_OWN);
    marketingTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft the brief' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("gives a chat run the workspace's, each of its person's teams' and their own, as their coding agents get them", async () => {
    const runId = await say(alex, await newChat(alex, 'Plans'), 'What are we launching?');
    const context = await contextOf(runId);
    const guide = context.guide as string;
    expect(headings(guide)).toEqual(['## Your access', '## Instructions for every agent', "## Your teams' instructions", '### Finance', '### Marketing', '## Your own instructions']);
    expect(instructionsOf(guide)).toBe(`## Instructions for every agent\n\n${WORKSPACE}\n\n## Your teams' instructions\n\n### Finance\n\n${FINANCE}\n\n### Marketing\n\n${MARKETING}\n\n## Your own instructions\n\n${ALEX_OWN}\n`);
    // "Your access" first: it works in a sandbox, so its shell, edits and pushes have rules (contracts/builtin-agent.md, "Sandbox").
    expect(guide).toMatch(/^## Your access\n\nAlex Morgan · /);
    for (const rule of ['shell commands', 'editing code', 'pushing to GitHub', 'rewriting a pushed branch']) expect(guide).toContain(rule);
    // The very sections of the run's AGENTS.md, and nothing else of it: no header, folder note or map.
    expect(agentsMd(context)).toContain(guide.trim());
    for (const left of ['How this folder works', '## The workspace map', 'Generated by Otterflo']) expect(guide).not.toContain(left);
    // The map stays beside it, for the built-in agent's prompt.
    expect(context.workspaceMap).toMatch(/^# Workspace map\n/);
    expect(guide).not.toContain(SAM_OWN);
    await finish(runId);
  });

  it("gives a task run its task's team's only, with the workspace's and its person's own", async () => {
    const runId = (await alex.agent.post(`/v1/tasks/${marketingTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const context = await contextOf(runId);
    const guide = context.guide as string;
    expect(instructionsOf(guide)).toBe(`## Instructions for every agent\n\n${WORKSPACE}\n\n## Your teams' instructions\n\n### Marketing\n\n${MARKETING}\n\n## Your own instructions\n\n${ALEX_OWN}\n`);
    // A task's run: its team's reach, and the folder it changes.
    expect(guide).toContain("This task's run reaches what everyone in Marketing can open");
    expect(guide).not.toContain(FINANCE);
    expect(agentsMd(context)).toContain(guide.trim());
    await finish(runId);
  });

  it("gives each person's run their own layer and their own teams, never someone else's", async () => {
    const runId = await say(sam, await newChat(sam, 'Mine'), 'Hello');
    const guide = (await contextOf(runId)).guide as string;
    expect(guide).toContain(`### Marketing\n\n${MARKETING}`);
    expect(guide).toContain(`## Your own instructions\n\n${SAM_OWN}`);
    // Sam isn't in Finance, and Alex's own are Alex's.
    expect(guide).not.toContain(FINANCE);
    expect(guide).not.toContain(ALEX_OWN);
    await finish(runId);
  });

  it("narrows a shared chat's teams to what every reader can open, and keeps each person's own to their own runs and out of the readers' view", async () => {
    const chat = await newChat(alex, 'Launch questions');
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);

    // Alex's run: Finance is left out, as Sam can't open it; Alex's own still reach it (contracts/agents-anywhere.md, "Personal instructions in shared places").
    const alexRun = await say(alex, chat, 'Where is the plan?');
    const alexGuide = (await contextOf(alexRun)).guide as string;
    expect(instructionsOf(alexGuide)).toBe(`## Instructions for every agent\n\n${WORKSPACE}\n\n## Your teams' instructions\n\n### Marketing\n\n${MARKETING}\n\n## Your own instructions\n\n${ALEX_OWN}\n`);
    await finish(alexRun);

    // Sam, a reader who replies: his run acts for him, with his own, never Alex's.
    const samRun = await say(sam, chat, 'And the budget?');
    const samGuide = (await contextOf(samRun)).guide as string;
    expect(samGuide).toContain(SAM_OWN);
    expect(samGuide).not.toContain(ALEX_OWN);
    expect(samGuide).not.toContain(FINANCE);
    await finish(samRun);

    // What a reader can open of the chat and its runs never carries Alex's own.
    const seen = JSON.stringify([
      (await sam.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body,
      (await sam.agent.get(`/v1/runs/${alexRun}`).expect(200)).body,
      (await sam.agent.get(`/v1/runs/${alexRun}/events`).expect(200)).text,
    ]);
    expect(seen).not.toContain('7Q2X');
  });

  it('reads the layers at each run\'s start: the next message in a chat has the latest', async () => {
    const chat = await newChat(alex, 'Long session');
    const first = await say(alex, chat, 'Start.');
    expect((await contextOf(first)).guide).toContain(ALEX_OWN);
    await finish(first);

    await personal(alex, 'Call me Al.');
    await alex.agent.put(`/v1/workspaces/${ws}/instructions/workspace`).send({ content: `${WORKSPACE} Cite sources.` }).expect(200);
    const second = await say(alex, chat, 'Go on.');
    const guide = (await contextOf(second)).guide as string;
    expect(guide).toContain(`## Instructions for every agent\n\n${WORKSPACE} Cite sources.\n`);
    expect(guide).toContain('## Your own instructions\n\nCall me Al.\n');
    expect(guide).not.toContain(ALEX_OWN);
    await finish(second);
    await personal(alex, ALEX_OWN);
  });

  it("has only Your access when nobody wrote anything, and the run still starts", async () => {
    const owner = await t.signUp('Dana Brooks');
    const empty = (await t.createWorkspace(owner.agent, 'Quiet')).id;
    const chat = (await owner.agent.post(`/v1/workspaces/${empty}/chats`).send({ title: 'Hi' }).expect(201)).body.id as string;
    const runId = (await owner.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const context = await contextOf(runId);
    expect(headings(context.guide as string)).toEqual(['## Your access']);
    expect(agentsMd(context)).toContain((context.guide as string).trim());
    expect(context.agentFiles.files[0].content).toContain('## The workspace map');
  });
});
