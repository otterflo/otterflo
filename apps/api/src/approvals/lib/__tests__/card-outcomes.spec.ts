import { describe, expect, it } from 'vitest';
import { codeMayBeDone } from '../../../plugins/lib/lost-answers.js';
import { type CardCall, NOT_TAKEN_MINUTES, type OutcomeCard, outcomeOf, REASON_CODES, STILL_SENDING_MINUTES } from '../card-outcomes.js';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000);
const card = (facts: Partial<OutcomeCard> = {}): OutcomeCard => ({
  tool: 'run_plugin_api',
  status: 'allowed',
  message: null,
  plugin: { account: { id: 'acc-1' }, inputs: [{}] },
  createdAt: minutesAgo(60),
  decidedAt: minutesAgo(1),
  expiresAt: new Date(NOW + 3_600_000),
  ...facts,
});
const call = (facts: Partial<CardCall> = {}): CardCall => ({ outcome: 'allowed', errorCode: null, finishedAt: minutesAgo(0.5), ...facts });

describe('outcomeOf', () => {
  it('has nothing to say about a card that writes to no app', () => {
    for (const tool of ['write_file', 'Bash', 'ask_person', 'ask_to_merge', 'propose_plan', 'update_routine']) {
      for (const status of ['pending', 'allowed', 'denied', 'expired', 'canceled'] as const) {
        expect(outcomeOf(card({ tool, plugin: null, status }), null, NOW)).toBeNull();
      }
    }
    // A custom plugin's write is one; so is a card kept without what it would send.
    expect(outcomeOf(card({ plugin: { mcp: { serverId: 's', tool: 'close_ticket' } } }), call(), NOW)?.state).toBe('sent');
    expect(outcomeOf(card({ plugin: null }), call(), NOW)?.state).toBe('sent');
  });

  it('waits until its answer or its end, whatever its call says', () => {
    expect(outcomeOf(card({ status: 'pending', decidedAt: null }), call({ outcome: 'waiting', finishedAt: null }), NOW)).toEqual({ state: 'waiting', at: minutesAgo(60), reason: null });
    // Past its end nobody can answer it, also before the sweep has closed it.
    const end = minutesAgo(5);
    expect(outcomeOf(card({ status: 'pending', decidedAt: null, expiresAt: end }), null, NOW)).toEqual({ state: 'expired', at: end, reason: null });
    expect(outcomeOf(card({ status: 'pending', decidedAt: null, expiresAt: new Date(NOW + 1) }), null, NOW)?.state).toBe('waiting');
    expect(outcomeOf(card({ status: 'pending', decidedAt: null, expiresAt: null }), null, NOW)?.state).toBe('waiting');
  });

  it('says how a card ended that never went out, never in the words kept with it', () => {
    const message = 'Not to bob@acme.example, his key is sk-live-1';
    expect(outcomeOf(card({ status: 'denied', message }), null, NOW)).toEqual({ state: 'denied', at: minutesAgo(1), reason: null });
    expect(outcomeOf(card({ status: 'expired' }), null, NOW)).toEqual({ state: 'expired', at: minutesAgo(1), reason: null });
    expect(outcomeOf(card({ status: 'expired', plugin: { tooBig: true } }), null, NOW)).toEqual({
      state: 'expired',
      at: minutesAgo(1),
      reason: "It didn't go out: it was too big to keep once its agent had stopped waiting.",
    });
    // Closed with its account or its rule: the note kept with it can name an address.
    expect(outcomeOf(card({ status: 'canceled', message }), null, NOW)).toEqual({ state: 'canceled', at: minutesAgo(1), reason: "It didn't go out: the account can't be used for it any more." });
    // Its agent changed what it would send: the newer card says how that went.
    expect(outcomeOf(card({ status: 'canceled', plugin: { replacedBy: 'a2' } }), call({ outcome: 'canceled', errorCode: 'replaced' }), NOW)).toEqual({
      state: 'canceled',
      at: minutesAgo(1),
      reason: "It didn't go out: a newer version took its place.",
    });
    // Its run had ended before the card was kept, so nobody ever saw it wait.
    expect(outcomeOf(card({ status: 'canceled', decidedAt: null }), null, NOW)).toEqual({ state: 'canceled', at: minutesAgo(60), reason: "It didn't go out: its agent had stopped by then." });
  });

  it('is on its way from the yes until its call says how it went', () => {
    expect(outcomeOf(card(), call({ outcome: 'waiting', finishedAt: null }), NOW)).toEqual({ state: 'sending', at: minutesAgo(1), reason: null });
    expect(outcomeOf(card({ decidedAt: minutesAgo(STILL_SENDING_MINUTES - 1) }), call({ outcome: 'running', finishedAt: null }), NOW)?.state).toBe('sending');
  });

  it("doesn't stay on its way for good when a server stopped in the middle", () => {
    // Nobody took the call after the yes, and nobody will: it didn't go out.
    const never = card({ decidedAt: minutesAgo(NOT_TAKEN_MINUTES) });
    expect(outcomeOf(never, call({ outcome: 'waiting', finishedAt: null }), NOW)).toEqual({ state: 'failed', at: minutesAgo(0), reason: "It didn't go out." });
    // Taken and never finished: only the account knows.
    const cut = card({ decidedAt: minutesAgo(STILL_SENDING_MINUTES + 5) });
    expect(outcomeOf(cut, call({ outcome: 'running', finishedAt: null }), NOW)).toEqual({
      state: 'failed',
      at: minutesAgo(5),
      reason: "We can't tell whether it went out. Check the account before you send it again.",
      unsure: true,
    });
  });

  it('went out whole, in part, or not at all', () => {
    const at = minutesAgo(0.5);
    expect(outcomeOf(card(), call(), NOW)).toEqual({ state: 'sent', at, reason: null });
    expect(outcomeOf(card(), call({ outcome: 'ran' }), NOW)).toEqual({ state: 'sent', at, reason: null });
    expect(outcomeOf(card(), call({ errorCode: 'account_rate_limited' }), NOW)).toEqual({ state: 'partly', at, reason: "Some of it didn't go out: the app limits this account for now." });
    expect(outcomeOf(card(), call({ outcome: 'failed', errorCode: 'account_needs_reconnect' }), NOW)).toEqual({ state: 'failed', at, reason: "It didn't go out: the account needs to be connected again." });
    // A custom plugin that answered only errors did nothing, though its call is kept as one that ran.
    expect(outcomeOf(card(), call({ errorCode: 'tool_error' }), NOW)).toEqual({ state: 'failed', at, reason: "It didn't go out: the plugin answered with an error." });
    expect(outcomeOf(card(), call({ errorCode: 'tool_error_partly' }), NOW)).toEqual({ state: 'partly', at, reason: "Some of it didn't go out: the plugin answered with an error." });
    expect(outcomeOf(card(), call({ outcome: 'canceled', errorCode: 'task_team' }), NOW)).toEqual({ state: 'canceled', at, reason: "It didn't go out: by then, not everyone on the task's team could use the account." });
    // Refused addresses read differently when some were taken.
    expect(outcomeOf(card(), call({ outcome: 'failed', errorCode: 'recipients_rejected' }), NOW)?.reason).toBe("It didn't go out: the mail server refused the addresses.");
    expect(outcomeOf(card(), call({ errorCode: 'recipients_rejected' }), NOW)?.reason).toBe("Some of it didn't go out: the mail server refused some of the addresses.");
    // An older row may have no end of its own.
    expect(outcomeOf(card(), call({ finishedAt: null }), NOW)).toEqual({ state: 'sent', at: minutesAgo(1), reason: null });
  });

  it("doesn't say it failed when only the answer is missing", () => {
    for (const errorCode of ['unreachable', 'unavailable', 'server_error', 'unsure']) {
      expect(codeMayBeDone(errorCode)).toBe(true);
      expect(outcomeOf(card(), call({ outcome: 'failed', errorCode }), NOW)).toMatchObject({ state: 'failed', reason: "We can't tell whether it went out. Check the account before you send it again.", unsure: true });
      expect(outcomeOf(card(), call({ errorCode }), NOW)).toMatchObject({ state: 'partly', reason: "We can't tell whether all of it went out. Check the account before you send the rest again.", unsure: true });
    }
    // A server that was never reached got nothing.
    expect(outcomeOf(card(), call({ outcome: 'failed', errorCode: 'mail_unreachable' }), NOW)?.reason).toBe("It didn't go out: the mail server can't be reached.");
    expect(outcomeOf(card(), call({ outcome: 'failed', errorCode: 'plugin_unreachable' }), NOW)?.reason).toBe("It didn't go out: the plugin's server can't be reached.");
    for (const code of [...REASON_CODES, 'not_done', '', null]) {
      expect(codeMayBeDone(code), String(code)).toBe(false);
      // Said by a field of its own, so that no page has to read it out of the sentence.
      for (const facts of [{ outcome: 'failed', errorCode: code }, { errorCode: code }]) expect(outcomeOf(card(), call(facts), NOW), String(code)).not.toHaveProperty('unsure');
    }
  });

  it("warns that a mailbox's Sent folder doesn't show an email whose answer was lost", () => {
    const from = (provider: string, ability: string) => card({ plugin: { account: { id: 'acc-1', provider }, ability: { id: ability }, inputs: [{}] } });
    const reason = (one: OutcomeCard, facts: Partial<CardCall>) => outcomeOf(one, call(facts), NOW)?.reason;
    const mailbox = from('imap', 'send');
    expect(reason(mailbox, { outcome: 'failed', errorCode: 'unreachable' })).toBe("We can't tell whether it went out. It may have, even if the Sent folder doesn't show it.");
    expect(reason(mailbox, { errorCode: 'unreachable' })).toBe("We can't tell whether all of it went out. One more may have than the Sent folder shows.");
    expect(reason({ ...mailbox, decidedAt: minutesAgo(STILL_SENDING_MINUTES + 5) }, { outcome: 'running', finishedAt: null })).toContain('Sent folder');
    // One that surely didn't go out needs no warning, and only an email has a Sent folder.
    expect(reason(mailbox, { outcome: 'failed', errorCode: 'mail_unreachable' })).toBe("It didn't go out: the mail server can't be reached.");
    for (const other of [from('imap', 'draft'), from('gmail', 'send'), from('notion', 'change')]) expect(reason(other, { outcome: 'failed', errorCode: 'unreachable' })).toContain('Check the account');
  });

  it('knows nothing of an answered card whose call is no longer kept', () => {
    expect(outcomeOf(card({ decidedAt: minutesAgo(91 * 24 * 60) }), null, NOW)).toBeNull();
  });

  it('gives an unknown code no words but its own plain ones', () => {
    for (const errorCode of ['ECONNRESET', '550 5.1.1 <bob@acme.example> user unknown', 'sk-live-1', 'constructor', '__proto__', 'toString', '']) {
      expect(outcomeOf(card(), call({ outcome: 'failed', errorCode }), NOW)?.reason).toBe("It didn't go out.");
      expect(outcomeOf(card(), call({ outcome: 'canceled', errorCode }), NOW)?.reason).toBe("It didn't go out.");
      if (errorCode) expect(outcomeOf(card(), call({ errorCode }), NOW)).toMatchObject({ state: 'partly', reason: "Some of it didn't go out." });
    }
    expect(outcomeOf(card(), call({ outcome: 'failed', errorCode: null }), NOW)?.reason).toBe("It didn't go out.");
    expect(outcomeOf(card(), call({ outcome: 'refused', errorCode: 'off' }), NOW)).toMatchObject({ state: 'failed', reason: "It didn't go out." });
  });

  it('gives every code one plain sentence', () => {
    for (const errorCode of REASON_CODES) {
      for (const outcome of ['failed', 'canceled', 'allowed'] as const) {
        const reason = outcomeOf(card(), call({ outcome, errorCode }), NOW)?.reason;
        expect(reason, `${outcome} ${errorCode}`).toMatch(/^(It didn't go out|Some of it didn't go out): ([a-z]|Otterflo)[^:"“”@—]+\.$/);
      }
    }
  });
});
