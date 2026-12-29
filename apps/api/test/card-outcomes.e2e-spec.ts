// What became of a write a person said yes to (contracts/plugins.md, "What became of it"): `outcome`
// on its card, in the list, on its own page and in the answer to the answer. Whether it went out
// whole, in part or not at all, and why in a sentence of Otterflo's own, also when its agent moved on
// long before, when the provider is still at it, and when a server stopped in the middle.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudError } from '../src/cloud/lib/cloud-wire.js';
import type { ConnectClient } from '../src/plugins/lib/connect-client.js';
import { MailError } from '../src/plugins/lib/mail/mail-client.js';
import { startTestMcpServer } from './setup/mcp-test-server.js';
import { eventually } from './setup/test-app.js';
import { type Answer, type Json, MAILBOX, WriteCards, type WritingRun } from './setup/write-cards.js';

// A write card holds its call for 2 seconds here (5 minutes by default), then waits in the Inbox.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

describe('what became of a write (e2e)', () => {
  let c: WriteCards;
  let run: WritingRun;

  /** The page a call of the connect service makes, or refuses to. */
  const page = (title: string, more: Json = {}) => ({ parent: { page_id: 'trials' }, properties: { title }, ...more });
  const pages = (inputs: Json[]) => c.tool(run.client, 'run_plugin_api', { api: 'notion.pages.create', plugin: c.notion, inputs });
  const made = () => c.connect.calls.filter((call) => call.api === 'notion.pages.create').length;
  /** Asks, and answers while the agent waits; the card, and what the agent heard. */
  const allowed = async (asked: Promise<Answer>) => {
    const card = await c.waitingCard(run.id);
    const said = (await c.answer(card.id, { decision: 'allow_once' }).expect(200)).body as Json;
    return { id: card.id as string, said, heard: await asked };
  };
  const callOf = async (id: string) => (await c.t.db.query(`SELECT outcome, error_code, summary, finished_at, request_ids FROM plugin_calls WHERE approval_id = $1`, [id])).rows[0] as Json;

  beforeAll(async () => {
    c = await WriteCards.start();
    run = await c.chatRun();
  });
  afterAll(async () => {
    await c?.close();
  });

  it('waits, is on its way and went out, everywhere its person reads the card', async () => {
    const asked = c.email(run.client, { subject: 'Went out' });
    const card = await c.waitingCard(run.id);
    expect(card.outcome).toEqual({ state: 'waiting', at: card.createdAt, reason: null });
    expect((await c.card(card.id)).outcome).toEqual(card.outcome);
    // Nobody else hears of the card at all.
    expect(await c.cards(c.sam, '?status=all')).toEqual([]);
    await c.sam.agent.get(`/v1/approvals/${card.id}`).expect(404);

    const said = (await c.answer(card.id, { decision: 'allow_once' }).expect(200)).body;
    expect(said.outcome).toEqual({ state: expect.stringMatching(/^(sending|sent)$/), at: expect.stringMatching(ISO), reason: null });
    expect((await asked).body).toMatchObject({ status: 'done' });
    const sent = await c.outcome(card.id, 'sent');
    expect(sent).toEqual({ state: 'sent', at: expect.stringMatching(ISO), reason: null });
    expect(new Date(sent.at).getTime()).toBeGreaterThanOrEqual(new Date(said.decidedAt).getTime());
    expect((await c.cards(c.alex, '?status=allowed,denied,expired')).find((one) => one.id === card.id)!.outcome).toEqual(sent);
    // A run's events don't have it: it is worked out when the card is read, for its person.
    const events = (await c.t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type LIKE 'approval.%'`, [run.id])).rows;
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain('"outcome"');
  });

  it('is null for a card that writes to no app', async () => {
    const id = randomUUID();
    await c.emit(run.id, 'approval.requested', { approval: { id, tool: 'write_file', title: 'Save plan.md', details: 'Otterflo wants to save /General/plan.md.', input: { path: '/General/plan.md' } } });
    await eventually(async () => (await c.cards()).find((card) => card.id === id));
    expect((await c.card(id)).outcome).toBeNull();
    expect((await c.answer(id, { decision: 'deny' }).expect(200)).body).toMatchObject({ status: 'denied', outcome: null });
    expect((await c.cards(c.alex, '?status=denied')).find((card) => card.id === id)!.outcome).toBeNull();
  });

  it('says it was turned down, and when', async () => {
    const asked = c.email(run.client, { subject: 'Turned down' });
    const card = await c.waitingCard(run.id);
    const said = (await c.answer(card.id, { decision: 'deny', message: 'Not to riley@globex.example.' }).expect(200)).body;
    expect(said.outcome).toEqual({ state: 'denied', at: said.decidedAt, reason: null });
    expect((await asked).result.isError).toBe(true);
    expect(c.subjects()).not.toContain('Turned down');
  });

  it("says that it didn't go out, and why, when it failed after its agent had moved on", async () => {
    const waited = (await c.email(run.client, { subject: 'Server down' })).body!;
    expect(waited).toMatchObject({ status: 'waiting' });
    const real = c.mail.run;
    c.mail.run = async () => {
      throw new MailError('unreachable', 'Port 465 on smtp.acme.example is closed for alex@acme.example.');
    };
    try {
      await c.answer(waited.approvalId, { decision: 'allow_once' }).expect(200);
      expect(await c.outcome(waited.approvalId, 'failed')).toEqual({ state: 'failed', at: expect.stringMatching(ISO), reason: "It didn't go out: the mail server can't be reached." });
    } finally {
      c.mail.run = real;
    }
    expect(c.subjects()).not.toContain('Server down');

    // The account's own trouble, from the connect service.
    const second = (await c.tool(run.client, 'run_plugin_api', { api: 'notion.pages.create', plugin: c.notion, input: page('Limited', { planLimit: true }) })).body!;
    await c.answer(second.approvalId, { decision: 'allow_once' }).expect(200);
    expect(await c.outcome(second.approvalId, 'failed')).toMatchObject({ reason: "It didn't go out: this server's plan has used its plugin calls for the month." });
  });

  it("doesn't count an email as sent that the mail server took for nobody, nor one it took for some as whole", async () => {
    const nobody = await allowed(c.email(run.client, { subject: 'For nobody', to: ['gone@globex.invalid'] }));
    // The agent hears what the mail server answered, as before.
    expect(nobody.heard.body).toMatchObject({ status: 'done', results: [{ output: { found: false, reason: 'recipients_rejected' } }] });
    expect(await c.outcome(nobody.id, 'failed')).toMatchObject({ reason: "It didn't go out: the mail server refused the addresses." });
    // The account's actions say so too, in the words of something that wasn't done.
    expect(await callOf(nobody.id)).toMatchObject({ outcome: 'failed', error_code: 'recipients_rejected', summary: 'Send an email to gone@globex.invalid' });

    const some = await allowed(c.email(run.client, { subject: 'For some', to: ['riley@globex.example', 'gone@globex.invalid'] }));
    const outcome = await c.outcome(some.id, 'partly');
    expect(outcome.reason).toBe("Some of it didn't go out: the mail server refused some of the addresses.");
    expect(await callOf(some.id)).toMatchObject({ outcome: 'allowed', error_code: 'recipients_rejected', summary: 'Sent an email to riley@globex.example and 1 more' });
  });

  it('says that only some of a batch went out when it stopped halfway', async () => {
    const before = made();
    const stopped = await allowed(pages([page('One'), page('Two', { rateLimited: true }), page('Three')]));
    expect(made() - before).toBe(1);
    expect(stopped.heard.body).toMatchObject({ status: 'done', results: [{ output: { found: true } }], failed: expect.stringContaining('is limiting') });
    expect(await c.outcome(stopped.id, 'partly')).toMatchObject({ reason: "Some of it didn't go out: the app limits this account for now." });

    // The first one already failed: nothing went out.
    const none = await allowed(pages([page('One', { rateLimited: true }), page('Two')]));
    expect(made() - before).toBe(1);
    expect(await c.outcome(none.id, 'failed')).toMatchObject({ reason: "It didn't go out: the app limits this account for now." });
  });

  it('stays on its way while the provider is still at it, and says it went out once it did', async () => {
    c.connect.slowNext = 1;
    const slow = await allowed(pages([page('Slow')]));
    expect(slow.heard.body).toMatchObject({ status: 'done', results: [{ status: 'running', requestId: expect.any(String) }] });
    // Its answer isn't in yet, so nobody is told that it went out.
    expect((await c.card(slow.id)).outcome).toMatchObject({ state: 'sending', reason: null });
    expect(await callOf(slow.id)).toMatchObject({ outcome: 'running', finished_at: null, request_ids: [slow.heard.body!.results[0].requestId] });
    expect(await c.outcome(slow.id, 'sent')).toMatchObject({ reason: null });
    expect(await callOf(slow.id)).toMatchObject({ outcome: 'allowed', error_code: null, finished_at: expect.any(Date) });
  });

  it("tells a custom plugin's error from an answer", async () => {
    const close = (tool: string, inputs: Json[]) => c.tool(run.client, 'run_plugin_api', { plugin: 'Support desk', api: tool, inputs });
    const closed = await allowed(close('close_ticket', [{ id: 'T-1' }]));
    expect(await c.outcome(closed.id, 'sent')).toMatchObject({ reason: null });
    const failed = await allowed(close('flaky_ticket', [{ id: 'T-2' }]));
    expect(failed.heard.body).toMatchObject({ status: 'done', results: [{ output: { isError: true } }] });
    const outcome = await c.outcome(failed.id, 'failed');
    expect(outcome.reason).toBe("It didn't go out: the plugin answered with an error.");
    // The server's own words stay with the agent.
    expect(outcome.reason).not.toContain('on purpose');
  });

  it('has an address, a key or a provider in no reason, whatever was kept with the card or the call', async () => {
    const { id } = await allowed(c.email(run.client, { subject: 'Odd' }));
    await c.outcome(id, 'sent');
    for (const [outcome, code] of [
      ['failed', '550 5.1.1 <riley@globex.example>: sk-live-1'],
      ['allowed', 'riley@globex.example'],
      ['canceled', 'sk-live-1'],
    ]) {
      await c.t.db.query(`UPDATE plugin_calls SET outcome = $2, error_code = $3 WHERE approval_id = $1`, [id, outcome, code]);
      const { reason } = (await c.card(id)).outcome;
      expect(reason).toBe(outcome === 'allowed' ? "Some of it didn't go out." : "It didn't go out.");
    }
    // Canceled with its account: the note kept with the card names the account.
    const waited = (await c.email(run.client, { subject: 'Account gone' })).body!;
    const extra = await c.addMailbox(c.alex, 'exports@acme.example');
    await c.t.db.query(`UPDATE approvals SET plugin = jsonb_set(plugin, '{account,id}', to_jsonb($2::text)) WHERE id = $1`, [waited.approvalId, extra]);
    await c.t.db.query(`UPDATE plugin_calls SET account_id = $2 WHERE approval_id = $1`, [waited.approvalId, extra]);
    await c.alex.agent.delete(`/v1/plugins/accounts/${extra}`).expect(200);
    const gone = await c.card(waited.approvalId);
    expect(gone.status).toBe('canceled');
    expect(gone.outcome).toEqual({ state: 'canceled', at: gone.decidedAt, reason: "It didn't go out: the account can't be used for it any more." });
  });

  it('is null once its call is no longer kept, after 90 days', async () => {
    const { id } = await allowed(c.email(run.client, { subject: 'Long ago' }));
    await c.outcome(id, 'sent');
    await c.t.db.query(`UPDATE approvals SET created_at = now() - interval '91 days', decided_at = now() - interval '91 days' WHERE id = $1`, [id]);
    await c.t.db.query(`UPDATE plugin_calls SET created_at = now() - interval '91 days' WHERE approval_id = $1`, [id]);
    const { RetentionService } = await import('../src/retention/services/retention.service.js');
    await c.t.app.get(RetentionService).sweep();
    expect(await callOf(id)).toBeUndefined();
    expect(await c.card(id)).toMatchObject({ status: 'allowed', outcome: null });
    // An agent that would change it hears that nobody can say, and nothing is asked again.
    const told = await c.email(run.client, { subject: 'Long ago, changed' }, { replaces: id });
    expect(told.result.isError).toBe(true);
    expect(told.text).toBe(
      "The person you work for said yes to that card before you changed it, and what became of it isn't on record any more. Nothing new was asked: tell them so, and don't send another unless they ask.",
    );
  });

  describe('a server that stops in the middle', () => {
    const minutesAgo = (id: string, minutes: number) => c.t.db.query(`UPDATE approvals SET decided_at = now() - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);

    it('never says "on its way" for good, and never sends it later', async () => {
      const waited = (await c.email(run.client, { subject: 'Nobody took it' })).body!;
      // Another server still counts as holding the call, but it is gone: the yes is saved, and nobody sends.
      await c.t.redis.set(`otterflo:plugins:held:${waited.approvalId}`, '1', 'EX', 60);
      expect((await c.answer(waited.approvalId, { decision: 'allow_once' }).expect(200)).body.outcome).toMatchObject({ state: 'sending' });
      await minutesAgo(waited.approvalId, 11);
      expect((await c.card(waited.approvalId)).outcome).toMatchObject({ state: 'failed', reason: "It didn't go out." });
      // Were that server to come back now, it finds nothing to send.
      const { PluginCallsService } = await import('../src/plugins/services/plugin-calls.service.js');
      const calls = c.t.app.get(PluginCallsService) as unknown as { claim(id: string): Promise<unknown> };
      expect(await calls.claim(waited.approvalId)).toBeNull();
      expect(c.subjects()).not.toContain('Nobody took it');
      await c.t.redis.del(`otterflo:plugins:held:${waited.approvalId}`);
    });

    it("says that it can't tell when the server stopped while it was sending", async () => {
      const { id } = await allowed(c.email(run.client, { subject: 'Cut off' }));
      await c.outcome(id, 'sent');
      await c.t.db.query(`UPDATE plugin_calls SET outcome = 'running', finished_at = NULL WHERE approval_id = $1`, [id]);
      await minutesAgo(id, 30);
      expect((await c.card(id)).outcome).toMatchObject({ state: 'sending' });
      await minutesAgo(id, 46);
      expect((await c.card(id)).outcome).toMatchObject({ state: 'failed', reason: "We can't tell whether it went out. It may have, even if the Sent folder doesn't show it.", unsure: true });
    });
  });

  describe('when no answer comes back', () => {
    const UNANSWERED = "No answer came back, so nobody can tell whether it was done. Tell the person you work for, and don't call it again unless they ask.";
    const TRY_AGAIN = "The mail server of Alex's Email can't be reached right now. Try again shortly.";
    let connect: ConnectClient;

    /** The mail server takes every email, and goes quiet before it says so. */
    const quietMail = async <T>(work: () => Promise<T>): Promise<T> => {
      const real = c.mail.run;
      c.mail.run = async (login, sku, input, signal) => {
        await real.call(c.mail, login, sku, input, signal);
        throw new MailError('unreachable', 'smtp.acme.example took too long to answer (more than 30 seconds).', true);
      };
      try {
        return await work();
      } finally {
        c.mail.run = real;
      }
    };
    const times = (subject: string) => c.subjects().filter((one) => one === subject).length;

    beforeAll(async () => {
      const { ConnectService } = await import('../src/plugins/services/connect.service.js');
      connect = c.t.app.get(ConnectService).client;
    });

    it('tells the agent not to send it again by itself, also where its rule asks nobody', async () => {
      const rule = (send: string | null) => c.alex.agent.patch(`/v1/plugins/accounts/${c.mailbox}`).send({ rules: { send } }).expect(200);
      await quietMail(async () => {
        const { id, heard } = await allowed(c.email(run.client, { subject: 'Gone quiet' }));
        expect(heard.result.isError).toBe(true);
        expect(heard.text).toBe(UNANSWERED);
        // The copy is filed once the mail server has answered, so the Sent folder can't tell.
        const reason = "We can't tell whether it went out. It may have, even if the Sent folder doesn't show it.";
        expect(await c.outcome(id, 'failed')).toEqual({ state: 'failed', at: expect.any(String), reason, unsure: true });
        // No card stands between a second try and the mail server here.
        await rule('allowed');
        try {
          const unasked = await c.email(run.client, { subject: 'Gone quiet, unasked' });
          expect(unasked.result.isError).toBe(true);
          expect(unasked.text).toBe(UNANSWERED);
        } finally {
          await rule(null);
        }
      });
      // They had gone out, once each.
      expect([times('Gone quiet'), times('Gone quiet, unasked')]).toEqual([1, 1]);
    });

    it('still says to try again when nothing can have gone out, or when it only reads', async () => {
      const real = c.mail.run;
      const down = (mayBeDone: boolean) => async () => {
        throw new MailError('unreachable', 'smtp.acme.example took too long to answer (more than 30 seconds).', mayBeDone);
      };
      try {
        c.mail.run = down(false);
        const never = await allowed(c.email(run.client, { subject: 'Never left' }));
        expect(never.heard.text).toBe(TRY_AGAIN);
        expect(await c.outcome(never.id, 'failed')).toEqual({ state: 'failed', at: expect.any(String), reason: "It didn't go out: the mail server can't be reached." });
        c.mail.run = down(true);
        const read = await c.tool(run.client, 'run_plugin_api', { api: 'imap.folders', plugin: MAILBOX, input: {} });
        expect(read.text).toBe(TRY_AGAIN);
      } finally {
        c.mail.run = real;
      }
    });

    it('says which call of a batch it was, and that the rest did not run', async () => {
      const real = connect.call;
      connect.call = async (ws, input, options) => {
        const answer = await real.call(connect, ws, input, options);
        if (JSON.stringify(input.input).includes('Lost')) throw new CloudError(0, 'unreachable', "Otterflo Cloud can't be reached right now.");
        return answer;
      };
      try {
        const before = made();
        const { id, heard } = await allowed(pages([page('First'), page('Lost'), page('Third')]));
        expect(made() - before).toBe(2);
        expect(heard.body).toMatchObject({
          status: 'done',
          results: [{ output: { found: true } }],
          failed:
            "No answer came back for call 2 of 3, so nobody can tell whether it was done; any after it did not run. Tell the person you work for, and don't make that call again unless they ask.",
        });
        expect(await c.outcome(id, 'partly')).toMatchObject({ reason: "We can't tell whether all of it went out. Check the account before you send the rest again.", unsure: true });
      } finally {
        connect.call = real;
      }
    });

    it("doesn't say that a slow call did not run when only its answer can't be read", async () => {
      c.connect.slowNext = 1;
      const real = connect.result;
      connect.result = async () => {
        throw new CloudError(0, 'unreachable', "Otterflo Cloud can't be reached right now.");
      };
      let slow: Awaited<ReturnType<typeof allowed>>;
      try {
        slow = await allowed(pages([page('Slow, then quiet')]));
        const read = await c.tool(run.client, 'get_plugin_result', { requestId: slow.heard.body!.results[0].requestId });
        expect(read.result.isError).toBe(true);
        expect(read.text).toBe(
          "This call has no answer right now, so nobody can tell yet whether it was done. Ask for its answer again in a minute. If none comes, tell the person you work for, and don't run the API again unless they ask.",
        );
      } finally {
        connect.result = real;
      }
      expect(await c.outcome(slow.id, 'sent')).toMatchObject({ reason: null });
    });

    it('never tells an agent that would change such a card to ask for it anew', async () => {
      const { id } = await quietMail(() => allowed(c.email(run.client, { subject: 'Gone quiet, then changed' })));
      const told = await c.email(run.client, { subject: 'The change' }, { replaces: id });
      expect(told.result.isError).toBe(true);
      expect(told.text).toBe(
        'The person you work for said yes to that card before you changed it, and nobody can tell whether it went out. ' +
          "Nothing new was asked: tell them so, and don't send another unless they ask.",
      );
      expect(await c.cards()).toEqual([]);
      expect([times('Gone quiet, then changed'), times('The change')]).toEqual([1, 0]);
    });

    it("tells a custom plugin's lost answer from a server that was never reached", async () => {
      const close = (plugin: string, tool: string) => c.tool(run.client, 'run_plugin_api', { plugin, api: tool, input: { id: 'T-9' } });
      const calls = () => c.server.calls.filter((call) => call.tool === 'lost_ticket').length;
      const lost = await allowed(close('Support desk', 'lost_ticket'));
      expect(lost.heard.result.isError).toBe(true);
      expect(lost.heard.text).toBe(UNANSWERED);
      expect(await c.outcome(lost.id, 'failed')).toMatchObject({ reason: "We can't tell whether it went out. Check the account before you send it again." });
      expect(calls()).toBe(1);

      const old = await startTestMcpServer({ auth: 'none', name: 'acme-old', tools: () => [{ name: 'close_ticket', description: 'Close a ticket.', annotations: { destructiveHint: true } }] });
      await c.alex.agent.post(`/v1/workspaces/${c.ws}/mcp-servers`).send({ url: old.url, name: 'Old desk', auth: 'none', sharing: 'only_me' }).expect(201);
      const asked = close('Old desk', 'close_ticket');
      const card = await c.waitingCard(run.id);
      await old.close();
      await c.answer(card.id, { decision: 'allow_once' }).expect(200);
      expect((await asked).text).toBe('Old desk couldn’t be reached. The call did not run. Try again shortly.');
      expect(await c.outcome(card.id, 'failed')).toMatchObject({ reason: "It didn't go out: the plugin's server can't be reached." });
      expect(old.calls).toEqual([]);
    });

    it("tells an agent on a person's own computer the same", async () => {
      const local = await c.localAgent(c.alex);
      const asked = (await c.email(local, { subject: 'Gone quiet, from my computer' })).body!;
      expect(asked).toMatchObject({ status: 'waiting' });
      await quietMail(async () => {
        await c.answer(asked.approvalId, { decision: 'allow_once' }).expect(200);
        await c.outcome(asked.approvalId, 'failed');
      });
      expect((await c.tool(local, 'check_approval', { approvalId: asked.approvalId })).body).toMatchObject({ status: 'failed', errorCode: 'unreachable', message: UNANSWERED });
    });
  });

  it("tells an agent on a person's own computer how it ended, too", async () => {
    const local = await c.localAgent(c.alex);
    const asked = (await c.email(local, { subject: 'From my computer', to: ['gone@globex.invalid'] })).body!;
    expect(asked).toMatchObject({ status: 'waiting' });
    await c.answer(asked.approvalId, { decision: 'allow_once' }).expect(200);
    expect((await c.tool(local, 'check_approval', { approvalId: asked.approvalId })).body).toMatchObject({ status: 'failed', errorCode: 'recipients_rejected', summary: 'Send an email to gone@globex.invalid' });
    expect((await c.card(asked.approvalId)).outcome).toMatchObject({ state: 'failed', reason: "It didn't go out: the mail server refused the addresses." });
  });
});
