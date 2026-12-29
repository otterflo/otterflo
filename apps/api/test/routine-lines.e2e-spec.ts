// The line a chat shows when an agent makes or changes a routine (contracts/agent-runs.md, "Events",
// `action.done`; contracts/chat-sharing.md, "Hidden parts"), over the MCP tools a run calls and the
// events people read: once for each call that changed something, by the routine's name now for whoever
// may see the routine now, and nothing but the tool's name for anyone else, a deleted routine's
// included. What is stored never says the name.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedisService } from '../src/redis/services/redis.service.js';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };

/** The `action.done` lines of a run's event stream, without their place in it. */
const linesOf = (stream: string): Json[] =>
  stream
    .split('\n\n')
    .filter((block) => block.includes('event: action.done'))
    .map((block) => {
      const { seq: _seq, ...line } = JSON.parse(block.split('\n').find((part) => part.startsWith('data: '))!.slice(6)) as Json;
      return line;
    });

describe('the line of a routine an agent made or changed (e2e)', () => {
  let t: TestApp;
  let alex: Person; // owner
  let casey: Person; // member, in Marketing: the agents here work for her
  let riley: Person; // member, in Marketing
  let sam: Person; // member, in Support
  let ws: string;
  let marketing: Json;
  let support: Json;
  const clients: Client[] = [];

  const person = async (name: string, role?: string): Promise<Person> => {
    const signedUp = await t.signUp(name);
    if (role) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, signedUp.userId, role]);
    return { ...signedUp, key: '' };
  };
  const team = async (name: string, color: string, people: Person[]) => {
    const made = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    for (const one of people) await alex.agent.post(`/v1/workspaces/${ws}/teams/${made.id}/members`).send({ userId: one.userId }).expect(204);
    return made;
  };
  const emit = (runId: string, type: string, data: Json) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const connect = async (runId: string) => {
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  /** A chat's run at work for Casey, in a chat Riley and Sam read too. */
  const sharedRun = async () => {
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Routines' }).expect(201)).body as Json;
    await casey.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [riley, sam].map((one) => ({ userId: one.userId, access: 'view' })) }).expect(200);
    const runId = (await casey.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Look after my routines, please.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    return { chatId: chat.id as string, runId, client: await connect(runId) };
  };
  const call = async (client: Client, name: string, args: Json) => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    return { failed: !!result.isError, text: result.content[0]?.text ?? '', routine: result.isError ? null : (JSON.parse(result.content[0]!.text) as Json).routine };
  };
  const make = (client: Client, args: Json = {}) =>
    call(client, 'create_routine', { name: 'Weekly bug digest', team: 'Marketing', instruction: 'Write the digest.', triggers: [{ kind: 'webhook' }], ...args });
  const change = (client: Client, args: Json) => call(client, 'update_routine', args);
  const end = async (runId: string) => {
    // What the API said of the run went out on a connection of its own: a run takes nothing after its end, so that has to arrive first.
    await t.app.get(RedisService).client.ping();
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', changedFiles: [], usage: {} });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM runs WHERE id = $1 AND status = 'finished'`, [runId])).rowCount ? true : undefined));
  };
  /** The lines of a run that has ended, as a person reads them. */
  const lines = async (reader: Person, runId: string) => linesOf(await (await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${reader.key}` } })).text());
  const stored = async (runId: string) => (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'action.done' ORDER BY seq`, [runId])).rows.map((row) => row.data as Json);

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    alex = await person('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await person('Casey Reed', 'member');
    riley = await person('Riley Moore', 'member');
    sam = await person('Sam Taylor', 'member');
    marketing = await team('Marketing', 'violet', [casey, riley]);
    support = await team('Support', 'orange', [sam]);
    for (const one of [alex, casey, riley, sam]) {
      one.key = (await one.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Events' }).expect(201)).body.key;
      await allowKeyWrites(one.agent, ws, ['create_routine', 'update_routine']);
    }
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('comes once for each call that changed something, and is stored without the name', async () => {
    const { runId, client } = await sharedRun();
    const { routine } = await make(client);
    // What it is already, asked for again: nothing changed, so nothing is said.
    expect((await change(client, { id: routine.id, instruction: 'Write the digest.' })).failed).toBe(false);
    expect((await change(client, { id: routine.id, state: 'active' })).failed).toBe(false);
    // Its words and a pause in one call: one line.
    expect((await change(client, { id: routine.id, instruction: 'Put the customer first.', state: 'paused' })).failed).toBe(false);
    // Paused already.
    expect((await change(client, { id: routine.id, state: 'paused' })).failed).toBe(false);
    expect((await change(client, { id: routine.id, name: 'Bugs of the week' })).failed).toBe(false);
    // Refused: nothing changed.
    expect((await change(client, { id: routine.id, triggers: [{ kind: 'github' }] })).failed).toBe(true);
    await end(runId);

    const item = (change: string) => ({ kind: 'routine', id: routine.id, change });
    expect(await stored(runId)).toEqual([
      { tool: 'create_routine', text: 'Made a routine', path: null, undo: null, item: item('created') },
      { tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item: item('changed') },
      { tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item: item('changed') },
    ]);
    // Its name as it is now, for everyone who may see it: its owner, another member of the team, an owner of the workspace.
    for (const reader of [casey, riley]) {
      expect(await lines(reader, runId)).toEqual([
        { tool: 'create_routine', text: 'Made a routine', path: null, undo: null, item: { ...item('created'), name: 'Bugs of the week' } },
        { tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item: { ...item('changed'), name: 'Bugs of the week' } },
        { tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item: { ...item('changed'), name: 'Bugs of the week' } },
      ]);
    }
    // Sam reads the chat and can't open Marketing: that something was done, and nothing of what.
    expect(await lines(sam, runId)).toEqual([
      { tool: 'create_routine', hidden: true },
      { tool: 'update_routine', hidden: true },
      { tool: 'update_routine', hidden: true },
    ]);
  });

  it("follows the routine: its name, its folder, who is in the team, and its end", async () => {
    const { runId, client } = await sharedRun();
    const { routine } = await make(client, { name: 'Morning brief' });
    await end(runId);
    const named = (name: string) => [{ tool: 'create_routine', text: 'Made a routine', path: null, undo: null, item: { kind: 'routine', id: routine.id, change: 'created', name } }];
    const hidden = [{ tool: 'create_routine', hidden: true }];
    expect([await lines(casey, runId), await lines(riley, runId), await lines(sam, runId)]).toEqual([named('Morning brief'), named('Morning brief'), hidden]);

    // Its owner renames it.
    await casey.agent.patch(`/v1/routines/${routine.id}`).send({ name: 'Evening brief' }).expect(200);
    expect([await lines(riley, runId), await lines(sam, runId)]).toEqual([named('Evening brief'), hidden]);

    // It moves to a folder Riley can't open and Sam can.
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${support.id}/members`).send({ userId: casey.userId }).expect(204);
    await casey.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: support.id } }).expect(200);
    expect([await lines(casey, runId), await lines(riley, runId), await lines(sam, runId)]).toEqual([named('Evening brief'), hidden, named('Evening brief')]);
    // Its own person, once out of the team.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${support.id}/members/${casey.userId}`).expect(204);
    expect(await lines(casey, runId)).toEqual(hidden);

    // Deleted: nobody reads what it was called.
    await alex.agent.delete(`/v1/routines/${routine.id}`).expect(204);
    expect([await lines(casey, runId), await lines(riley, runId), await lines(sam, runId)]).toEqual([hidden, hidden, hidden]);
  });

  it('is the same live as it is read later', async () => {
    const { runId, client } = await sharedRun();
    const live = [riley, sam].map(async (reader) => linesOf(await (await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${reader.key}` } })).text()));
    const { routine } = await make(client, { name: 'Release notes' });
    await change(client, { id: routine.id, instruction: 'Shorter.' });
    await end(runId);
    const [forRiley, forSam] = await Promise.all(live);
    expect(forRiley!.map((line) => line.item?.name)).toEqual(['Release notes', 'Release notes']);
    expect(forSam).toEqual([
      { tool: 'create_routine', hidden: true },
      { tool: 'update_routine', hidden: true },
    ]);
    expect(await lines(riley, runId)).toEqual(forRiley);
  });

  it("follows the same rule in a task's run, which hides no folder's files otherwise", async () => {
    const taskId = (await casey.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Set up the digest' }).expect(201)).body.id as string;
    const runId = (await casey.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const client = await connect(runId);
    const { routine } = await make(client, { name: 'Digest from a task' });
    await end(runId);
    const name = async (reader: Person) => (await lines(reader, runId)).map((line) => line.item?.name ?? line);
    expect([await name(casey), await name(riley), await name(alex)]).toEqual([['Digest from a task'], ['Digest from a task'], ['Digest from a task']]);
    // Riley still sees the task and its run once the routine has gone to a folder she can't open.
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${support.id}/members`).send({ userId: casey.userId }).expect(204);
    await casey.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: support.id } }).expect(200);
    expect([await name(casey), await name(riley), await name(alex)]).toEqual([['Digest from a task'], [{ tool: 'create_routine', hidden: true }], ['Digest from a task']]);
    // Someone who can't open the task gets nothing of its run at all.
    expect((await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${sam.key}` } })).status).toBe(404);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${support.id}/members/${casey.userId}`).expect(204);
  });

  it("says nothing in a chat for a change from a person's own computer", async () => {
    const before = (await t.db.query(`SELECT count(*)::int AS n FROM run_events WHERE type = 'action.done'`)).rows[0].n as number;
    const client = new Client({ name: 'cursor', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${casey.key}` } } }));
    clients.push(client);
    const { routine } = await make(client, { name: 'From my computer', mode: 'ask_before_changes' });
    expect((await change(client, { id: routine.id, instruction: 'Shorter.' })).failed).toBe(false);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM run_events WHERE type = 'action.done'`)).rows[0].n).toBe(before);
  });
});
