// The workspace map (contracts/workspace-map.md): REST and the MCP tools `workspace_map` and
// `describe_folder`, each person seeing only the folders they can open (a private folder never
// appears, not even its name); the map following storage change events; and the inline map in a
// run's context, a chat run's narrowed to its readers and counted as used. The test plays the
// agent runner where it needs one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
/** What only Finance's members, owners and admins may know. */
const PRIVATE = ['Finance', 'Zephyr', 'q4-forecast', 'Ledger'];

interface SseEvent {
  id: number;
  event: string;
  data: Json;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

describe('workspace map (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every folder. */
  let alex: Person;
  /** Member of General and Marketing. */
  let sam: Person;
  /** Not a member of the workspace. */
  let jordan: Person;
  let general: Json;
  let finance: Json;
  let marketing: Json;
  let marketingTask: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const tokenOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const storage = async (method: string, path: string, body?: Buffer | Json, type = 'application/json') => {
    const res = await fetch(`${storageUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${await tokenOf(alex)}`, 'content-type': type },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    expect(res.status).toBeLessThan(300);
    return (await res.json()) as Json;
  };
  const folder = async (parentId: string, name: string) => (await storage('POST', '/v1/nodes', { parentId, name, kind: 'folder' })) as Json;
  const upload = async (parentId: string, name: string, content: string, type = 'text/markdown') =>
    ((await storage('POST', `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, Buffer.from(content), type)) as Json).node as Json;
  const mapOf = async (person: Person, query = '', status = 200) => (await person.agent.get(`/v1/workspaces/${ws}/map${query}`).expect(status)).body as Json;
  const markdownOf = async (person: Person, query = '') => {
    const res = await person.agent.get(`/v1/workspaces/${ws}/map?format=markdown${query}`).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/markdown/);
    return res.text;
  };
  const names = (folder: Json) => (folder.children as Json[]).map((child) => child.name);
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const started = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
    return contextOf(runId);
  };
  /** As a runner does: reads the run's context (claiming it), then says it started. */
  const claimed = async (runId: string) => {
    const context = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
    return context;
  };
  const ask = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  /** A run's events as a person reads them, until the stream ends. */
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).status === 'finished' ? true : undefined));
  };
  const connect = async (credential: string) => {
    const client = new Client({ name: 'opencode', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const text = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return result.content[0]!.text;
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const hidesPrivate = (shown: string) => {
    for (const secret of PRIVATE) expect(shown, secret).not.toContain(secret);
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    const outsider = await t.signUp('Jordan Bailey');
    jordan = { ...outsider, key: '' };
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);

    await upload(general.rootId, 'AGENTS.md', '---\ntitle: General\n---\n# General\n\nCompany handbook and shared notes.\n');
    await upload(general.rootId, 'handbook.md', 'Be kind.');
    await upload(marketing.rootId, 'brief.md', 'Campaign brief.');
    const zephyr = await folder(finance.rootId, 'Acquisition of Zephyr');
    await upload(zephyr.id, 'README.md', 'Zephyr Corp closes in Q4.');
    await upload(finance.rootId, 'q4-forecast.csv', 'quarter,revenue\nQ4,12', 'text/csv');
    marketingTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft the brief' }).expect(201)).body.id;
    // Databases mounted in General and in Finance (never tested: the map only names them).
    const connection = { host: 'db.acme.example', database: 'acme', user: 'reader' };
    await alex.agent.post(`/v1/workspaces/${ws}/plugins/databases`).send({ name: 'Orders', kind: 'postgres', teamId: general.id, connection }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/plugins/databases`).send({ name: 'Ledger', kind: 'postgres', teamId: finance.id, connection }).expect(201);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('maps every folder for an owner, in tree order, with counts, notes, key files and databases', async () => {
    const body = await mapOf(alex);
    expect(body).toMatchObject({ path: '/', depth: 3, truncated: false, cursor: expect.any(String), builtAt: expect.any(String) });
    expect(names(body.folder)).toEqual(['Finance', 'General', 'Marketing']);
    const [fin, gen, mkt] = body.folder.children as Json[];
    expect(gen).toMatchObject({
      kind: 'folder',
      path: '/General',
      team: { id: general.id, name: 'General' },
      // Front matter, and the heading that only repeats the folder's name, are left out.
      note: { file: 'AGENTS.md', lines: ['Company handbook and shared notes.'] },
      databases: [expect.objectContaining({ name: 'Orders', kind: 'postgres', status: 'untested', tables: 0 })],
      repo: null,
      summary: null,
    });
    expect(gen.keyFiles.map((file: Json) => file.name)).toEqual(['AGENTS.md', 'handbook.md']);
    expect(fin.counts).toMatchObject({ folders: 1, files: 2, documents: 1, data: 1 });
    expect(names(fin)).toEqual(['Acquisition of Zephyr']);
    expect(mkt.counts).toMatchObject({ files: 2, tasks: 1, documents: 1, folders: 1 });
    expect(body.folder.counts.files).toBe(fin.counts.files + gen.counts.files + mkt.counts.files);
    // A folder, and its depth.
    const deep = await mapOf(alex, '?path=/finance&depth=1');
    expect(deep).toMatchObject({ path: '/Finance', depth: 1, folder: { name: 'Finance', team: { id: finance.id } } });
    expect(deep.folder.children[0]).toMatchObject({ name: 'Acquisition of Zephyr', children: null, note: { file: 'README.md', lines: ['Zephyr Corp closes in Q4.'] } });
  });

  it("never shows a member a folder they can't open, not even its name, and answers a path in one as it answers a path to nothing", async () => {
    const body = await mapOf(sam, '?depth=10');
    expect(names(body.folder)).toEqual(['General', 'Marketing']);
    hidesPrivate(JSON.stringify(body));
    hidesPrivate(await markdownOf(sam));
    // The top adds up what Sam can open, and nothing else.
    const [gen, mkt] = body.folder.children as Json[];
    expect(body.folder.size).toBe(gen.size + mkt.size);
    expect(body.folder.counts.files).toBe(gen.counts.files + mkt.counts.files);

    const hidden = (await sam.agent.get(`/v1/workspaces/${ws}/map?path=/Finance`).expect(404)).body;
    const nothing = (await sam.agent.get(`/v1/workspaces/${ws}/map?path=/Nowhere`).expect(404)).body;
    expect(hidden.error.message).toBe('Nothing at /Finance that you can open.');
    expect(nothing.error.message).toBe('Nothing at /Nowhere that you can open.');
    await sam.agent.get(`/v1/workspaces/${ws}/map?path=/Finance/Acquisition%20of%20Zephyr`).expect(404);
    await sam.agent.get(`/v1/workspaces/${ws}/map?path=/General/handbook.md`).expect(404);
    // Not a member: the workspace isn't there.
    await jordan.agent.get(`/v1/workspaces/${ws}/map`).expect(404);
    await sam.agent.get(`/v1/workspaces/${ws}/map?depth=11`).expect(400);
    await sam.agent.get(`/v1/workspaces/${ws}/map?format=xml`).expect(400);
    await sam.agent.get(`/v1/workspaces/${ws}/map?path=/General/../Finance`).expect(400);
  });

  it('follows access at once: joining a team shows its folder, leaving hides it', async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: sam.userId }).expect(204);
    expect(names((await mapOf(sam)).folder)).toEqual(['Finance', 'General', 'Marketing']);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${sam.userId}`).expect(204);
    expect(names((await mapOf(sam)).folder)).toEqual(['General', 'Marketing']);
  });

  it('follows storage change events', async () => {
    const plans = await folder(marketing.rootId, 'Plans');
    await upload(plans.id, 'README.md', 'Plans for the year.');
    const shown = await eventually(async () => {
      const mkt = ((await mapOf(sam, '?path=/Marketing')).folder.children as Json[]).find((child) => child.name === 'Plans');
      return mkt?.note ? mkt : undefined;
    }, 15_000);
    expect(shown).toMatchObject({ path: '/Marketing/Plans', note: { file: 'README.md', lines: ['Plans for the year.'] }, counts: { files: 1 } });
    // Renamed in storage: the map follows.
    await storage('PATCH', `/v1/nodes/${plans.id}`, { name: 'Roadmap' });
    await eventually(async () => (names((await mapOf(sam, '?path=/Marketing')).folder).includes('Roadmap') ? true : undefined), 15_000);
    expect(names((await mapOf(sam, '?path=/Marketing')).folder)).not.toContain('Plans');
  });

  it('gives MCP clients workspace_map and describe_folder, as their owner can open', async () => {
    const client = await connect(sam.key);
    const tools = (await client.listTools()).tools;
    for (const name of ['workspace_map', 'describe_folder']) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint, name).toBe(true);
    }
    const map = text(await call(client, 'workspace_map', {}));
    expect(map).toMatch(/^# Workspace map\n\nAcme, as Sam Taylor can open it, at /);
    expect(map).toContain('- /General/ · team General');
    expect(map).toContain('  > Company handbook and shared notes. (AGENTS.md)');
    expect(map).toContain('  databases: Orders (postgres, 0 tables, untested)');
    hidesPrivate(map);
    const described = JSON.parse(text(await call(client, 'describe_folder', { path: '/General' }))) as Json;
    expect(described).toMatchObject({ path: '/General', note: { lines: ['Company handbook and shared notes.'] }, children: [] });
    expect(errorOf(await call(client, 'describe_folder', { path: '/Finance' }))).toBe('Nothing at /Finance that you can open.');
    expect(errorOf(await call(client, 'workspace_map', { path: '/Finance/Acquisition of Zephyr' }))).toBe('Nothing at /Finance/Acquisition of Zephyr that you can open.');
    // The owner's client sees Finance.
    const owner = await connect(alex.key);
    expect(text(await call(owner, 'workspace_map', { path: '/Finance', depth: 1 }))).toContain('- /Finance/Acquisition of Zephyr/');
  });

  it("puts the map in a run's context, and keeps the run's tools to what it reaches", async () => {
    // A Marketing task's run: its team folder only, though its person (the owner) opens every folder.
    const taskRun = (await alex.agent.post(`/v1/tasks/${marketingTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const context = await started(taskRun);
    const inline = context.workspaceMap as string;
    expect(inline).toMatch(/^# Workspace map\n\nAcme: the Marketing folder, where this task's run works, as Alex Morgan can open it, at /);
    expect(inline).toContain('- /Marketing/ · team Marketing');
    expect(inline).not.toContain('/General/');
    hidesPrivate(inline);
    const agent = await connect(context.mcp.token);
    const map = text(await call(agent, 'workspace_map', {}));
    expect(map).toContain('- /Marketing/');
    expect(map).not.toContain('/General/');
    hidesPrivate(map);
    expect(errorOf(await call(agent, 'describe_folder', { path: '/General' }))).toBe('Nothing at /General that this run can open.');
    expect(JSON.parse(text(await call(agent, 'describe_folder', { path: '/Marketing' })))).toMatchObject({ path: '/Marketing' });
    await finish(taskRun);
  });

  it("gives a chat run its person's whole map in a chat only they read, and counts what it showed as used", async () => {
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Map questions' }).expect(201)).body.id as string;
    const runId = await ask(alex, chat, 'What is where?');
    const context = await claimed(runId);
    const inline = context.workspaceMap as string;
    expect(inline).toMatch(/^# Workspace map\n\nAcme, as Alex Morgan can open it, at /);
    for (const folder of ['/Finance/', '/General/', '/Marketing/']) expect(inline).toContain(`- ${folder}`);
    // Its tools reach what its person can open, and a map they ask for counts as every folder (step-places).
    const helper = await connect(context.mcp.token);
    expect(text(await call(helper, 'workspace_map', { depth: 1 }))).toContain('- /Finance/');
    await emit(runId, 'message.completed', { text: 'Finance holds the Zephyr acquisition.' });
    await finish(runId);

    // Shared later with Sam, who can't open Finance: the run's answer and summary are hidden, naming it.
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const forSam = await messages(sam, chat);
    expect(forSam.map((m) => [m.role, m.content, m.hidden ?? false, m.sources ?? null])).toEqual([
      ['user', 'What is where?', false, null],
      ['assistant', '', true, ['Finance']],
    ]);
    expect((await messages(alex, chat)).at(-1)!.content).toBe('Finance holds the Zephyr acquisition.');
    expect(await run(runId, sam)).toMatchObject({ summary: null });
    const seen = await events(sam, runId);
    expect(seen.map((e) => e.event)).toEqual(['run.started', 'message.completed', 'run.finished']);
    expect(seen[1]!.data).toMatchObject({ hidden: true, sources: ['Finance'] });
    // The folders it used never reach a client.
    for (const reader of [sam, alex]) expect(JSON.stringify(await events(reader, runId))).not.toContain('"roots"');
    expect(JSON.stringify(seen)).not.toContain('Zephyr');
  });

  it('gives a chat run in a chat already shared only what every reader can open, so nothing is hidden needlessly', async () => {
    const riley = await join(await t.signUp('Riley Hayes'), 'member');
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch questions' }).expect(201)).body.id as string;
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const runId = await ask(alex, chat, 'Where are the launch plans?');
    const context = await claimed(runId);
    const inline = context.workspaceMap as string;
    expect(inline).toContain('Acme: the folders everyone who reads this chat can open');
    expect(inline).toContain('Other folders Alex Morgan can open aren\'t listed here: workspace_map lists them.');
    expect(inline).toContain('- /General/');
    expect(inline).toContain('- /Marketing/');
    hidesPrivate(inline);
    await emit(runId, 'message.completed', { text: 'They are in Marketing.' });
    await finish(runId);
    // Sam, a reader at the start, sees the answer.
    expect((await messages(sam, chat)).at(-1)).toMatchObject({ content: 'They are in Marketing.' });
    expect((await events(sam, runId)).find((e) => e.event === 'message.completed')!.data).toMatchObject({ text: 'They are in Marketing.' });
    // Riley, added later and only in General, doesn't: the map showed Marketing.
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: riley.userId, access: 'view' }] }).expect(200);
    expect((await messages(riley, chat)).at(-1)).toMatchObject({ content: '', hidden: true, sources: ['Marketing'] });

    // Started by Sam, in a chat Riley reads now: General only, and Riley sees the answer.
    const second = await ask(sam, chat, 'And the handbook?');
    const narrowed = (await claimed(second)).workspaceMap as string;
    expect(narrowed).toContain('- /General/');
    expect(narrowed).not.toContain('/Marketing/');
    await emit(second, 'message.completed', { text: 'In General.' });
    await finish(second);
    expect((await messages(riley, chat)).at(-1)).toMatchObject({ content: 'In General.' });
  });
});
