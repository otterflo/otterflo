import { describe, expect, it } from 'vitest';
import { endOf, endOfWrite, type WriteEnd } from '../write-ends.js';

const done = { output: { found: true, data: { id: 'msg_1' } }, items: 1 };
const missed = (reason?: unknown) => ({ output: { found: false, data: null, ...(reason === undefined ? {} : { reason }) }, items: 0 });
const running = { status: 'running', requestId: 'call_1', retryAfterSeconds: 2 };
const ends = (...results: Array<Record<string, unknown>>) => results.map((result) => endOf(result));

describe('endOf', () => {
  it('tells what was done from what was not, and from what is still going', () => {
    expect(endOf(done)).toEqual({ did: 'all', code: null });
    expect(endOf(missed('message_rejected'))).toEqual({ did: 'none', code: 'message_rejected' });
    expect(endOf(running)).toEqual({ did: 'unknown', code: null });
    // A custom plugin's tool that says it failed.
    expect(endOf({ output: { isError: true, content: [] } })).toEqual({ did: 'none', code: 'tool_error' });
    expect(endOf({ output: { isError: false, content: [] } })).toEqual({ did: 'all', code: null });
  });

  it('counts an email some of whose addresses were refused as done in part', () => {
    const sent = { output: { found: true, data: { sent: true, accepted: ['sam@acme.example'], rejected: ['nobody@acme.example'] } }, items: 1 };
    expect(endOf(sent)).toEqual({ did: 'some', code: 'recipients_rejected' });
    expect(endOf({ output: { found: true, data: { sent: true, accepted: ['sam@acme.example'], rejected: [] } }, items: 1 })).toEqual({ did: 'all', code: null });
    // Only an email says so: another app's own list of that name means something else.
    expect(endOf({ output: { found: true, data: { rejected: ['row 3'] } }, items: 1 })).toEqual({ did: 'all', code: null });
  });

  it('keeps a reason only when it is a code, never words from outside', () => {
    for (const reason of [undefined, null, 42, '', 'User bob@acme.example not found', 'Not Found', 'x'.repeat(61), 'sk-live-1']) {
      expect(endOf(missed(reason))).toEqual({ did: 'none', code: 'not_done' });
    }
  });
});

describe('endOfWrite', () => {
  const is = (value: WriteEnd) => value;

  it('is done when all of it was', () => {
    expect(endOfWrite(ends(done, done), null)).toEqual(is({ did: 'all', code: null }));
  });

  it('is done in part when some of it was, with the first reason', () => {
    expect(endOfWrite(ends(done, missed('not_found'), missed('too_large')), null)).toEqual(is({ did: 'some', code: 'not_found' }));
    // What stopped the rest says more than what one of them answered.
    expect(endOfWrite(ends(done, missed('not_found')), 'account_rate_limited')).toEqual(is({ did: 'some', code: 'account_rate_limited' }));
    expect(endOfWrite(ends(done), 'plan_limit')).toEqual(is({ did: 'some', code: 'plan_limit' }));
    expect(endOfWrite(ends(done, { output: { isError: true, content: [] } }), null)).toEqual(is({ did: 'some', code: 'tool_error_partly' }));
  });

  it('is not done when none of it was', () => {
    expect(endOfWrite([], 'account_needs_reconnect')).toEqual(is({ did: 'none', code: 'account_needs_reconnect' }));
    expect(endOfWrite(ends(missed('recipients_rejected')), null)).toEqual(is({ did: 'none', code: 'recipients_rejected' }));
    expect(endOfWrite(ends(missed('not_found')), 'plan_limit')).toEqual(is({ did: 'none', code: 'plan_limit' }));
  });

  it("isn't known while one of its calls still goes, whatever the others say", () => {
    expect(endOfWrite(ends(done, running), null)).toEqual(is({ did: 'unknown', code: null }));
    expect(endOfWrite(ends(missed('not_found'), running), 'plan_limit')).toEqual(is({ did: 'unknown', code: null }));
  });
});
