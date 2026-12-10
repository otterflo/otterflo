import { describe, expect, it } from 'vitest';
import { cleanReply, parseControl } from '../runner-channel.service.js';

const RUN = '3f8e1c2a-0000-4000-8000-000000000001';
const CARD = '3f8e1c2a-0000-4000-8000-000000000002';

describe("a remote runner's channel", () => {
  it('passes control messages on as the runner reads them', () => {
    expect(parseControl({ runId: RUN, type: 'stop' })).toEqual({ runId: RUN, type: 'stop' });
    expect(parseControl({ runId: RUN, type: 'hold', approvalId: CARD })).toEqual({ runId: RUN, type: 'hold', approvalId: CARD });
    expect(parseControl({ runId: RUN, type: 'resume', approvalId: CARD, decision: 'deny', message: '', by: '{"userId":"u","name":"Alex Morgan"}' })).toEqual({
      runId: RUN,
      type: 'resume',
      approvalId: CARD,
      decision: 'deny',
      message: null,
      by: { userId: 'u', name: 'Alex Morgan' },
    });
    // A move's stop to a place that answers: save first (contracts/github.md, "Moving keeps the code").
    expect(parseControl({ runId: RUN, type: 'stop', reason: 'moved', from: "Alex's MacBook Pro" })).toEqual({ runId: RUN, type: 'stop', reason: 'moved', from: "Alex's MacBook Pro" });
    expect(parseControl({ runId: RUN, type: 'stop', reason: 'whatever' })).toEqual({ runId: RUN, type: 'stop' });
    expect(parseControl({ runId: 'nope', type: 'stop' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'restart' })).toBeNull();
  });

  it("passes a person's message for a run at work on, and its removal (contracts/agent-runs.md, \"Messages while a run works\")", () => {
    expect(parseControl({ runId: RUN, type: 'message', messageId: CARD, text: 'Use the blue logo.', name: 'Alex Morgan', delivery: 'steer' })).toEqual({
      runId: RUN,
      type: 'message',
      messageId: CARD,
      text: 'Use the blue logo.',
      name: 'Alex Morgan',
      delivery: 'steer',
    });
    expect(parseControl({ runId: RUN, type: 'message', messageId: CARD, text: 'Then the footer.', delivery: 'follow_up' })).toMatchObject({ delivery: 'follow_up', name: '' });
    expect(parseControl({ runId: RUN, type: 'drop_message', messageId: CARD })).toEqual({ runId: RUN, type: 'drop_message', messageId: CARD });
    // Not the swarm `steer`, which a remote runner isn't sent; and nothing half-made.
    expect(parseControl({ runId: RUN, type: 'message', messageId: CARD, text: 'x', delivery: 'interrupt' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'message', messageId: 'nope', text: 'x', delivery: 'steer' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'message', messageId: CARD, text: '', delivery: 'steer' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'drop_message' })).toBeNull();
  });

  it("passes a plan's new rules on as an object, and drops rules it can't read", () => {
    // contracts/agent-runs.md, "Plan first": the rules once a plan is approved.
    expect(parseControl({ runId: RUN, type: 'rules', rules: '{"shell":"allowed","edit":"ask","x":"maybe"}' })).toEqual({
      runId: RUN,
      type: 'rules',
      rules: { shell: 'allowed', edit: 'ask' },
    });
    expect(parseControl({ runId: RUN, type: 'rules', rules: '{}' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'rules', rules: '["shell"]' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'rules', rules: 'not json' })).toBeNull();
    expect(parseControl({ runId: RUN, type: 'rules' })).toBeNull();
  });

  it("keeps a runner's reply to its two shapes", () => {
    expect(cleanReply({ ok: true, result: { rows: [[1]] }, extra: 1 })).toEqual({ ok: true, result: { rows: [[1]] } });
    expect(cleanReply({ ok: false, error: { code: 'rejected', message: 'Unknown column', sqlstate: '42703', detail: 'x' } })).toEqual({
      ok: false,
      error: { code: 'rejected', message: 'Unknown column', sqlstate: '42703' },
    });
    expect(cleanReply({ ok: false, error: { code: 'pwned', message: '', sqlstate: 'nope' } })).toEqual({
      ok: false,
      error: { code: 'internal', message: 'The runner could not answer.' },
    });
    expect(cleanReply('garbage')).toMatchObject({ ok: false, error: { code: 'internal' } });
  });
});
