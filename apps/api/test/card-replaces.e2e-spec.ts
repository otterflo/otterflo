// Changing a write that waits for its person's yes (contracts/plugins.md, "Changing a card that
// waits"): the agent makes the call again with `replaces`. The new card is made and the old one
// closed in one go, so one of them can always be answered and never both, whoever answers, asks or
// stops at the same moment; and nothing goes out twice.
import { randomUUID } from 'node:crypto';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MailError } from '../src/plugins/lib/mail/mail-client.js';
import { eventually } from './setup/test-app.js';
import { answeredOrWaiting } from './setup/two-saves.js';
import { EMAIL, type Json, MAILBOX, WriteCards, type WritingRun } from './setup/write-cards.js';

// A write card holds its call for 2 seconds here (5 minutes by default), then waits in the Inbox.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

describe('a write card that takes the place of another (e2e)', () => {
  let c: WriteCards;

  const replace = (client: Client, id: string, subject: string) => c.email(client, { subject }, { replaces: id });
  const open = async (chatId: string): Promise<string[]> =>
    (await c.t.db.query(`SELECT a.id FROM approvals a JOIN runs r ON r.id = a.run_id WHERE r.chat_id = $1 AND a.status = 'pending' ORDER BY a.created_at`, [chatId])).rows.map((row: Json) => row.id);
  const statusOf = async (id: string) => (await c.t.db.query(`SELECT status, plugin->>'replacedBy' AS "replacedBy", plugin->>'replaces' AS "replaces" FROM approvals WHERE id = $1`, [id])).rows[0] as Json;
  const callOf = async (id: string) => (await c.t.db.query(`SELECT outcome, error_code FROM plugin_calls WHERE approval_id = $1`, [id])).rows[0] as Json;
  const went = (subject: string) => c.subjects().filter((one) => one === subject).length;

  beforeAll(async () => {
    c = await WriteCards.start();
  });
  afterAll(async () => {
    await c?.close();
  });

  it('makes the new one and closes the old one in one go, and only the new one goes out', async () => {
    const run = await c.chatRun();
    const first = (await c.email(run.client, { subject: 'A long one' })).body!;
    expect(first.message).toBe(
      `Alex Morgan hasn't answered yet. It waits in their Inbox and goes out when they approve, within 24 hours. Don't send it again. To change it, call this again with replaces set to ${first.approvalId}.`,
    );

    // Whoever looks meanwhile finds one card to answer: never none, never two.
    const seen = new Set<number>();
    let looking = true;
    const looks = (async () => {
      while (looking) seen.add((await open(run.chatId!)).length);
    })();
    const second = (await replace(run.client, first.approvalId, 'A short one')).body!;
    looking = false;
    await looks;
    expect([...seen]).toEqual([1]);
    expect(second).toMatchObject({ status: 'waiting', message: expect.stringContaining(`replaces set to ${second.approvalId}.`) });

    const old = await c.card(first.approvalId);
    expect(old).toMatchObject({ status: 'canceled', plugin: { replacedBy: second.approvalId }, outcome: { state: 'canceled', at: old.decidedAt, reason: "It didn't go out: a newer version took its place." } });
    expect(await callOf(first.approvalId)).toEqual({ outcome: 'canceled', error_code: 'replaced' });
    expect(await c.card(second.approvalId)).toMatchObject({ status: 'pending', plugin: { replaces: first.approvalId, inputs: [{ subject: 'A short one' }] }, outcome: { state: 'waiting' } });

    // The old one can't be answered any more, with a yes or a no, and says why.
    for (const decision of ['allow_once', 'deny']) {
      const refused = (await c.answer(first.approvalId, { decision }).expect(409)).body;
      expect(refused.error).toEqual({ code: 'conflict', message: 'A newer version took its place. Answer that one.', reason: 'replaced', replacedBy: second.approvalId });
    }
    await c.answer(second.approvalId, { decision: 'allow_once' }).expect(200);
    await c.outcome(second.approvalId, 'sent');
    expect([went('A long one'), went('A short one')]).toEqual([0, 1]);
  });

  it("is told in the old card's run while it goes, in the new card's own event, and in what the actions say", async () => {
    const run = await c.chatRun();
    const first = await c.waitingEmail(run.client, 'Told before');
    const second = await c.waitingEmail(run.client, 'Told after', { replaces: first });
    const events = await eventually(async () => {
      const rows = (await c.t.db.query(`SELECT type, data FROM run_events WHERE run_id = $1 AND type LIKE 'approval.%' ORDER BY seq`, [run.id])).rows as Json[];
      return rows.some((row) => row.data.approvalId === first && row.data.status === 'canceled') ? rows : undefined;
    });
    expect(events.find((row) => row.data.approval?.id === second)!.data.approval.plugin.replaces).toBe(first);
    expect(events.find((row) => row.data.approvalId === first && row.data.status === 'canceled')!.data).toEqual({
      approvalId: first,
      status: 'canceled',
      decision: null,
      by: null,
      message: null,
      replacedBy: second,
    });
    const actions = (await c.alex.agent.get(`/v1/plugins/accounts/${c.mailbox}/actions`).expect(200)).body as Json[];
    expect(actions.find((action) => action.approvalId === first)).toMatchObject({ outcome: 'canceled', reason: "It didn't run: a newer version took its place." });
  });

  it('works from the next run of the same chat, again and again: only the newest waits', async () => {
    const chatId = await c.newChat();
    let run = await c.chatRun(c.alex, chatId);
    const ids = [await c.waitingEmail(run.client, 'Version 0')];
    for (let version = 1; version <= 10; version += 1) {
      // A message, then a run of its own each second time.
      if (version % 2) {
        await c.finish(run);
        run = await c.chatRun(c.alex, chatId, 'Make it shorter');
      }
      ids.push(await c.waitingEmail(run.client, `Version ${version}`, { replaces: ids.at(-1)! }));
      expect(await open(chatId)).toEqual([ids.at(-1)]);
    }
    // Each names the one after it, so a page that shows the first finds the last.
    let at = ids[0]!;
    for (const next of ids.slice(1)) {
      expect((await c.card(at)).plugin.replacedBy).toBe(next);
      at = next;
    }
    await c.answer(ids[4]!, { decision: 'allow_once' }).expect(409);
    await c.answer(ids[10]!, { decision: 'allow_once' }).expect(200);
    await c.outcome(ids[10]!, 'sent');
    expect(c.subjects().filter((subject) => subject.startsWith('Version'))).toEqual(['Version 10']);
    // One that was replaced says by which one now.
    const told = await replace(run.client, ids[0]!, 'Version 11');
    expect(told.result.isError).toBe(true);
    expect(told.text).toBe(`Another card took that one's place already. To change it, call this again with replaces set to ${ids[1]}.`);
  });

  describe('a card that was answered meanwhile', () => {
    it('counts, and the agent hears how it ended', async () => {
      const run = await c.chatRun();
      const said = async (subject: string, answer: Json | null) => {
        const id = await c.waitingEmail(run.client, subject);
        if (answer) await c.answer(id, answer).expect(200);
        if (answer?.decision === 'allow_once') await c.outcome(id, 'sent');
        return id;
      };
      const refused = async (id: string) => {
        const told = await replace(run.client, id, 'Not asked');
        expect(told.result.isError, told.text).toBe(true);
        return told.text;
      };
      expect(await refused(await said('Yes first', { decision: 'allow_once' }))).toBe(
        "The person you work for said yes to that card before you changed it, and it went out less than a minute ago. Nothing new was asked: tell them so, and don't send another unless they ask.",
      );
      expect(await refused(await said('No first', { decision: 'deny', message: 'Too long.' }))).toBe(
        'The person you work for said no to that card: Too long. If they asked for this change, call this again without replaces; otherwise carry on without it.',
      );
      expect(await refused(await said('Plain no', { decision: 'deny' }))).toBe(
        'The person you work for said no to that card. If they asked for this change, call this again without replaces; otherwise carry on without it.',
      );

      const ended = await said('Ended', null);
      await c.t.db.query(`UPDATE approvals SET expires_at = now() - interval '1 minute' WHERE id = $1`, [ended]);
      expect(await refused(ended)).toBe("Nobody answered that card in time, so it never went out. To ask for this one, call this again without replaces.");
      const closed = await said('Closed', null);
      await c.t.db.query(`UPDATE approvals SET status = 'canceled', decided_at = now(), message = 'The account was disconnected, so this no longer applies.' WHERE id = $1`, [closed]);
      expect(await refused(closed)).toBe('That card was closed before it was answered, so it never went out. To ask for this one, call this again without replaces.');

      // A yes whose email then failed: the agent may ask anew when it surely never left, and not when nobody can tell.
      const yes = 'The person you work for said yes to that card before you changed it';
      const real = c.mail.run;
      for (const [subject, error, hears] of [
        ['Failed', new MailError('unreachable', 'No answer.'), `${yes}. It didn't go out: the mail server can't be reached. To ask for this one, call this again without replaces.`],
        ['Lost', new Error('closed'), `${yes}, and nobody can tell whether it went out. Nothing new was asked: tell them so, and don't send another unless they ask.`],
      ] as const) {
        const failed = await said(subject, null);
        c.mail.run = async () => {
          throw error;
        };
        await c.answer(failed, { decision: 'allow_once' }).expect(200);
        await c.outcome(failed, 'failed');
        c.mail.run = real;
        expect(await refused(failed)).toBe(hears);
      }

      expect(went('Not asked')).toBe(0);
      expect(await open(run.chatId!)).toEqual([ended]);
    });

    /** Both wait for the old card's row; the first in line goes first. */
    const atOnce = async (id: string, first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const db = await c.t.db.connect();
      try {
        await db.query('BEGIN');
        await db.query(`SELECT 1 FROM approvals WHERE id = $1 FOR UPDATE`, [id]);
        const one = first();
        await answeredOrWaiting(c.t, one, 1);
        const two = second();
        await answeredOrWaiting(c.t, two, 2);
        await db.query('COMMIT');
        return await Promise.all([one, two]);
      } finally {
        await db.query('ROLLBACK').catch(() => undefined);
        db.release();
      }
    };
    const yes = (id: string) => () => Promise.resolve(c.answer(id, { decision: 'allow_once' }));

    it('at the same moment, with the yes first: it goes out as it was, and nothing new is asked', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Yes wins');
      const [answer, told] = (await atOnce(id, yes(id), () => replace(run.client, id, 'Too late'))) as [Json, Json];
      expect(answer.status).toBe(200);
      expect(told.result.isError).toBe(true);
      expect(told.text).toMatch(/^The person you work for said yes to that card before you changed it, and it (went out|is on its way)/);
      await c.outcome(id, 'sent');
      expect(await open(run.chatId!)).toEqual([]);
      expect([went('Yes wins'), went('Too late')]).toEqual([1, 0]);
      // No card was ever made for the change, and its call says so.
      expect((await c.t.db.query(`SELECT 1 FROM approvals WHERE plugin->>'replaces' = $1`, [id])).rowCount).toBe(0);
      expect((await c.t.db.query(`SELECT outcome, error_code FROM plugin_calls WHERE run_id = $1 ORDER BY created_at DESC LIMIT 1`, [run.id])).rows).toEqual([{ outcome: 'canceled', error_code: 'answered_first' }]);
      expect(await c.statusOf(run.id)).toBe('running');
    });

    it('at the same moment, with the change first: the yes is refused, and the new one waits', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Change wins');
      const [told, answer] = (await atOnce(id, () => replace(run.client, id, 'In time'), yes(id))) as [Json, Json];
      expect(answer.status).toBe(409);
      expect(answer.body.error).toMatchObject({ reason: 'replaced', replacedBy: told.body.approvalId });
      expect(told.body).toMatchObject({ status: 'waiting' });
      expect(await open(run.chatId!)).toEqual([told.body.approvalId]);
      expect([went('Change wins'), went('In time')]).toEqual([0, 0]);
    });
  });

  it('is taken by one of two changes at once: the other hears which card to change', async () => {
    const run = await c.chatRun();
    const other = await c.agentOf(run.id);
    const id = await c.waitingEmail(run.client, 'Twice');
    const answers = await Promise.all([replace(run.client, id, 'Twice, one'), replace(other, id, 'Twice, two')]);
    const [won] = answers.filter((answer) => answer.body?.status === 'waiting');
    const [lost] = answers.filter((answer) => answer.result.isError);
    expect(await open(run.chatId!)).toEqual([won!.body!.approvalId]);
    expect(lost!.text).toBe(`Another card took that one's place already. To change it, call this again with replaces set to ${won!.body!.approvalId}.`);
  });

  it("ends the old card's call when that one still waits for its answer", async () => {
    const run = await c.chatRun();
    const other = await c.agentOf(run.id);
    const asked = c.email(run.client, { subject: 'Still held' });
    const { id } = await c.waitingCard(run.id);
    const changing = replace(other, id, 'Taken over');
    const heard = await asked;
    expect(heard.result).toMatchObject({ isError: true, _meta: { otterflo: { approval: 'canceled' } } });
    expect(heard.text).toBe("Your newer card took this one's place, so this one did not go out.");
    const newer = await c.waitingCard(run.id, [id]);
    await c.answer(newer.id, { decision: 'allow_once' }).expect(200);
    expect((await changing).body).toMatchObject({ status: 'done' });
    await c.outcome(newer.id, 'sent');
    expect([went('Still held'), went('Taken over')]).toEqual([0, 1]);
    await eventually(async () => ((await c.statusOf(run.id)) === 'running' ? true : undefined));
  });

  describe("a card that isn't this agent's to change", () => {
    const NOT_HERE = (id: string) =>
      `There is no card ${id} here to change. Only a write of yours that still waits for the person you work for, asked for in this same chat or task, can be. If it is from somewhere else, ask them to change it there.`;
    let run: WritingRun;

    /** Refused in the same words as a card that doesn't exist, and as it was. */
    const untouched = async (id: string, client: Client = run.client) => {
      const before = await statusOf(id);
      const told = await replace(client, id, 'Not theirs');
      expect(told.result.isError, told.text).toBe(true);
      expect(told.text).toBe(NOT_HERE(id));
      expect(await statusOf(id)).toEqual(before);
    };

    beforeAll(async () => {
      run = await c.chatRun();
    });

    it('is refused as one that does not exist', async () => {
      await untouched(randomUUID());
    });

    it("is refused from another chat of the same person, a routine's run, and another task", async () => {
      const elsewhere = await c.chatRun();
      await untouched(await c.waitingEmail(elsewhere.client, 'Another chat'));
      const task = await c.taskRun();
      const ofTask = await c.waitingEmail(task.client, 'A task');
      await untouched(ofTask);
      const otherTask = await c.taskRun();
      await untouched(ofTask, otherTask.client);
      await untouched(await c.waitingEmail(run.client, 'A chat'), task.client);

      const [team] = (await c.alex.agent.get(`/v1/workspaces/${c.ws}/teams`).expect(200)).body as Json[];
      const routine = (await c.alex.agent
        .post(`/v1/workspaces/${c.ws}/routines`)
        .send({ name: 'Morning emails', folder: { teamId: team!.id }, instruction: 'Write to everyone who asked.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
        .expect(201)).body as Json;
      const runId = ((await c.alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body as Json).run.id as string;
      const [{ chat_id }] = (await c.t.db.query(`SELECT chat_id FROM runs WHERE id = $1`, [runId])).rows as [{ chat_id: string }];
      const ofRoutine = await c.atWork(runId, chat_id, null);
      await untouched(await c.waitingEmail(ofRoutine.client, 'A routine'));
    });

    it("is refused when it waits for someone else, also in a chat they share", async () => {
      const samsMailbox = 'sam@acme.example';
      await c.addMailbox(c.sam, samsMailbox);
      const chatId = await c.newChat();
      await c.alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: c.sam.userId, access: 'reply' }] }).expect(200);
      const alexs = await c.chatRun(c.alex, chatId);
      const id = await c.waitingEmail(alexs.client, "Alex's");
      await c.finish(alexs);
      const sams = await c.chatRun(c.sam, chatId, 'Make it shorter');
      const told = await c.tool(sams.client, 'run_plugin_api', { api: 'imap.send', plugin: samsMailbox, input: { ...EMAIL, subject: "Sam's" }, replaces: id });
      expect(told.text).toBe(NOT_HERE(id));
      expect(await open(chatId)).toEqual([id]);
      // And the other way: Alex's agent can't touch the card Sam's agent asks him with.
      const { approvalId } = (await c.tool(sams.client, 'run_plugin_api', { api: 'imap.send', plugin: samsMailbox, input: { ...EMAIL, subject: "Sam's" } })).body!;
      await c.finish(sams);
      const again = await c.chatRun(c.alex, chatId);
      await untouched(approvalId, again.client);
      // Alex's own agent changes it. Sam reads the chat and learns that a card was asked for, not what it says or that it changed.
      const newer = await c.waitingEmail(again.client, "Alex's, shorter", { replaces: id });
      await c.finish(again);
      for (const run of [alexs, again]) {
        const { text } = await c.sam.agent.get(`/v1/runs/${run.id}/events`).buffer(true).expect(200);
        expect(text).toContain('event: approval.requested');
        expect(text).toContain('"hidden":true');
        expect(text).not.toMatch(/Alex's, shorter|"subject"|replace/);
      }
      expect((await c.cards(c.sam, '?status=all')).map((card) => card.id)).toEqual([approvalId]);
      expect((await c.answer(newer, { decision: 'deny' }, c.sam).expect(404)).body.error).not.toHaveProperty('replacedBy');
    });

    it("is refused in another workspace, and for a card that isn't a write", async () => {
      const id = await c.waitingEmail(run.client, 'Moved away');
      const other = (await c.t.createWorkspace(c.alex.agent, 'Acme Two')).id;
      await c.t.db.query(`UPDATE approvals SET workspace_id = $2 WHERE id = $1`, [id, other]);
      await untouched(id);
      const asked = (await c.tool(run.client, 'ask_person', { id: 'when', title: 'When should it go out?', options: [{ label: 'Today' }, { label: 'Tomorrow' }] })).body!;
      await untouched(asked.card.approvalId);
    });

    it("is refused between a run and an agent on the person's own computer, and between two of those", async () => {
      const local = await c.localAgent(c.alex);
      const another = await c.localAgent(c.alex, 'codex');
      const id = await c.waitingEmail(local, 'From my computer');
      await untouched(id);
      await untouched(id, another);
      await untouched(await c.waitingEmail(run.client, 'From a chat'), local);
      const sams = await c.localAgent(c.sam);
      const told = await c.tool(sams, 'run_plugin_api', { api: 'imap.send', plugin: 'sam@acme.example', input: EMAIL, replaces: id });
      expect(told.text).toBe(NOT_HERE(id));
    });
  });

  describe('on a task', () => {
    it("is changed by the task's next run", async () => {
      const first = await c.taskRun();
      const id = await c.waitingEmail(first.client, 'Task, long');
      await c.finish(first);
      const next = await c.taskRun(first.taskId!);
      const newer = await c.waitingEmail(next.client, 'Task, short', { replaces: id.toUpperCase() });
      expect(await statusOf(id)).toMatchObject({ status: 'canceled', replacedBy: newer });
      await c.answer(newer, { decision: 'allow_once' }).expect(200);
      await c.outcome(newer, 'sent');
      expect([went('Task, long'), went('Task, short')]).toEqual([0, 1]);
    });
  });

  describe("an agent on the person's own computer", () => {
    it('changes its own card, and check_approval on the old one says so', async () => {
      const local = await c.localAgent(c.alex);
      const first = (await c.email(local, { subject: 'Computer, long' })).body!;
      expect(first.message).toBe(
        `Alex Morgan hasn't answered yet. It waits in their Inbox and goes out when they approve, within 24 hours. Call check_approval with this approvalId to wait for it; don't send it again. To change it, call this again with replaces set to ${first.approvalId}.`,
      );
      const second = await c.waitingEmail(local, 'Computer, short', { replaces: first.approvalId });
      expect(await statusOf(first.approvalId)).toEqual({ status: 'canceled', replacedBy: second, replaces: null });
      expect(await statusOf(second)).toEqual({ status: 'pending', replacedBy: null, replaces: first.approvalId });
      expect(await callOf(first.approvalId)).toEqual({ outcome: 'canceled', error_code: 'replaced' });
      const old = await c.tool(local, 'check_approval', { approvalId: first.approvalId });
      expect(old.result.isError).toBe(true);
      expect(old.text).toBe(`Your newer card took this one's place, so it did not go out. Call check_approval with ${second} instead.`);
      await c.answer(second, { decision: 'allow_once' }).expect(200);
      expect((await c.tool(local, 'check_approval', { approvalId: second })).body).toMatchObject({ status: 'done' });
      expect([went('Computer, long'), went('Computer, short')]).toEqual([0, 1]);
      // Answered: the change comes too late, and is not kept as a card.
      const late = await replace(local, second, 'Computer, late');
      expect(late.text).toMatch(/^The person you work for said yes to that card before you changed it, and it went out/);
      expect(await c.cards(c.alex)).not.toContainEqual(expect.objectContaining({ plugin: expect.objectContaining({ replaces: second }) }));
    });

    it('is taken by one of two changes at once', async () => {
      const local = await c.localAgent(c.alex);
      const id = await c.waitingEmail(local, 'Computer, twice');
      const answers = await Promise.all([replace(local, id, 'Computer, one'), replace(local, id, 'Computer, two')]);
      const [won] = answers.filter((answer) => answer.body?.status === 'waiting');
      const [lost] = answers.filter((answer) => answer.result.isError);
      expect(lost!.text).toContain(`replaces set to ${won!.body!.approvalId}.`);
      expect((await c.t.db.query(`SELECT id FROM approvals WHERE plugin->>'replaces' = $1`, [id])).rows).toEqual([{ id: won!.body!.approvalId }]);
    });
  });

  describe("the new call's own rules", () => {
    const rules = (send: string | null) => c.alex.agent.patch(`/v1/plugins/accounts/${c.mailbox}`).send({ rules: { send } }).expect(200);

    it('asks as any other, also where the rule would let it run', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Before the rule');
      await rules('allowed');
      try {
        const second = await c.waitingEmail(run.client, 'After the rule', { replaces: id });
        expect(await open(run.chatId!)).toEqual([second]);
        expect(went('After the rule')).toBe(0);
      } finally {
        await rules(null);
      }
    });

    it('stays off where it is off, and the old card stays', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Before it was off');
      await rules('off');
      try {
        const told = await replace(run.client, id, 'While it is off');
        expect(told.result.isError).toBe(true);
        expect(told.text).toContain('is turned off for');
        expect(await open(run.chatId!)).toEqual([id]);
      } finally {
        await rules(null);
      }
    });

    it('is checked like any other before anything is closed, and a call that only reads takes no place', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Checked');
      const wrong = await c.tool(run.client, 'run_plugin_api', { api: 'imap.send', plugin: MAILBOX, input: { to: 'nobody' }, replaces: id });
      expect(wrong.result.isError).toBe(true);
      const read = await c.tool(run.client, 'run_plugin_api', { api: 'imap.search', plugin: MAILBOX, input: {}, replaces: id });
      expect(read.text).toBe('This only reads, so it asks nobody and changes no card. Leave out replaces.');
      expect((await c.tool(run.client, 'run_plugin_api', { api: 'imap.send', plugin: MAILBOX, input: EMAIL, replaces: 'the last one' })).result.isError).toBe(true);
      expect(await open(run.chatId!)).toEqual([id]);
    });

    it('can go to another account, or a custom plugin, and back', async () => {
      const run = await c.chatRun();
      const email = await c.waitingEmail(run.client, 'By email');
      const ticket = (await c.tool(run.client, 'run_plugin_api', { plugin: 'Support desk', api: 'close_ticket', input: { id: 'T-9' }, replaces: email })).body!;
      expect(ticket).toMatchObject({ status: 'waiting' });
      expect(await open(run.chatId!)).toEqual([ticket.approvalId]);
      const another = (await c.tool(run.client, 'run_plugin_api', { plugin: 'Support desk', api: 'close_ticket', input: { id: 'T-10' }, replaces: ticket.approvalId })).body!;
      expect(await callOf(ticket.approvalId)).toEqual({ outcome: 'canceled', error_code: 'replaced' });
      const before = c.server.calls.length;
      await c.answer(ticket.approvalId, { decision: 'allow_once' }).expect(409);
      await c.answer(another.approvalId, { decision: 'allow_once' }).expect(200);
      await c.outcome(another.approvalId, 'sent');
      expect(c.server.calls.slice(before)).toEqual([expect.objectContaining({ tool: 'close_ticket', args: { id: 'T-10' } })]);
    });

    it("doesn't count toward the 20 that may wait", async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'One of twenty');
      await c.t.db.query(
        `INSERT INTO approvals (id, run_id, workspace_id, requested_for, tool, title, details, status, source, expires_at, plugin)
         SELECT gen_random_uuid(), run_id, workspace_id, requested_for, tool, title, details, status, source, expires_at, plugin FROM approvals, generate_series(1, 19) WHERE id = $1`,
        [id],
      );
      expect((await c.email(run.client, { subject: 'One too many' })).text).toContain('20 changes of this run already wait');
      const newer = await c.waitingEmail(run.client, 'Still twenty', { replaces: id });
      expect((await open(run.chatId!)).length).toBe(20);
      expect(await open(run.chatId!)).toContain(newer);
    });
  });

  describe('a server that stops in the middle', () => {
    /** The card's event as the MCP server writes it, whose holder is gone right after. */
    const requested = async (run: WritingRun, replaces: string, subject: string) => {
      const id = randomUUID();
      const { plugin } = (await c.t.db.query(`SELECT plugin FROM approvals WHERE id = $1`, [replaces])).rows[0] as { plugin: Json };
      const card = { ...plugin, inputs: [{ ...EMAIL, subject }], replaces, waiting: undefined };
      const event = {
        approval: { id, runId: run.id, tool: 'run_plugin_api', title: 'Send an email', details: '', input: {}, source: 'mcp', status: 'pending', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), plugin: card },
      };
      return { id, event };
    };

    it('leaves the old card when the new one was never made', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Not made');
      // The run ended before its card's event came: nothing is asked, so the old one still waits.
      await c.finish(run);
      const { event, id: never } = await requested(run, id, 'Never');
      await c.emit(run.id, 'approval.requested', event);
      const next = await c.chatRun();
      await c.waitingEmail(next.client, 'After it');
      expect(await statusOf(never)).toBeUndefined();
      expect(await statusOf(id)).toMatchObject({ status: 'pending', replacedBy: null });
      await c.answer(id, { decision: 'allow_once' }).expect(200);
      await c.outcome(id, 'sent');
    });

    it('makes the new card and closes the old one together or not at all, also on a second try', async () => {
      const run = await c.chatRun();
      const id = await c.waitingEmail(run.client, 'Half way');
      const { event, id: newer } = await requested(run, id, 'Whole');
      // The database stops the change after the new card is stored: neither has happened.
      await c.t.db.query(`CREATE FUNCTION stop_it() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.error_code = 'replaced' THEN RAISE EXCEPTION 'stopped'; END IF; RETURN NEW; END $$`);
      await c.t.db.query(`CREATE TRIGGER stop_it BEFORE UPDATE ON plugin_calls FOR EACH ROW EXECUTE FUNCTION stop_it()`);
      try {
        await c.emit(run.id, 'approval.requested', event);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        expect(await statusOf(newer)).toBeUndefined();
        expect(await statusOf(id)).toMatchObject({ status: 'pending', replacedBy: null });
      } finally {
        await c.t.db.query(`DROP TRIGGER stop_it ON plugin_calls`);
        await c.t.db.query(`DROP FUNCTION stop_it()`);
      }
      await eventually(async () => ((await statusOf(newer))?.status === 'pending' ? true : undefined));
      expect(await statusOf(id)).toEqual({ status: 'canceled', replacedBy: newer, replaces: null });
      // The same event again changes nothing.
      await c.emit(run.id, 'approval.requested', event);
      await c.waitingEmail(run.client, 'After the second');
      expect(await statusOf(newer)).toMatchObject({ status: 'pending', replacedBy: null });
    });

    it("isn't fooled by an event that names a card from somewhere else, or one a runner sent", async () => {
      const run = await c.chatRun();
      const elsewhere = await c.chatRun();
      const id = await c.waitingEmail(elsewhere.client, 'Elsewhere');
      const forged = await requested(run, id, 'Forged');
      await c.emit(run.id, 'approval.requested', forged.event);
      const mine = await c.waitingEmail(run.client, 'Mine');
      expect(await statusOf(forged.id)).toBeUndefined();
      expect(await statusOf(id)).toMatchObject({ status: 'pending' });
      // A runner's own card never carries what the API would act on.
      const worker = await requested(run, mine, 'From a runner');
      await c.emit(run.id, 'approval.requested', { approval: { ...worker.event.approval, source: 'worker' } });
      await c.waitingEmail(run.client, 'After the runner');
      expect(await statusOf(mine)).toMatchObject({ status: 'pending', replacedBy: null });
    });
  });
});

