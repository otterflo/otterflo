import { describe, expect, it } from 'vitest';
import type { CardCall } from '../card-outcomes.js';
import { cardToReplace, type NamedCard, noLongerWaits, notHereToChange } from '../replaced-cards.js';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000);
const card = (facts: Partial<NamedCard> = {}): NamedCard => ({
  id: 'a1',
  runId: 'r1',
  tool: 'run_plugin_api',
  status: 'allowed',
  message: null,
  plugin: { inputs: [{}] },
  createdAt: minutesAgo(90),
  decidedAt: minutesAgo(5),
  expiresAt: new Date(NOW + 3_600_000),
  waits: false,
  runGoes: true,
  call: null,
  ...facts,
});
const call = (facts: Partial<CardCall> = {}): CardCall => ({ outcome: 'allowed', errorCode: null, finishedAt: minutesAgo(5), ...facts });

describe('noLongerWaits', () => {
  it('says what a yes came to, and never that it should go out again by itself', () => {
    const yes = 'The person you work for said yes to that card before you changed it';
    const told = "Nothing new was asked: tell them so, and don't send another unless they ask.";
    const went = (minutes: number) => noLongerWaits(card({ call: call({ finishedAt: minutesAgo(minutes) }) }), NOW);
    expect(went(0)).toBe(`${yes}, and it went out less than a minute ago. ${told}`);
    expect(went(1)).toBe(`${yes}, and it went out 1 minute ago. ${told}`);
    expect(went(59)).toBe(`${yes}, and it went out 59 minutes ago. ${told}`);
    expect(went(119)).toBe(`${yes}, and it went out 1 hour ago. ${told}`);
    expect(went(1439)).toBe(`${yes}, and it went out 23 hours ago. ${told}`);
    expect(went(2879)).toBe(`${yes}, and it went out 47 hours ago. ${told}`);
    expect(went(2880)).toBe(`${yes}, and it went out 2 days ago. ${told}`);
    // A clock that is ahead says no more than that.
    expect(went(-5)).toBe(`${yes}, and it went out less than a minute ago. ${told}`);
    expect(noLongerWaits(card({ call: call({ outcome: 'running', finishedAt: null }) }), NOW)).toBe(`${yes}, and it is on its way. ${told}`);
    expect(noLongerWaits(card({ decidedAt: minutesAgo(0), call: call({ outcome: 'waiting', finishedAt: null }) }), NOW)).toBe(`${yes}, and it is on its way. ${told}`);
    // Its call isn't on record any more: it may have gone out, so nothing is asked again.
    expect(noLongerWaits(card(), NOW)).toBe(`${yes}, and what became of it isn't on record any more. ${told}`);
    expect(noLongerWaits(card({ call: call({ errorCode: 'recipients_rejected' }) }), NOW)).toBe(
      `${yes}. Some of it didn't go out: the mail server refused some of the addresses. Nothing new was asked: tell them so, and ask before you send the rest.`,
    );
    const anew = 'To ask for this one, call this again without replaces.';
    expect(noLongerWaits(card({ call: call({ outcome: 'failed', errorCode: 'mail_unreachable' }) }), NOW)).toBe(`${yes}. It didn't go out: the mail server can't be reached. ${anew}`);
    expect(noLongerWaits(card({ call: call({ outcome: 'canceled', errorCode: 'no_longer_allowed' }) }), NOW)).toBe(`${yes}. It didn't go out: by then, the account or its rule no longer let it. ${anew}`);
  });

  it("doesn't invite another when nobody can tell whether that one went out", () => {
    const unknown =
      'The person you work for said yes to that card before you changed it, and nobody can tell whether it went out. ' +
      "Nothing new was asked: tell them so, and don't send another unless they ask.";
    for (const plugin of [{ inputs: [{}] }, { inputs: [{}], account: { provider: 'imap' }, ability: { id: 'send' } }]) {
      for (const errorCode of ['unreachable', 'unavailable', 'server_error', 'unsure']) expect(noLongerWaits(card({ plugin, call: call({ outcome: 'failed', errorCode }) }), NOW)).toBe(unknown);
      // Its server stopped while it was going out.
      expect(noLongerWaits(card({ plugin, call: call({ outcome: 'running', finishedAt: null }) }), NOW + 60 * 60_000)).toBe(unknown);
    }
  });

  it('says how it ended without a yes', () => {
    const otherwise = 'If they asked for this change, call this again without replaces; otherwise carry on without it.';
    expect(noLongerWaits(card({ status: 'denied' }), NOW)).toBe(`The person you work for said no to that card. ${otherwise}`);
    expect(noLongerWaits(card({ status: 'denied', message: ' Shorter ' }), NOW)).toBe(`The person you work for said no to that card: Shorter. ${otherwise}`);
    expect(noLongerWaits(card({ status: 'denied', message: 'Why Riley?' }), NOW)).toBe(`The person you work for said no to that card: Why Riley? ${otherwise}`);
    const ended = 'Nobody answered that card in time, so it never went out. To ask for this one, call this again without replaces.';
    expect(noLongerWaits(card({ status: 'expired' }), NOW)).toBe(ended);
    expect(noLongerWaits(card({ status: 'pending', decidedAt: null, expiresAt: minutesAgo(1) }), NOW)).toBe(ended);
    // The note kept with a closed card names an account: the agent hears that it was closed.
    expect(noLongerWaits(card({ status: 'canceled', message: 'alex@acme.example was disconnected.' }), NOW)).toBe(
      'That card was closed before it was answered, so it never went out. To ask for this one, call this again without replaces.',
    );
  });

  it('names the card that took its place', () => {
    expect(noLongerWaits(card({ status: 'canceled', plugin: { replacedBy: 'a2' } }), NOW)).toBe("Another card took that one's place already. To change it, call this again with replaces set to a2.");
  });
});

describe('cardToReplace', () => {
  it('is null for a card it finds nothing of, in the words of one that is nobody’s', async () => {
    const asked: unknown[][] = [];
    const none = async (_sql: string, params: unknown[]) => {
      asked.push(params);
      return [];
    };
    const place = { workspaceId: 'w', userId: 'u' };
    expect(await cardToReplace(none, 'a1', { ...place, run: { id: 'r1', chatId: 'c1', taskId: null } })).toBeNull();
    expect(await cardToReplace(none, 'a1', { ...place, session: { connectionId: null, apiKeyId: 'k1' } })).toBeNull();
    expect(asked).toEqual([
      ['a1', 'w', 'u', 'r1', 'c1', null, null, null],
      ['a1', 'w', 'u', null, null, null, null, 'k1'],
    ]);
    expect(notHereToChange('a1')).toContain('There is no card a1 here to change.');
  });

  it('holds the card only when asked to', async () => {
    const statements: string[] = [];
    const query = async (sql: string) => {
      statements.push(sql);
      return [];
    };
    const place = { workspaceId: 'w', userId: 'u', run: { id: 'r1', chatId: null, taskId: 'DEV-1' } };
    await cardToReplace(query, 'a1', place);
    await cardToReplace(query, 'a1', place, { hold: true });
    expect(statements.map((sql) => /FOR UPDATE OF a$/.test(sql))).toEqual([false, true]);
  });
});
