// A chat's focus (contracts/product-api.md, "A chat's focus"; contracts/agent-runs.md, "A chat's
// focus"): a team or a project a chat works within, by its folder's node, so it follows the folder;
// its runs work from there with its context. Only a team the person is in, or a project they can
// open, counts.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const NOT_A_FOCUS = "focusId must be a team you're in, or a project you can open: a folder with a project.md.";

describe("a chat's focus (e2e)", () => {
  let t: TestApp;
  let ws: string;
  /** Owner: opens every team folder, but is in General and Finance only. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  let general: Json;
  let finance: Json;
  /** Alex isn't in it. */
  let design: Json;
  /** In General: everyone opens it. */
  let launch: Json;
  /** In Finance: Sam can't open it. */
  let close: Json;

  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const newChat = async (person: Person, body: Json = {}) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send(body).expect(201)).body as Json;
  /** Deletes a project's project.md, so it is a plain folder again, and waits until the index has heard. */
  const noProjectAnymore = async (project: Json) => {
    const { rows } = await t.db.query(`SELECT "file_node_id" FROM "project_index" WHERE "id" = $1`, [project.id]);
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const gone = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${rows[0].file_node_id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    expect(gone.status, await gone.text()).toBeLessThan(300);
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM "project_index" WHERE "id" = $1`, [project.id])).rows.length === 0 ? true : undefined));
  };
  const runIn = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  /** Ends a run as its runner would, so the chat takes its next message. */
  const end = async (runId: string) => {
    await t.redis.xadd(
      'otterflo:run-events',
      '*',
      'runId',
      runId,
      'type',
      'run.finished',
      'data',
      JSON.stringify({ status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] }),
    );
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
  };
  const project = (row: Json) => ({ kind: 'project', id: row.nodeId, name: row.name, path: row.path, teamId: row.teamId });
  const team = (row: Json) => ({ kind: 'team', id: row.rootId, name: row.name, path: `/${row.name}`, teamId: row.id });

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((one) => one.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    design = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Design', color: 'violet' }).expect(201)).body;
    // Alex made Design, so is in it: take Alex out, as an owner who opens it without being in it.
    await t.db.query(`DELETE FROM "team_members" WHERE "team_id" = $1 AND "user_id" = $2`, [design.id, alex.userId]);
    launch = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Spring launch' }).expect(201)).body;
    close = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: finance.id, name: 'Q4 close' }).expect(201)).body;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("lists what the picker offers from the lists there are: the teams a person is in, and the projects they can open", async () => {
    const teams = (await sam.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    expect(teams.filter((one) => one.isMember).map((one) => one.name)).toEqual(['General']);
    expect(teams.find((one) => one.isGeneral)).toMatchObject({ rootId: general.rootId });
    const mine = (await alex.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[];
    expect(mine.map((row) => row.name)).toEqual(['Q4 close', 'Spring launch']);
    expect(mine.find((row) => row.name === 'Spring launch')).toMatchObject({ teamId: general.id, nodeId: expect.any(String), path: launch.path });
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/projects`).expect(200)).body as Json[]).map((row) => row.name)).toEqual(['Spring launch']);
  });

  it('focuses a chat on a project or a team, at creation and with PATCH, and clears it with null', async () => {
    const chat = await newChat(alex, { title: 'Launch copy', focusId: launch.nodeId });
    expect(chat.focus).toEqual(project(launch));
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.focus).toEqual(project(launch));
    const listed = ((await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).find((one) => one.id === chat.id)!;
    expect(listed.focus).toEqual(project(launch));

    const plain = await newChat(alex);
    expect(plain.focus).toBeNull();
    expect((await alex.agent.patch(`/v1/chats/${plain.id}`).send({ focusId: finance.rootId }).expect(200)).body).toMatchObject({ focus: team(finance), title: null });
    // A title alone keeps the focus; a focus alone keeps the title.
    expect((await alex.agent.patch(`/v1/chats/${plain.id}`).send({ title: 'Close notes' }).expect(200)).body).toMatchObject({ title: 'Close notes', focus: team(finance) });
    expect((await alex.agent.patch(`/v1/chats/${plain.id}`).send({ focusId: close.nodeId }).expect(200)).body.focus).toEqual(project(close));
    expect((await alex.agent.patch(`/v1/chats/${plain.id}`).send({ focusId: null }).expect(200)).body).toMatchObject({ title: 'Close notes', focus: null });
    await alex.agent.patch(`/v1/chats/${plain.id}`).send({}).expect(400);
  });

  it("refuses what isn't a team the person is in or a project they can open, in the same words, and lets only the chat's creator change it", async () => {
    // A team they're not in (an owner opens it, but isn't in it), a folder that is neither, an id nothing has.
    const plainFolder = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Becomes plain' }).expect(201)).body as Json;
    await noProjectAnymore(plainFolder);
    for (const focusId of [design.rootId, plainFolder.nodeId, randomUUID()]) {
      const refused = (await alex.agent.patch(`/v1/chats/${(await newChat(alex)).id}`).send({ focusId }).expect(400)).body.error;
      expect(refused).toEqual({ code: 'invalid', message: NOT_A_FOCUS, reason: 'not_a_focus' });
    }
    // Sam: Finance isn't Sam's team, nor its project.
    expect((await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ focusId: finance.rootId }).expect(400)).body.error.message).toBe(NOT_A_FOCUS);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ focusId: close.nodeId }).expect(400)).body.error.message).toBe(NOT_A_FOCUS);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ focusId: general.rootId }).expect(201)).body.focus).toEqual(team(general));
    await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ focusId: 'not-an-id' }).expect(400);

    // Shared to reply: Sam may write in it, not change its focus; and Sam may not have a Finance focus.
    const chat = await newChat(alex, { focusId: close.nodeId });
    await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    expect((await sam.agent.patch(`/v1/chats/${chat.id}`).send({ focusId: launch.nodeId }).expect(403)).body.error.message).toBe("Only the chat's creator can change its focus.");
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.focus).toBeNull();
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.focus).toEqual(project(close));
  });

  it("works from a project's folder, with the project and its team named in the instruction", async () => {
    const chat = await newChat(alex, { focusId: launch.nodeId });
    const runId = await runIn(alex, chat.id, 'Draft the launch email.');
    const context = await contextOf(runId);
    expect(context.focus).toEqual(project(launch));
    expect(context.instruction).toContain(
      `This chat is focused on the project Spring launch, in the General team folder: its folder is ${launch.path}, and its project.md there says what the project is. ` +
        'Read it first, work from that folder, and keep what you make for the project there unless your person asks otherwise.',
    );
    // Still a chat run: no task folder, and its reach is its person's.
    expect(context.folder).toBeNull();
    await end(runId);

    // A chat without one gets none.
    const plain = await newChat(alex);
    const plainRun = await runIn(alex, plain.id, 'Hello.');
    const plainContext = await contextOf(plainRun);
    expect(plainContext.focus).toBeNull();
    expect(plainContext.instruction).not.toContain('This chat is focused on');
    await end(plainRun);
  });

  it("works from a team's folder", async () => {
    const chat = await newChat(alex, { focusId: finance.rootId });
    const runId = await runIn(alex, chat.id, 'Summarize the month.');
    const context = await contextOf(runId);
    expect(context.focus).toEqual(team(finance));
    expect(context.instruction).toContain(
      'This chat is focused on the Finance team folder, /Finance. Work from that folder, and keep what you make there unless your person asks otherwise.',
    );
    await end(runId);
  });

  it("gives a shared chat's run its focus only where every reader can open it, and a person's run only their own", async () => {
    const chat = await newChat(alex, { focusId: close.nodeId });
    await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    // Sam reads it and can't open Finance: Alex's run there doesn't get it either.
    const alexRun = await runIn(alex, chat.id, 'Summarize the close.');
    expect((await contextOf(alexRun)).focus).toBeNull();
    await end(alexRun);
    // Sam's own run may not have it at all.
    const samRun = await runIn(sam, chat.id, 'And the open items?');
    expect((await contextOf(samRun)).focus).toBeNull();
    await end(samRun);
  });

  it('follows a project when its folder is renamed, and reads as none once it is gone or out of reach', async () => {
    const moving = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Summer site' }).expect(201)).body as Json;
    const chat = await newChat(alex, { focusId: moving.nodeId });
    const renamed = (await alex.agent.patch(`/v1/projects/${moving.id}`).send({ name: 'Autumn site' }).expect(200)).body as Json;
    expect(renamed.nodeId).toBe(moving.nodeId);
    const expected = { kind: 'project', id: moving.nodeId, name: 'Autumn site', path: renamed.path, teamId: general.id };
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.focus).toEqual(expected);
    const runId = await runIn(alex, chat.id, 'Plan the autumn pages.');
    expect((await contextOf(runId)).focus).toEqual(expected);
    await end(runId);

    // Its project.md is gone: the index forgets it, and the chat shows no focus, its runs none.
    await noProjectAnymore(moving);
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.focus).toBeNull();
    const after = await runIn(alex, chat.id, 'Go on.');
    expect((await contextOf(after)).focus).toBeNull();
    await end(after);

    // A team focus of someone who leaves the team reads as none for them.
    const teamChat = await newChat(alex, { focusId: finance.rootId });
    await t.db.query(`DELETE FROM "team_members" WHERE "team_id" = $1 AND "user_id" = $2`, [finance.id, alex.userId]);
    expect((await alex.agent.get(`/v1/chats/${teamChat.id}`).expect(200)).body.focus).toBeNull();
  });
});
