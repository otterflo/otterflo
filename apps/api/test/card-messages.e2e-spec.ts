// A message about a write that waits for its person's yes, sent while the agent holds its call
// (contracts/plugins.md, "A message about a card"): the call stops waiting, so the agent reads the
// message at once, with what is in the card. That is neither a yes nor a no. The card waits on,
// until its own end or until the agent's newer one takes its place, and nothing goes out twice.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { eventually } from './setup/test-app.js';
import { type Answer, type Json, MAILBOX, type Person, WriteCards, type WritingRun } from './setup/write-cards.js';

// A write card holds its call for 50 seconds here (5 minutes by default): one that ends sooner was let go.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '50';
const SOON = 8_000;

const toFields = (flat: string[]): Record<string, string> => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, at) => [flat[at * 2]!, flat[at * 2 + 1]!]));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('a message about a write card whose agent waits (e2e)', () => {
  let c: WriteCards;

  /** An email whose agent waits for the answer: its call, and its card. */
  const held = async (run: WritingRun, subject: string, more: Json = {}, except: string[] = []) => {
    const call = c.email(run.client, { subject }, more);
    call.catch(() => undefined);
    return { call, card: await c.waitingCard(run.id, except) };
  };
  /** Says something to a run at work, about a card unless there is none. */
  const say = (run: Pick<WritingRun, 'id'>, content: string, card: string | null, person: Person = c.alex, more: Json = {}) =>
    person.agent.post(`/v1/runs/${run.id}/messages`).send({ content, delivery: 'steer', ...(card ? { about: { kind: 'approval', id: card } } : {}), ...more });
  /** What the agent answered with, when it was let go; it fails when the call is still open. */
  const letGo = (call: Promise<Answer>): Promise<Answer> => Promise.race([call, sleep(SOON).then(() => Promise.reject(new Error('Its call is still held')))]);
  /** Whether a call goes on waiting for longer than its holder takes to look again. */
  const stillHeld = (call: Promise<Answer>): Promise<boolean> => Promise.race([call.then(() => false), sleep(4_500).then(() => true)]);
  /** The messages a run's agent is given, in order. */
  const given = async (runId: string) => (await c.t.redis.xrange('otterflo:run-control', '-', '+')).map(([, flat]) => toFields(flat)).filter((one) => one.runId === runId && one.type === 'message');
  const callOf = async (id: string) => (await c.t.db.query(`SELECT outcome, error_code FROM plugin_calls WHERE approval_id = $1`, [id])).rows[0] as Json;
  const eventsOf = async (runId: string) => (await c.t.db.query(`SELECT type, data FROM run_events WHERE run_id = $1 ORDER BY seq`, [runId])).rows as Json[];
  const went = (subject: string) => c.subjects().filter((one) => one === subject).length;
  const askedForChange = (id: string, until = 'within 24 hours') =>
    `Alex Morgan wrote to you about it before answering: you get their message next. It still waits in their Inbox and goes out when they approve, ${until}. ` +
    `Don't send it again. To change it, call this again with replaces set to ${id}.`;

  beforeAll(async () => {
    c = await WriteCards.start();
  });
  afterAll(async () => {
    await c?.close();
  });

  it('is read by the agent at once, with what is in the card, which waits on for its yes', async () => {
    const run = await c.chatRun();
    const { call, card } = await held(run, 'A long one');
    const sent = (await say(run, 'Make it shorter', card.id).expect(201)).body as Json;
    expect((await letGo(call)).body).toEqual({ status: 'waiting', approvalId: card.id, message: askedForChange(card.id) });

    const [message, ...others] = await given(run.id);
    expect(others).toEqual([]);
    expect(message).toMatchObject({ messageId: sent.id, delivery: 'steer', name: 'Alex Morgan' });
    expect(message!.text).toMatch(/^Make it shorter\n\nAttached as what this message is about: the card "Send this email to riley@globex\.example\?" \(id [0-9a-f-]{36}, waiting for an answer\)\n/);
    expect(message!.text).toContain('"subject":"A long one"');
    expect(message!.text).toContain('Attached with that card: to change what it would send, call run_plugin_api again, as it should be, with replaces set to its id. The new card takes its place.');

    // No answer: the card is as it was, for as long as it was, and the run goes on.
    expect(await c.card(card.id)).toMatchObject({ status: 'pending', decision: null, message: null, decidedAt: null, expiresAt: card.expiresAt, plugin: { waiting: true }, outcome: { state: 'waiting' } });
    expect(await callOf(card.id)).toEqual({ outcome: 'waiting', error_code: null });
    await eventually(async () => ((await c.statusOf(run.id)) === 'running' ? true : undefined));
    const said = (await eventsOf(run.id)).filter((event) => event.type === 'approval.resolved');
    expect(said.map((event) => event.data)).toEqual([{ approvalId: card.id, status: 'waiting', decision: null, by: null, message: null }]);

    // Said again: nothing is held any more, so nothing more happens to it.
    await say(run, 'Much shorter', card.id).expect(201);
    expect(await given(run.id)).toHaveLength(2);

    // The agent never makes another, and its run ends: the card is still theirs to answer.
    await c.finish(run);
    expect(went('A long one')).toBe(0);
    await c.answer(card.id, { decision: 'allow_once' }).expect(200);
    await c.outcome(card.id, 'sent');
    expect(went('A long one')).toBe(1);
  });

  it('is what the agent changes the card for, again and again, and only the newest goes out', async () => {
    const run = await c.chatRun();
    const first = await held(run, 'Long');
    await say(run, 'Make it shorter', first.card.id).expect(201);
    await letGo(first.call);
    const second = await held(run, 'Shorter', { replaces: first.card.id }, [first.card.id]);
    expect(await c.card(first.card.id)).toMatchObject({ status: 'canceled', plugin: { replacedBy: second.card.id, waiting: true } });
    await say(run, 'Shorter still', second.card.id, c.alex, { delivery: 'follow_up' }).expect(201);
    expect((await letGo(second.call)).body).toMatchObject({ status: 'waiting', approvalId: second.card.id });
    const third = await held(run, 'Short', { replaces: second.card.id }, [first.card.id, second.card.id]);
    expect((await c.cards()).filter((card) => card.runId === run.id).map((card) => card.id)).toEqual([third.card.id]);
    await c.answer(third.card.id, { decision: 'allow_once' }).expect(200);
    expect((await third.call).body).toMatchObject({ status: 'done' });
    expect(['Long', 'Shorter', 'Short'].map(went)).toEqual([0, 0, 1]);
  });

  it('never loses a yes given at the same moment, nor sends it twice', async () => {
    for (let round = 0; round < 6; round++) {
      const run = await c.chatRun();
      const subject = `At once ${round}`;
      const { call, card } = await held(run, subject);
      const send = [() => say(run, 'Make it shorter', card.id).expect(201), () => c.answer(card.id, { decision: 'allow_once' }).expect(200)];
      await Promise.all((round % 2 ? send : send.reverse()).map((one) => Promise.resolve(one())));
      // Sent by the call that waited, or by the answer: the agent hears which.
      expect(['done', 'waiting']).toContain((await letGo(call)).body!.status);
      await c.outcome(card.id, 'sent');
      expect(went(subject)).toBe(1);
      expect(await given(run.id)).toHaveLength(1);
      // The change comes too late, and the agent hears that instead of asking anew.
      const late = await c.email(run.client, { subject: `${subject}, shorter` }, { replaces: card.id });
      expect(late.text).toMatch(/^The person you work for said yes to that card before you changed it, and it went out .+ Nothing new was asked/);
    }
  });

  it("is only its own person's, signed in, to the run that waits", async () => {
    const run = await c.chatRun();
    const blake = await c.t.signUp('Blake Parker');
    await c.t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [c.ws, blake.userId]);
    const people = [
      { userId: c.sam.userId, access: 'reply' },
      { userId: blake.userId, access: 'view' },
    ];
    await c.alex.agent.put(`/v1/chats/${run.chatId}/members`).send({ people }).expect(200);
    const { call, card } = await held(run, 'Not theirs');

    // Someone who may write here can't name the card, and doesn't learn that there is one.
    const refused = (await say(run, 'Make it shorter', card.id, c.sam).expect(400)).body;
    expect((await say(run, 'Make it shorter', randomUUID(), c.sam).expect(400)).body).toEqual(refused);
    // What they do say waits for a run of its own.
    expect((await say(run, 'Make it shorter', null, c.sam).expect(201)).body).toMatchObject({ runId: null });
    // Someone who may only read says nothing here.
    await say(run, 'Make it shorter', card.id, blake).expect(403);
    // Neither does a key speak for its person, nor a run of theirs in another chat, nor words about something else.
    const { key } = (await c.alex.agent.post(`/v1/workspaces/${c.ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body;
    const byKey = await fetch(`${c.t.url}/v1/runs/${run.id}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Make it shorter', delivery: 'steer', about: { kind: 'approval', id: card.id } }),
    });
    expect([201, 400]).toContain(byKey.status);
    const elsewhere = await c.chatRun();
    await say(elsewhere, 'Make it shorter', card.id).expect(201);
    await say(run, 'How far are you?', null).expect(201);
    expect(await stillHeld(call)).toBe(true);
    expect((await c.card(card.id)).plugin).not.toHaveProperty('waiting');

    await say(run, 'Make it shorter', card.id).expect(201);
    expect((await letGo(call)).body).toMatchObject({ status: 'waiting' });

    // The change is their own agent's to make: a run of Sam's in the same chat can't touch the card.
    await c.finish(run);
    const { runId } = (await eventually(async () => (await c.t.db.query(`SELECT id AS "runId" FROM runs WHERE chat_id = $1 AND started_by = $2`, [run.chatId, c.sam.userId])).rows[0])) as Json;
    const theirs = await c.atWork(runId, run.chatId, null);
    await c.addMailbox(c.sam, 'sam@acme.example');
    const tried = await c.tool(theirs.client, 'run_plugin_api', { api: 'imap.send', plugin: 'sam@acme.example', input: { to: ['riley@globex.example'], subject: 'Mine', text: 'Hi' }, replaces: card.id });
    expect(tried.text).toMatch(/^There is no card .+ here to change\./);
    expect((await c.card(card.id)).status).toBe('pending');
  });

  it('leaves every other kind of card held, as an answer is all that ends those', async () => {
    const chat = await c.newChat();
    await c.alex.agent.put(`/v1/workspaces/${c.ws}/tool-rules`).send({ tool: 'write_file', rule: 'ask', personal: true }).expect(200);
    const run = await c.chatRun(c.alex, chat);
    const call = c.tool(run.client, 'write_file', { path: '/General/notes.md', content: 'Notes' });
    call.catch(() => undefined);
    const card = await eventually(async () => (await c.cards()).find((one) => one.runId === run.id));
    await say(run, 'Make it shorter', card.id).expect(201);
    expect(await stillHeld(call)).toBe(true);
    expect(await c.card(card.id)).toMatchObject({ status: 'pending', plugin: null });
    await c.answer(card.id, { decision: 'deny', message: 'Not now.' }).expect(200);
    expect((await call).text).toContain('said no to write_file: Not now.');
    await c.alex.agent.delete(`/v1/workspaces/${c.ws}/tool-rules/write_file?personal=true`).expect(204);
  });

  it('says how a card ended that was answered before the message', async () => {
    const run = await c.chatRun();
    const { call, card } = await held(run, 'Turned down');
    await c.answer(card.id, { decision: 'deny', message: 'Too long.' }).expect(200);
    expect((await letGo(call)).result).toMatchObject({ isError: true, _meta: { otterflo: { approval: 'denied' } } });
    await say(run, 'Make it shorter', card.id).expect(201);
    expect((await given(run.id))[0]!.text).toContain('turned down, saying "Too long."');
    expect((await given(run.id))[0]!.text).not.toContain('to change what it would send');
    expect(await c.card(card.id)).toMatchObject({ status: 'denied', outcome: { state: 'denied' } });
    expect((await c.card(card.id)).plugin).not.toHaveProperty('waiting');
  });

  it('wakes a held call without making it look again and again', async () => {
    const run = await c.chatRun();
    const { call, card } = await held(run, 'Woken for nothing');
    const looks = vi.spyOn(c.t.app.get(DataSource), 'query');
    await c.t.redis.publish('otterflo:mcp-approvals', JSON.stringify({ approvalId: card.id }));
    await sleep(3_000);
    const seen = looks.mock.calls.filter(([sql, params]) => sql.includes('FROM "approvals" WHERE "id" = ANY') && JSON.stringify(params).includes(card.id)).length;
    looks.mockRestore();
    expect(seen).toBeGreaterThan(0);
    expect(seen).toBeLessThan(6);
    await c.answer(card.id, { decision: 'deny' }).expect(200);
    await letGo(call);
  });

  it('acts on an answer itself when the server that held the call is gone', async () => {
    const run = await c.chatRun();
    // Only its key is left of a server that died: nobody waits on these two calls any more.
    const left = async (subject: string, except: string[] = []) => {
      const { call, card } = await held(run, subject, {}, except);
      await say(run, 'Wait for me', card.id).expect(201);
      await letGo(call);
      await c.t.redis.set(`otterflo:plugins:held:${card.id}`, '1', 'EX', 300);
      return card.id as string;
    };
    const yes = await left('Left behind');
    const no = await left('Left out', [yes]);
    await c.answer(yes, { decision: 'allow_once' }).expect(200);
    await c.answer(no, { decision: 'deny' }).expect(200);
    expect((await c.card(yes)).outcome).toMatchObject({ state: 'sending', reason: null });
    await eventually(async () => ((await c.card(yes)).outcome.state === 'sent' ? true : undefined), 20_000);
    await eventually(async () => ((await callOf(no)).outcome === 'denied' ? true : undefined));
    expect(['Left behind', 'Left out'].map(went)).toEqual([1, 0]);
  });

  describe('a card too big to keep, whose files are in its call alone', () => {
    const FILE = Buffer.alloc(150_000, 'The plans, floor by floor. ').toString('base64');
    const plans = async (run: WritingRun, subject: string, more: Json = {}, except: string[] = []) => {
      const input = { to: ['riley@globex.example'], subject, text: 'The plans are attached.', attachments: [{ filename: 'plans.pdf', mimeType: 'application/pdf', contentBase64: FILE }] };
      const call = c.tool(run.client, 'run_plugin_api', { api: 'imap.send', plugin: MAILBOX, input, ...more });
      call.catch(() => undefined);
      return { call, card: await c.waitingCard(run.id, except) };
    };

    it('is held on here once its agent went on, so a yes before its end still sends it whole', async () => {
      const run = await c.chatRun();
      const { call, card } = await plans(run, 'The plans');
      expect(card.plugin.tooBig).toBe(true);
      await say(run, 'Say when we need an answer', card.id).expect(201);
      expect((await letGo(call)).body).toEqual({ status: 'waiting', approvalId: card.id, message: askedForChange(card.id, 'within 1 minute') });
      await eventually(async () => ((await c.statusOf(run.id)) === 'running' ? true : undefined));
      expect(await c.card(card.id)).toMatchObject({ status: 'pending', expiresAt: card.expiresAt });
      await c.finish(run);
      await c.answer(card.id, { decision: 'allow_once' }).expect(200);
      await c.outcome(card.id, 'sent');
      expect(c.mail.sent.filter((mail) => mail.subject === 'The plans')).toMatchObject([{ attachments: [{ filename: 'plans.pdf', size: 150_000 }] }]);
    });

    it('goes when the newer one takes its place, or is turned down, or when its time is over', async () => {
      const run = await c.chatRun();
      const first = await plans(run, 'Plans, long');
      await say(run, 'Make it shorter', first.card.id).expect(201);
      await letGo(first.call);
      const second = await plans(run, 'Plans, short', { replaces: first.card.id }, [first.card.id]);
      expect(await c.card(first.card.id)).toMatchObject({ status: 'canceled', plugin: { replacedBy: second.card.id } });
      expect(await callOf(first.card.id)).toEqual({ outcome: 'canceled', error_code: 'replaced' });
      await say(run, 'Hold on', second.card.id).expect(201);
      await letGo(second.call);
      await c.answer(second.card.id, { decision: 'deny', message: 'Not today.' }).expect(200);
      await eventually(async () => ((await callOf(second.card.id)).outcome === 'denied' ? true : undefined));

      const last = await plans(run, 'Plans, late', {}, [first.card.id, second.card.id]);
      await say(run, 'Wait for me', last.card.id).expect(201);
      await letGo(last.call);
      const ended = await eventually(async () => ((await c.card(last.card.id)).status === 'expired' ? await c.card(last.card.id) : undefined), 55_000);
      expect(ended.outcome).toMatchObject({ state: 'expired', reason: expect.stringMatching(/too big to keep/) });
      await eventually(async () => ((await callOf(last.card.id)).outcome === 'expired' ? true : undefined));
      expect((await c.answer(last.card.id, { decision: 'allow_once' }).expect(409)).body.error.message).toContain('timed out');
      expect(['Plans, long', 'Plans, short', 'Plans, late'].map(went)).toEqual([0, 0, 0]);
    }, 90_000);
  });
});
