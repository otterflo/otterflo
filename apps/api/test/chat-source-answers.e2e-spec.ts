// Database answers in chats (contracts/agent-runs.md, "Events"; contracts/chat-sharing.md, "Data
// sources"): what a chat run's `query_source` and `describe_source` calls returned reaches the
// chat with the step, masked as the run's person got it, for every reader who may see the step,
// and never for anyone else. The test plays the agent runner and the runner's source worker: it
// opens the API's sealed source requests and answers them, masking as a runner would.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveSourceKey, open, replyAad, requestAad, seal } from '../src/sources/lib/envelope.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const SQL = 'SELECT id, email FROM contacts ORDER BY id';

function parseSse(text: string): Array<{ id: number; event: string; data: Json }> {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

const catalog = {
  tables: [
    {
      schema: 'public',
      name: 'contacts',
      kind: 'table',
      rows: 2,
      columns: ['id', 'email', 'phone'].map((name) => ({ name, type: name === 'id' ? 'int8' : 'text', nullable: true, primaryKey: name === 'id' })),
    },
  ],
  truncated: false,
};

/** Invented contacts, as the database holds them. */
const CONTACTS: Array<[number, string]> = [
  [1, 'ash@quillfeather.example'],
  [2, 'ben@marrowby.example'],
];

/** The email mask (contracts/data-sources.md, "Column rules"). */
const maskEmail = (value: string) => `${value[0]}•••${value.slice(value.indexOf('@'))}`;

/**
 * Plays the runner's source worker: answers each query request with `rows()`, masking the email
 * column as the request's levels say and leaving out what they hide.
 */
function sourceWorker(redis: Redis) {
  const key = deriveSourceKey(AGENTS_TOKEN);
  const reader = redis.duplicate();
  let running = true;
  const state = { rows: (): Array<[number, string]> => CONTACTS };
  const loop = (async () => {
    const tail = (await reader.xrevrange('otterflo:source-requests', '+', '-', 'COUNT', 1)) as Array<[string, string[]]>;
    let last = tail[0]?.[0] ?? '0-0';
    while (running) {
      const reply = (await reader.xread('BLOCK', 300, 'STREAMS', 'otterflo:source-requests', last).catch(() => null)) as Array<[string, Array<[string, string[]]>]> | null;
      for (const [, entries] of reply ?? []) {
        for (const [entryId, fields] of entries) {
          last = entryId;
          const id = fields[fields.indexOf('id') + 1]!;
          const opened = open(key, requestAad(id), fields[fields.indexOf('sealed') + 1]!);
          if (!opened) continue;
          const request = JSON.parse(opened.toString('utf8')) as Json;
          if (request.op !== 'query') continue;
          const levels = (request.query.tables as Json[]).find((table) => table.table === 'contacts')?.columns ?? {};
          const shown = ['id', 'email'].filter((name) => levels[name]);
          const result = {
            columns: shown.map((name) => ({ name, type: name === 'id' ? 'int8' : 'text', masked: levels[name].access === 'masked' })),
            rows: state.rows().map(([rowId, email]) =>
              shown.map((name) => (name === 'id' ? rowId : levels.email.access === 'masked' ? maskEmail(email) : email)),
            ),
            rowCount: state.rows().length,
            truncated: false,
            elapsedMs: 12,
          };
          await redis.rpush(`otterflo:source-replies:${id}`, seal(key, replyAad(id), Buffer.from(JSON.stringify({ ok: true, result }), 'utf8')));
          await redis.expire(`otterflo:source-replies:${id}`, 60);
        }
      }
    }
  })();
  return {
    state,
    stop: async () => {
      running = false;
      await loop.catch(() => undefined);
      reader.disconnect();
    },
  };
}

describe('database answers in chats (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner, in every team she made: Support. */
  let alex: Person;
  /** Customer data and Finance: emails masked. Runs the queries. */
  let rowan: Person;
  /** Customer data and Finance too: the same levels as Rowan. */
  let reese: Person;
  /** Customer data and Customer success: Support, emails in full. */
  let sam: Person;
  /** Customer data only: the default audience, which doesn't see emails. */
  let dana: Person;
  let data: Json;
  let finance: Json;
  let larkspur: string;
  let audience: Record<string, string>;
  let chatId: string;
  let worker: ReturnType<typeof sourceWorker>;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const team = async (name: string, color: string, members: Person[]) => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    for (const member of members) await alex.agent.post(`/v1/workspaces/${ws}/teams/${created.id}/members`).send({ userId: member.userId }).expect(204);
    return created;
  };
  const rules = (columns: Json[]) => alex.agent.patch(`/v1/plugins/databases/${larkspur}/rules`).send({ columns }).expect(200);
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const run = async (runId: string, person: Person = rowan) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  const finishedStep = async (person: Person, runId: string, stepId: string) =>
    (await events(person, runId)).find((e) => e.event === 'step.finished' && e.data.stepId === stepId)!.data;
  const ask = async (person: Person, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const answersOf = async (runId: string) => (await t.db.query(`SELECT tool, answer FROM run_source_answers WHERE run_id = $1`, [runId])).rows as Json[];
  const lastSeq = async (runId: string) => (await t.db.query(`SELECT last_seq FROM runs WHERE id = $1`, [runId])).rows[0].last_seq as number;
  /** Emits an event and waits until it is stored. */
  const emitStored = async (runId: string, type: string, body: Json = {}) => {
    const before = await lastSeq(runId);
    await emit(runId, type, body);
    await eventually(async () => ((await lastSeq(runId)) > before ? true : undefined));
  };
  const finish = async (runId: string, summary: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  };
  /** The run's MCP server, as its agent reaches it, with the run's token. */
  const mcpFor = async (runId: string) => {
    const { mcp } = await contextOf(runId);
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    return client;
  };
  const call = async (client: Client, name: string, args: Json) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const step = (stepId: string, tool: string, input: Json) => ({ stepId, tool: { name: tool, server: 'otterflo' }, title: tool === 'query_source' ? 'Query Larkspur' : 'Describe Larkspur', input });

  beforeAll(async () => {
    t = await startTestApp();
    worker = sourceWorker(t.redis);
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme Software')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    rowan = await join(await t.signUp('Rowan Alder'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    data = await team('Customer data', 'indigo', [rowan, reese, sam, dana]);
    const success = await team('Customer success', 'orange', [sam]);
    finance = await team('Finance', 'red', [rowan, reese]);

    const created = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name: 'Larkspur', kind: 'postgres', teamId: data.id, connection: { host: 'db.acme.example', database: 'crm', user: 'otterflo_reader', password: 'local-only-password' } })
      .expect(201);
    larkspur = created.body.id as string;
    // Introspected and tested a moment ago, so a query runs at once.
    await t.db.query(`UPDATE sources SET catalog = $2, status = 'ready', checked_at = now() WHERE id = $1`, [larkspur, JSON.stringify(catalog)]);
    const audiences = (
      await alex.agent
        .put(`/v1/plugins/databases/${larkspur}/audiences`)
        .send({ audiences: [{ name: 'Support', teamIds: [success.id] }, { name: 'Finance', teamIds: [finance.id] }] })
        .expect(200)
    ).body as Json[];
    audience = Object.fromEntries(audiences.map((row) => [row.name, row.id]));
    // Everyone sees ids; Support sees emails, Finance sees them masked, the default audience not at all. Phones are hidden.
    await rules([
      { schema: 'public', table: 'contacts', column: 'id', default: 'visible', audiences: { [audience.Support!]: 'visible', [audience.Finance!]: 'visible' } },
      { schema: 'public', table: 'contacts', column: 'email', default: 'hidden', audiences: { [audience.Support!]: 'visible', [audience.Finance!]: 'masked' }, mask: 'email' },
    ]);
    // query_source asks by default; this workspace allows it, so the calls run at once.
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'query_source', rule: 'allowed' }).expect(200);

    chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Contacts' }).expect(201)).body.id;
    await alex.agent
      .put(`/v1/chats/${chatId}/members`)
      .send({
        people: [
          { userId: rowan.userId, access: 'reply' },
          { userId: reese.userId, access: 'view' },
          { userId: sam.userId, access: 'reply' },
          { userId: dana.userId, access: 'view' },
        ],
      })
      .expect(200);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await worker?.stop();
    await t?.close();
  });

  let rowanRun: string;
  let rowanAnswer: Json;

  it('shows the answer with the step, masked as the person got it, to them and to readers at least as open', async () => {
    rowanRun = await ask(rowan, 'Who are our contacts?');
    const client = await mcpFor(rowanRun);
    await emit(rowanRun, 'run.started', {});
    await waitForStatus(rowanRun, 'running');
    await emitStored(rowanRun, 'step.started', step('q1', 'query_source', { source: 'Larkspur', sql: SQL }));

    // A reader following the run live gets the answer too (it reaches them from the table, not over Redis).
    const live = await fetch(`${t.url}/v1/runs/${rowanRun}/events?since=${await lastSeq(rowanRun)}`, { headers: { authorization: `Bearer ${reese.key}` } });
    const liveText = live.text();

    const result = await call(client, 'query_source', { source: 'Larkspur', sql: SQL });
    expect(result.rows).toEqual([
      [1, 'a•••@quillfeather.example'],
      [2, 'b•••@marrowby.example'],
    ]);
    expect(await answersOf(rowanRun)).toHaveLength(1);
    await emitStored(rowanRun, 'step.finished', { stepId: 'q1', status: 'ok', summary: 'Done' });
    // The step took the answer: nothing is left waiting.
    expect(await answersOf(rowanRun)).toEqual([]);
    await emit(rowanRun, 'message.completed', { text: 'Two contacts, emails masked for you.' });
    await finish(rowanRun, 'Two contacts.');

    rowanAnswer = (await finishedStep(rowan, rowanRun, 'q1')).answer;
    expect(rowanAnswer).toEqual({
      tool: 'query_source',
      source: { id: larkspur, name: 'Larkspur' },
      sql: SQL,
      columns: [
        { name: 'id', type: 'int8', masked: false },
        { name: 'email', type: 'text', masked: true },
      ],
      rows: [
        [1, 'a•••@quillfeather.example'],
        [2, 'b•••@marrowby.example'],
      ],
      rowCount: 2,
      shown: 2,
      truncated: false,
      audience: { id: audience.Finance, name: 'Finance' },
      elapsedMs: 12,
    });
    // Reese has the same levels; Sam (Support) sees emails in full, so he may see the masked ones: the same rows.
    for (const reader of [reese, sam]) expect((await finishedStep(reader, rowanRun, 'q1')).answer).toEqual(rowanAnswer);
    const liveEvents = parseSse(await liveText);
    expect(liveEvents.find((e) => e.event === 'step.finished')!.data.answer).toEqual(rowanAnswer);

    // The API's own fields never reach a client, and the answer stays out of the run itself.
    const seen = JSON.stringify(await events(rowan, rowanRun));
    for (const field of ['answerKey', 'answerUse', 'sourceUses', '"roots"', 'reload']) expect(seen).not.toContain(field);
    expect(JSON.stringify(await run(rowanRun))).not.toContain('quillfeather');
  });

  it('gives a stricter reader the hidden marker, never the rows or the column names, in events, the run and search', async () => {
    // Dana is the default audience, which doesn't see emails.
    for (const reader of [dana]) {
      const seen = await events(reader, rowanRun);
      expect(seen.find((e) => e.event === 'step.finished')!.data).toEqual({ seq: expect.any(Number), stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
      expect(seen.find((e) => e.event === 'step.started')!.data).toEqual({ seq: expect.any(Number), stepId: 'q1', hidden: true, dataSource: 'Larkspur' });
      const text = JSON.stringify(seen);
      for (const leak of ['quillfeather', '•••', 'email', '"columns"', 'answer', 'SELECT']) expect(text).not.toContain(leak);
      expect(JSON.stringify(await run(rowanRun, reader))).not.toContain('quillfeather');
    }
    // Answers are never searched: not even their own person finds a value from one.
    for (const reader of [rowan, dana]) {
      const hits = (await reader.agent.get(`/v1/workspaces/${ws}/search?q=quillfeather`).expect(200)).body.results as Json[];
      expect(hits).toEqual([]);
    }
  });

  it('compares levels at query time with the reader’s now: tightening Finance hides the answer from Rowan too', async () => {
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'hidden' } }]);
    for (const reader of [rowan, reese]) {
      const finished = await finishedStep(reader, rowanRun, 'q1');
      expect(finished).toEqual({ seq: expect.any(Number), stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
    }
    expect((await finishedStep(sam, rowanRun, 'q1')).answer).toEqual(rowanAnswer);
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'masked' } }]);
    expect((await finishedStep(rowan, rowanRun, 'q1')).answer).toEqual(rowanAnswer);
  });

  it('keeps the first 200 rows of a long answer and says how many came back, and at most 256 KB', async () => {
    const runId = await ask(rowan, 'All of them');
    const client = await mcpFor(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');

    worker.state.rows = () => Array.from({ length: 250 }, (_, i): [number, string] => [i + 1, `person${i + 1}@quillfeather.example`]);
    await emitStored(runId, 'step.started', step('many', 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 250` }));
    expect((await call(client, 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 250`, maxRows: 1000 })).rows).toHaveLength(250);
    await emitStored(runId, 'step.finished', { stepId: 'many', status: 'ok', summary: 'Done' });

    worker.state.rows = () => Array.from({ length: 120 }, (_, i): [number, string] => [i + 1, `${'x'.repeat(4000)}${i}@quillfeather.example`]);
    await emitStored(runId, 'step.started', step('wide', 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 120` }));
    await call(client, 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 120`, maxRows: 1000 });
    await emitStored(runId, 'step.finished', { stepId: 'wide', status: 'ok', summary: 'Done' });
    worker.state.rows = () => CONTACTS;
    await finish(runId, 'Done.');

    const many = (await finishedStep(rowan, runId, 'many')).answer;
    expect(many).toMatchObject({ rowCount: 250, shown: 200 });
    expect(many.rows).toHaveLength(200);
    expect(many.rows[199]).toEqual([200, 'p•••@quillfeather.example']);
    // Rowan's wide emails come back masked, so short: all 120 fit.
    const wide = (await finishedStep(rowan, runId, 'wide')).answer;
    expect(wide).toMatchObject({ rowCount: 120, shown: 120 });
    expect(wide.rows[0]).toEqual([1, 'x•••@quillfeather.example']);
    expect(Buffer.byteLength(JSON.stringify(many))).toBeLessThanOrEqual(256 * 1024);

    // Sam (Support) sees emails in full: his wide rows are big, and the answer stops at 256 KB.
    const samRun = await ask(sam, 'Wide ones');
    const samClient = await mcpFor(samRun);
    await emit(samRun, 'run.started', {});
    await waitForStatus(samRun, 'running');
    worker.state.rows = () => Array.from({ length: 120 }, (_, i): [number, string] => [i + 1, `${'x'.repeat(4000)}${i}@quillfeather.example`]);
    await emitStored(samRun, 'step.started', step('wide', 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 120` }));
    await call(samClient, 'query_source', { source: 'Larkspur', sql: `${SQL} LIMIT 120`, maxRows: 1000 });
    await emitStored(samRun, 'step.finished', { stepId: 'wide', status: 'ok', summary: 'Done' });
    worker.state.rows = () => CONTACTS;
    await finish(samRun, 'Done.');
    const big = (await finishedStep(sam, samRun, 'wide')).answer;
    expect(big.rowCount).toBe(120);
    expect(big.shown).toBeLessThan(120);
    expect(big.rows).toHaveLength(big.shown);
    expect(Buffer.byteLength(JSON.stringify(big))).toBeLessThanOrEqual(256 * 1024);
    // Rowan (Finance) can't see Sam's full emails: his step is hidden from her, rows and all.
    expect(await finishedStep(rowan, samRun, 'wide')).toEqual({ seq: expect.any(Number), stepId: 'wide', status: 'ok', hidden: true, dataSource: 'Larkspur' });
  });

  it("shows describe_source's columns, and keeps nothing that no step returned", async () => {
    const runId = await ask(rowan, 'What is in Larkspur?');
    const client = await mcpFor(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    await emitStored(runId, 'step.started', step('d1', 'describe_source', { source: 'Larkspur', table: 'contacts' }));
    await call(client, 'describe_source', { source: 'Larkspur', table: 'contacts' });
    await emitStored(runId, 'step.finished', { stepId: 'd1', status: 'ok', summary: 'Done' });
    // A query whose step failed (the agent never got its result, say): nothing is shown for it.
    await emitStored(runId, 'step.started', step('q2', 'query_source', { source: 'Larkspur', sql: SQL }));
    await call(client, 'query_source', { source: 'Larkspur', sql: SQL });
    await emitStored(runId, 'step.finished', { stepId: 'q2', status: 'error', summary: 'The call timed out' });
    expect(await answersOf(runId)).toHaveLength(1);
    await finish(runId, 'Described.');
    // What no step took goes when the run ends.
    expect(await answersOf(runId)).toEqual([]);

    expect((await finishedStep(reese, runId, 'd1')).answer).toEqual({
      tool: 'describe_source',
      source: { id: larkspur, name: 'Larkspur' },
      audience: { id: audience.Finance, name: 'Finance' },
      table: 'contacts',
      tables: [
        {
          name: 'contacts',
          rows: 2,
          columns: [
            { name: 'id', masked: false, type: 'int8' },
            { name: 'email', masked: true, type: 'text' },
          ],
        },
      ],
      tableCount: 1,
    });
    expect((await finishedStep(rowan, runId, 'q2')).answer).toBeUndefined();
    expect(await finishedStep(dana, runId, 'd1')).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    expect(JSON.stringify(await events(dana, runId))).not.toContain('email');

    // A call with an API key (no run) keeps nothing. (Counted before and after: other suites share the table.)
    const count = async () => (await t.db.query(`SELECT count(*)::int AS n FROM run_source_answers`)).rows[0].n as number;
    const before = await count();
    const keyed = new Client({ name: 'tests', version: '0.0.1' });
    clients.push(keyed);
    await keyed.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${rowan.key}` } } }));
    await call(keyed, 'describe_source', { source: 'Larkspur' });
    expect(await count()).toBe(before);
  });
});
