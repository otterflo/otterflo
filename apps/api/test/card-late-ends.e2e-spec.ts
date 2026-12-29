// How a run's events tell of a card that ended once the run was over (contracts/plugins.md, "Waiting
// actions"). A write waits for its person for a day, so it is often answered, or changed by a later
// run, after its own run's last event, and a run takes none after that. Whoever reads the run from
// the start gets the card as it ended: read as it was asked, it would seem to wait for good.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually } from './setup/test-app.js';
import { type Json, type Person, WriteCards, type WritingRun } from './setup/write-cards.js';

// A write card holds its call for 2 seconds here (5 minutes by default), then waits in the Inbox.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

describe('a card that ended after its run (e2e)', () => {
  let c: WriteCards;

  /** A run's events as a person's page reads them. */
  const read = async (run: Pick<WritingRun, 'id'>, person: Person = c.alex, since = 0): Promise<Array<{ type: string; data: Json }>> => {
    const { text } = await person.agent.get(`/v1/runs/${run.id}/events?since=${since}`).buffer(true).expect(200);
    return text.split('\n\n').flatMap((frame: string) => {
      const type = /^event: (.+)$/m.exec(frame)?.[1];
      return type ? [{ type, data: JSON.parse(/^data: (.+)$/m.exec(frame)![1]!) as Json }] : [];
    });
  };
  /** What those events say of a card: the one that asked, and what came after it. */
  const told = async (run: Pick<WritingRun, 'id'>, id: string, person: Person = c.alex) => {
    const events = await read(run, person);
    return {
      asked: events.find(({ type, data }) => type === 'approval.requested' && data.approval.id === id)!.data.approval as Json,
      after: events.filter(({ type, data }) => type === 'approval.resolved' && data.approvalId === id).map(({ data }) => data),
    };
  };
  const stored = async (run: Pick<WritingRun, 'id'>) => (await c.t.db.query(`SELECT seq, type, data FROM run_events WHERE run_id = $1 ORDER BY seq`, [run.id])).rows as Json[];

  beforeAll(async () => {
    c = await WriteCards.start();
  });
  afterAll(async () => {
    await c?.close();
  });

  it('says that it was allowed or turned down, and when; one that still waits still does', async () => {
    const run = await c.chatRun();
    const yes = await c.waitingEmail(run.client, 'Sent in the morning');
    const no = await c.waitingEmail(run.client, 'Never sent');
    const open = await c.waitingEmail(run.client, 'Still open');
    await c.finish(run);
    const before = await stored(run);
    for (const id of [yes, no, open]) expect((await told(run, id)).asked).toMatchObject({ status: 'pending', decision: null, decidedAt: null });

    await c.answer(yes, { decision: 'allow_once' }).expect(200);
    await c.answer(no, { decision: 'deny', message: 'Not this week' }).expect(200);
    await c.outcome(yes, 'sent');
    const { decidedAt } = await c.card(yes);
    const allowed = await told(run, yes);
    expect(allowed.asked).toMatchObject({ status: 'allowed', decision: 'allow_once', decidedAt, title: expect.any(String), plugin: { preview: { subject: 'Sent in the morning' } } });
    expect(allowed.after).toEqual([expect.objectContaining({ status: 'waiting', decision: null })]);
    // What was said with a no goes to who may read it, with the card itself.
    expect((await told(run, no)).asked).toMatchObject({ status: 'denied', decision: 'deny', message: null });
    expect((await told(run, open)).asked).toMatchObject({ status: 'pending', decision: null, decidedAt: null });
    // The run itself took nothing more, so a page that has its events gets none again.
    expect(await stored(run)).toEqual(before);
    expect(await read(run, c.alex, before.at(-1)!.seq as number)).toEqual([]);
  });

  it('says which card took its place in a later run of the chat', async () => {
    const run = await c.chatRun();
    const first = await c.waitingEmail(run.client, 'A long one');
    await c.finish(run);
    const next = await c.chatRun(c.alex, run.chatId!, 'Make it shorter');
    const second = await c.waitingEmail(next.client, 'A short one', { replaces: first });
    await c.finish(next);
    expect((await told(run, first)).asked).toMatchObject({ status: 'canceled', decision: null, plugin: { preview: { subject: 'A long one' }, replacedBy: second } });
    expect((await told(next, second)).asked).toMatchObject({ status: 'pending', plugin: { replaces: first } });
    expect((await told(next, second)).asked.plugin).not.toHaveProperty('replacedBy');
  });

  it("leaves a card that ended while its run went to the run's own events", async () => {
    const run = await c.chatRun();
    const id = await c.waitingEmail(run.client, 'Answered in time');
    await c.answer(id, { decision: 'allow_once' }).expect(200);
    await eventually(async () => (await stored(run)).find(({ data }) => data.approvalId === id && data.status === 'allowed'));
    await c.finish(run);
    const { asked, after } = await told(run, id);
    expect(asked).toMatchObject({ status: 'pending', decision: null, decidedAt: null });
    expect(after.map(({ status }) => status)).toEqual(['waiting', 'allowed']);
    expect(after[1]).toMatchObject({ decision: 'allow_once', by: { userId: c.alex.userId, name: 'Alex Morgan' } });
  });

  it('says so for a question too, and to everyone who reads the chat; never what was said with it', async () => {
    const run = await c.chatRun();
    await c.alex.agent.put(`/v1/chats/${run.chatId}/members`).send({ people: [{ userId: c.sam.userId, access: 'view' }] }).expect(200);
    // Asked before the run used what Sam can't open.
    const { card } = (await c.tool(run.client, 'ask_person', { id: 'when', title: 'When does it go out?', options: [{ label: 'Today' }, { label: 'Tomorrow' }] })).body!;
    const email = await c.waitingEmail(run.client, "Alex's own mailbox");
    // A run that fails leaves its question open.
    await c.emit(run.id, 'run.failed', { error: "The model can't be reached." });
    await eventually(async () => ((await c.statusOf(run.id)) === 'failed' ? true : undefined));
    await c.answer(card.approvalId, { decision: 'allow_once', message: 'Tomorrow' }).expect(200);
    await c.answer(email, { decision: 'deny', message: 'Riley left' }).expect(200);

    const question = { status: 'allowed', decision: 'allow_once', message: null, title: 'When does it go out?' };
    expect((await told(run, card.approvalId)).asked).toMatchObject(question);
    expect((await told(run, card.approvalId, c.sam)).asked).toMatchObject(question);
    // The mailbox is Alex's alone: Sam learns that he was asked, and how it ended.
    const { asked } = await told(run, email, c.sam);
    expect(asked).toMatchObject({ hidden: true, status: 'denied', decision: 'deny', message: null });
    expect(JSON.stringify(asked)).not.toMatch(/mailbox|riley|imap/i);
  });

  it("is told on a task's page too", async () => {
    const run = await c.taskRun();
    const id = await c.waitingEmail(run.client, 'From a task');
    await c.finish(run);
    await c.answer(id, { decision: 'allow_once' }).expect(200);
    expect((await told(run, id)).asked).toMatchObject({ status: 'allowed', decision: 'allow_once' });
  });
});
