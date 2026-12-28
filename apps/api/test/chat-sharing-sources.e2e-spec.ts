// Data sources in shared chats (contracts/chat-sharing.md, "Hidden parts"): a chat run's
// `query_source` and `describe_source` steps, and everything after them, are hidden from a reader
// unless their levels on the source now are at least as open, on every column, as the levels the
// look saw (recorded at the step and when the call ran). The test plays the agent runner; sources
// are set up through the REST API with their tables written straight to the database (no database
// is queried).
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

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

/** A recorded look: `<sourceId>:<audience>:<levelsId>`. */
const lookKey = (sourceId: string, audienceKey: string) => expect.stringMatching(new RegExp(`^${sourceId}:${audienceKey}:[0-9a-f]{32}$`));
/** A look's key without its levels id. */
const withoutLevels = (key: string) => key.split(':').slice(0, 2).join(':');

const catalog = (table: string, columns: string[]) => ({
  tables: [{ schema: 'public', name: table, kind: 'table', rows: 2, columns: columns.map((name) => ({ name, type: 'text', nullable: true, primaryKey: name === 'id' })) }],
  truncated: false,
});

describe('data sources in shared chats (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner, in every team she made: Support on Larkspur. */
  let alex: Person;
  /** Customer data and Customer success: Support. */
  let sam: Person;
  /** Customer data and Finance: Finance. */
  let rowan: Person;
  /** Customer data and Finance: Finance too. */
  let reese: Person;
  /** Customer data only: the default audience. */
  let dana: Person;
  /** General only: can't open Customer data. */
  let max: Person;
  /** Admin in no team: opens every folder, the default audience everywhere. */
  let jamie: Person;
  let data: Json;
  let success: Json;
  let finance: Json;
  let larkspur: string;
  let ledger: string;
  let audience: Record<string, string>;
  let chatId: string;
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
  const addTo = (group: Json, person: Person) => alex.agent.post(`/v1/workspaces/${ws}/teams/${group.id}/members`).send({ userId: person.userId }).expect(204);
  const takeOff = (group: Json, person: Person) => alex.agent.delete(`/v1/workspaces/${ws}/teams/${group.id}/members/${person.userId}`).expect(204);
  const source = async (name: string, teamId: string, table: string, columns: string[]) => {
    const created = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name, kind: 'postgres', teamId, connection: { host: 'db.acme.example', database: 'crm', user: 'otterflo_reader', password: 'local-only-password' } })
      .expect(201);
    await t.db.query(`UPDATE sources SET catalog = $2 WHERE id = $1`, [created.body.id, JSON.stringify(catalog(table, columns))]);
    return created.body.id as string;
  };
  const rules = (columns: Json[]) => alex.agent.patch(`/v1/plugins/databases/${larkspur}/rules`).send({ columns }).expect(200);
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  const messagesOf = async (person: Person, runId: string) =>
    ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((m) => m.role === 'assistant' && m.runId === runId);
  const stepOf = async (person: Person, runId: string, stepId: string) =>
    (await events(person, runId)).find((e) => e.event === 'step.started' && e.data.stepId === stepId)!.data;
  const ask = async (person: Person, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const finish = async (runId: string, summary: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  };
  const query = (stepId: string, input?: Json) => ({ stepId, tool: { name: 'query_source', server: 'otterflo' }, title: 'Query Larkspur', ...(input ? { input } : {}) });

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme Software')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    rowan = await join(await t.signUp('Rowan Alder'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    max = await join(await t.signUp('Max Wood'), 'member');
    jamie = await join(await t.signUp('Jamie Fox'), 'admin');
    data = await team('Customer data', 'indigo', [sam, rowan, reese, dana]);
    success = await team('Customer success', 'orange', [sam]);
    finance = await team('Finance', 'red', [rowan, reese]);

    larkspur = await source('Larkspur', data.id, 'contacts', ['id', 'email']);
    const audiences = (
      await alex.agent
        .put(`/v1/plugins/databases/${larkspur}/audiences`)
        .send({ audiences: [{ name: 'Support', teamIds: [success.id] }, { name: 'Finance', teamIds: [finance.id] }] })
        .expect(200)
    ).body as Json[];
    audience = Object.fromEntries(audiences.map((row) => [row.name, row.id]));
    // Everyone sees ids; Support sees emails, Finance sees them masked, the default audience not at all.
    await rules([
      { schema: 'public', table: 'contacts', column: 'id', default: 'visible', audiences: { [audience.Support!]: 'visible', [audience.Finance!]: 'visible' } },
      { schema: 'public', table: 'contacts', column: 'email', default: 'hidden', audiences: { [audience.Support!]: 'visible', [audience.Finance!]: 'masked' }, mask: 'email' },
    ]);
    ledger = await source('Ledger', finance.id, 'invoices', ['id', 'amount']);
    await alex.agent
      .patch(`/v1/plugins/databases/${ledger}/rules`)
      .send({ columns: [{ schema: 'public', table: 'invoices', column: 'id', default: 'visible' }, { schema: 'public', table: 'invoices', column: 'amount', default: 'visible' }] })
      .expect(200);

    chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Contacts' }).expect(201)).body.id;
    await alex.agent
      .put(`/v1/chats/${chatId}/members`)
      .send({
        people: [
          { userId: sam.userId, access: 'reply' },
          { userId: rowan.userId, access: 'reply' },
          { userId: reese.userId, access: 'view' },
          { userId: dana.userId, access: 'reply' },
          { userId: max.userId, access: 'view' },
          { userId: jamie.userId, access: 'view' },
        ],
      })
      .expect(200);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  let rowanRun: string;

  it('shows a query to readers of the same audience or a more open one, and hides it and what followed from stricter ones', async () => {
    rowanRun = await ask(rowan, 'Who are our contacts?');
    await emit(rowanRun, 'run.started', {});
    const approvalId = randomUUID();
    const input = { source: 'larkspur', sql: 'SELECT id, email FROM contacts' };
    await emit(rowanRun, 'approval.requested', { approval: { id: approvalId, tool: 'query_source', title: 'Query Larkspur', details: 'Otterflo wants to query Larkspur.', input } });
    await waitForStatus(rowanRun, 'waiting_approval');
    await emit(rowanRun, 'approval.resolved', { approvalId, decision: 'allow_once', by: { userId: rowan.userId, name: 'Rowan Alder' } });
    await emit(rowanRun, 'step.started', query('q1', input));
    await emit(rowanRun, 'step.finished', { stepId: 'q1', status: 'ok', summary: '2 rows' });
    await emit(rowanRun, 'message.completed', { text: 'Two contacts: a•••@quillfeather.example and b•••@marrowby.example.' });
    await finish(rowanRun, 'Two contacts, emails masked.');

    // The step is pinned to the source's folder, as Rowan's audience (the name matched in any case),
    // with the levels Finance had: ids visible, emails masked.
    const recorded = (await t.db.query(`SELECT kind, roots, sources FROM run_roots WHERE run_id = $1 ORDER BY seq`, [rowanRun])).rows;
    expect(recorded).toEqual([
      { kind: 'approval', roots: [data.rootId], sources: [lookKey(larkspur, audience.Finance!)] },
      { kind: 'step', roots: [data.rootId], sources: [lookKey(larkspur, audience.Finance!)] },
    ]);
    const levelsId = (recorded[1].sources[0] as string).split(':')[2];
    expect((await t.db.query(`SELECT source_id, audience_key, levels FROM source_level_sets WHERE id = $1`, [levelsId])).rows).toEqual([
      { source_id: larkspur, audience_key: audience.Finance, levels: { public: { contacts: { id: 'visible', email: 'masked:email' } } } },
    ]);

    // Rowan and Reese (Finance, the same audience), Sam and Alex (Support, more open) see it all.
    for (const reader of [rowan, reese, sam, alex]) {
      expect((await stepOf(reader, rowanRun, 'q1')).title).toBe('Query Larkspur');
      expect((await messagesOf(reader, rowanRun))[0]!.content).toContain('quillfeather');
      expect((await run(rowanRun, reader)).summary).toBe('Two contacts, emails masked.');
    }
    // Dana (the default audience, which doesn't see emails) and Jamie (an admin in no team) don't.
    for (const reader of [dana, jamie]) {
      expect(await stepOf(reader, rowanRun, 'q1')).toEqual({ seq: expect.any(Number), stepId: 'q1', hidden: true, dataSource: 'Larkspur' });
      const [message] = await messagesOf(reader, rowanRun);
      expect(message).toMatchObject({ content: '', hidden: true, sources: [], dataSources: ['Larkspur'] });
      expect((await run(rowanRun, reader)).summary).toBeNull();
      const seen = await events(reader, rowanRun);
      expect(seen.find((e) => e.event === 'approval.requested')!.data.approval).toMatchObject({ id: approvalId, hidden: true, sources: [], dataSources: ['Larkspur'] });
      expect(seen.find((e) => e.event === 'approval.requested')!.data.approval.input).toBeUndefined();
      expect(seen.find((e) => e.event === 'step.finished')!.data).toEqual({ seq: expect.any(Number), stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
      expect(seen.find((e) => e.event === 'message.completed')!.data).toEqual({ seq: expect.any(Number), messageId: message!.id, hidden: true, sources: [], dataSources: ['Larkspur'] });
      expect(seen.find((e) => e.event === 'run.finished')!.data).toMatchObject({ summary: null, hidden: true, sources: [], dataSources: ['Larkspur'] });
      const text = JSON.stringify(seen);
      expect(text).not.toContain('quillfeather');
      expect(text).not.toContain('sourceUses');
      expect(text).not.toContain('"roots"');
    }
    // Max can't open Customer data at all: the folder hides the step, and both hide the message.
    expect(await stepOf(max, rowanRun, 'q1')).toEqual({ seq: expect.any(Number), stepId: 'q1', hidden: true, source: 'Customer data' });
    expect((await messagesOf(max, rowanRun))[0]).toMatchObject({ hidden: true, sources: ['Customer data'], dataSources: ['Larkspur'] });

    // Share-check counts the step and the message for each data source.
    const check = await alex.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [dana.userId, reese.userId] }).expect(200);
    expect(check.body.people).toEqual([
      { userId: dana.userId, hidden: [], dataSources: [{ sourceId: larkspur, name: 'Larkspur', items: 2 }], plugins: [] },
      { userId: reese.userId, hidden: [], dataSources: [], plugins: [] },
    ]);

    // Search finds the reply for Rowan, never for Dana.
    const search = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search?q=quillfeather&kind=chat`).expect(200)).body.results as Json[]).filter((hit) => hit.chatId === chatId);
    await eventually(async () => ((await search(rowan)).length ? true : undefined));
    expect(await search(sam)).toHaveLength(1);
    expect(await search(dana)).toEqual([]);
    expect(await search(jamie)).toEqual([]);

    // Dana's own run: the agent reads the chat as Dana does, without Rowan's reply.
    const danaRun = await ask(dana, 'And what do you see?');
    const history = JSON.stringify((await contextOf(danaRun)).history);
    expect(history).toContain('Who are our contacts?');
    expect(history).not.toContain('quillfeather');
    await emit(danaRun, 'run.started', {});
    await finish(danaRun, 'Nothing.');
  });

  it('keeps the answer to a card asked after a query from readers the query is hidden from', async () => {
    /** The run asks Rowan with a card, and waits for the answer at its turn's end. */
    const asks = async (runId: string, key: string, title: string) => {
      const { mcp } = await contextOf(runId);
      await waitForStatus(runId, 'running');
      const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
      const options = [{ label: 'Marrowby', primary: true }, { label: 'Quillfeather' }];
      const asked = (await client.callTool({ name: 'ask_person', arguments: { id: key, title, options } })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(asked.isError).toBeFalsy();
      return JSON.parse(asked.content[0]!.text).card.approvalId as string;
    };
    const says = (id: string, message: string) => rowan.agent.post(`/v1/approvals/${id}`).send({ decision: 'allow_once', message }).expect(200);
    const queried = async (content: string) => {
      const runId = await ask(rowan, content);
      await emit(runId, 'run.started', {});
      await emit(runId, 'step.started', query('q1', { source: 'larkspur', sql: 'SELECT id, email FROM contacts' }));
      return runId;
    };
    // It ends before the answer, which starts the chat's next run.
    const runId = await queried('Write to our contacts');
    const id = await asks(runId, 'first-letter', 'Who gets the first letter?');
    await finish(runId, 'Asked.');
    await says(id, 'Marrowby');
    const answerFor = async (person: Person) =>
      ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((message) => message.role === 'user').at(-1)!;
    const answer = await answerFor(rowan);
    expect(answer.content).toBe('Marrowby (on first-letter)');
    await emit(answer.runId, 'run.started', {});
    await finish(answer.runId, 'Marrowby has it.');

    // Reese is Finance as Rowan is, and Alex sees more. Jamie opens every folder, and sees less of the source.
    for (const reader of [reese, alex]) expect(await answerFor(reader)).toEqual(answer);
    expect(await answerFor(jamie)).toEqual({ ...answer, content: 'A message about something hidden from you', hidden: true, sources: [], dataSources: ['Larkspur'] });
    expect((await run(answer.runId, jamie)).summary).toBeNull();
    expect((await run(answer.runId, reese)).summary).toBe('Marrowby has it.');
    const search = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search?q=first-letter&kind=chat`).expect(200)).body.results as Json[]).filter((hit) => hit.chatId === chatId);
    await eventually(async () => ((await search(rowan)).length ? true : undefined));
    expect(await search(jamie)).toEqual([]);
    const danaRun = await ask(dana, 'What went out?');
    expect(JSON.stringify((await contextOf(danaRun)).history)).not.toMatch(/marrowby|first-letter/i);
    await emit(danaRun, 'run.started', {});
    await finish(danaRun, 'Nothing.');

    // The chat's next run waits for an answer of its own when the earlier one's comes: that wakes it, and it was told it too.
    const earlier = await queried('And the second letter?');
    const second = await asks(earlier, 'second-letter', 'Who gets the second letter?');
    await finish(earlier, 'Asked.');
    const next = await ask(rowan, 'Plan the week');
    await emit(next, 'run.started', {});
    await asks(next, 'which-day', 'Which day?');
    const parked = await fetch(`${t.url}/internal/runs/${next}/turn-ended`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ turn: 1, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 60 }, spentCents: 0, summary: null }),
    });
    expect(await parked.json()).toEqual({ next: 'park' });
    await waitForStatus(next, 'waiting_helpers');
    await says(second, 'Quillfeather');
    await waitForStatus(next, 'queued');
    await emit(next, 'run.started', { turn: 2 });
    await finish(next, 'Quillfeather has it.');
    expect((await run(next, jamie)).summary).toBeNull();
    expect((await run(next, reese)).summary).toBe('Quillfeather has it.');
  });

  it("compares readers' levels now with what the query saw: a rule change after the fact applies, both ways", async () => {
    const contentFor = async (person: Person) => (await messagesOf(person, rowanRun))[0]!;
    // Support's emails hidden: Sam no longer sees emails even masked, as the query did.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Support!]: 'hidden' } }]);
    expect(await contentFor(sam)).toMatchObject({ hidden: true, dataSources: ['Larkspur'] });
    expect(await stepOf(sam, rowanRun, 'q1')).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    // Reese is in Finance, the audience the query ran as, with its levels unchanged.
    expect((await contentFor(reese)).content).toContain('quillfeather');
    // The default audience sees emails now (visible beats masked): Dana sees the reply.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', default: 'visible' }]);
    expect((await contentFor(dana)).content).toContain('quillfeather');
    expect((await run(rowanRun, dana)).summary).toBe('Two contacts, emails masked.');
    // Back as they were.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', default: 'hidden', audiences: { [audience.Support!]: 'visible' } }]);
    expect((await contentFor(sam)).content).toContain('quillfeather');
    expect(await contentFor(dana)).toMatchObject({ hidden: true });
  });

  it('hides it from the very audience it ran as once that audience is tightened, and shows it again once loosened', async () => {
    const contentFor = async (person: Person) => (await messagesOf(person, rowanRun))[0]!;
    // Finance's emails hidden: Reese is still Finance, but Finance no longer sees what the query saw.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'hidden' } }]);
    expect(await contentFor(reese)).toMatchObject({ content: '', hidden: true, dataSources: ['Larkspur'] });
    expect(await stepOf(reese, rowanRun, 'q1')).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    expect((await run(rowanRun, reese)).summary).toBeNull();
    // Rowan ran it, and is Finance too: hidden from her as well. The search for it finds nothing.
    expect(await contentFor(rowan)).toMatchObject({ hidden: true });
    const search = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search?q=quillfeather&kind=chat`).expect(200)).body.results as Json[]).filter((hit) => hit.chatId === chatId);
    expect(await search(reese)).toEqual([]);
    // A mask that shows less than the query's (the full mask, not the email mask) hides it too.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'masked' }, mask: 'full' }]);
    expect(await contentFor(reese)).toMatchObject({ hidden: true });
    // Loosened past what the query saw: Finance sees emails in full now, and the reply shows.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'visible' }, mask: 'email' }]);
    expect((await contentFor(reese)).content).toContain('quillfeather');
    expect((await stepOf(reese, rowanRun, 'q1')).title).toBe('Query Larkspur');
    expect(await search(reese)).toHaveLength(1);
    // Back as they were: the same levels as the query, so it shows.
    await rules([{ schema: 'public', table: 'contacts', column: 'email', audiences: { [audience.Finance!]: 'masked' } }]);
    expect((await contentFor(reese)).content).toContain('quillfeather');
  });

  it("covers describe_source, and counts what the call actually ran as when the person's audience changed", async () => {
    const runId = await ask(rowan, 'Describe Larkspur');
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    // The step is recorded as Finance; Rowan joins Customer success (Support) before the call runs.
    await emit(runId, 'step.started', { stepId: 'd1', tool: { name: 'describe_source', server: 'otterflo' }, title: 'Describe Larkspur', input: { source: larkspur } });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_roots WHERE run_id = $1`, [runId])).rowCount ? true : undefined));
    await addTo(success, rowan);
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    const described = (await client.callTool({ name: 'describe_source', arguments: { source: 'Larkspur', table: 'contacts' } })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(described.isError).toBeFalsy();
    expect(JSON.parse(described.content[0]!.text).audience).toBe('Support');
    // The call ran as Support, with Support's levels (emails visible), recorded before it ran.
    const calls = (await t.db.query(`SELECT source_id, audience_key, levels_id FROM run_source_calls WHERE run_id = $1`, [runId])).rows;
    expect(calls).toEqual([{ source_id: larkspur, audience_key: audience.Support, levels_id: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
    expect((await t.db.query(`SELECT levels FROM source_level_sets WHERE id = $1`, [calls[0].levels_id])).rows[0].levels).toEqual({
      public: { contacts: { id: 'visible', email: 'visible' } },
    });
    await emit(runId, 'step.finished', { stepId: 'd1', status: 'ok', summary: 'contacts: id, email' });
    await emit(runId, 'message.completed', { text: 'Larkspur has contacts with id and email.' });
    await finish(runId, 'Described.');
    await takeOff(success, rowan);

    // Reese is Finance, as the step was recorded, but the call ran as Support: hidden from her.
    expect(await stepOf(reese, runId, 'd1')).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    expect((await messagesOf(reese, runId))[0]).toMatchObject({ hidden: true, dataSources: ['Larkspur'] });
    // Sam is Support: he sees it. Rowan, back in Finance only, is stricter than the call now.
    expect((await stepOf(sam, runId, 'd1')).title).toBe('Describe Larkspur');
    expect((await messagesOf(sam, runId))[0]!.content).toBe('Larkspur has contacts with id and email.');
    expect(await stepOf(rowan, runId, 'd1')).toMatchObject({ hidden: true, dataSource: 'Larkspur' });

    // A call with an API key (no run) records nothing. (Counted before and after: other suites share the table.)
    const callCount = async () => (await t.db.query(`SELECT count(*)::int AS n FROM run_source_calls`)).rows[0].n as number;
    const before = await callCount();
    const keyed = new Client({ name: 'tests', version: '0.0.1' });
    clients.push(keyed);
    await keyed.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${alex.key}` } } }));
    expect(((await keyed.callTool({ name: 'describe_source', arguments: { source: 'Larkspur' } })) as { isError?: boolean }).isError).toBeFalsy();
    expect(await callCount()).toBe(before);
  });

  it("fails closed when a step doesn't say which source it reads", async () => {
    const runId = await ask(alex, 'Look at our data');
    await emit(runId, 'run.started', {});
    // A source by name: pinned to its folder, as Alex's audience (the default on Ledger).
    await emit(runId, 'step.started', query('ledger', { source: 'Ledger', sql: 'SELECT amount FROM invoices' }));
    // No source it can tell: every folder Alex opens, and every source she can query, as her audience.
    await emit(runId, 'step.started', query('nowhere', { source: 'Nowhere', sql: 'SELECT 1' }));
    await emit(runId, 'step.started', query('bare'));
    await emit(runId, 'message.completed', { text: 'Invoices total 40.' });
    await finish(runId, 'Totals.');

    const recorded = new Map(
      (await t.db.query(`SELECT ref, roots, sources FROM run_roots WHERE run_id = $1`, [runId])).rows.map((row) => [row.ref, row]),
    );
    expect(recorded.get('ledger')).toMatchObject({ roots: [finance.rootId], sources: [lookKey(ledger, 'default')] });
    expect([...recorded.get('nowhere').sources].map(withoutLevels).sort()).toEqual([`${larkspur}:${audience.Support}`, `${ledger}:default`].sort());
    expect(recorded.get('bare').roots.length).toBe(4);
    // Jamie opens every folder and is the default audience everywhere: the Ledger step is his to see,
    // the two that could have read Larkspur as Support are not.
    expect((await stepOf(jamie, runId, 'ledger')).title).toBe('Query Larkspur');
    // Neither can be placed, so neither names a source (or a folder) it may never have touched.
    for (const stepId of ['nowhere', 'bare']) {
      expect(await stepOf(jamie, runId, stepId)).toEqual({ seq: expect.any(Number), stepId, hidden: true, unplaced: true });
    }
    expect((await messagesOf(jamie, runId))[0]).toMatchObject({ hidden: true, sources: [], dataSources: ['Larkspur'] });
    // Alex reads her own run in full.
    expect((await messagesOf(alex, runId))[0]!.content).toBe('Invoices total 40.');
    // A deleted source: what looked at it stays hidden from everyone, its recorded levels gone with it.
    await alex.agent.delete(`/v1/plugins/databases/${ledger}`).expect(204);
    expect(await stepOf(jamie, runId, 'ledger')).toMatchObject({ hidden: true, dataSource: 'a deleted data source' });
  });
});
