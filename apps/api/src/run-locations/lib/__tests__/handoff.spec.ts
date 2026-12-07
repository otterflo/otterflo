import { describe, expect, it } from 'vitest';
import { codeLines, HANDOFF_MESSAGE_CHARS, handoffNote, summarize } from '../handoff.js';

describe('the handoff note', () => {
  it('keeps the last message and the last 20 steps', () => {
    const events = [
      ...Array.from({ length: 25 }, (_, i) => ({ type: 'step.started', data: { title: `Step ${i + 1}` } })),
      { type: 'message.completed', data: { text: 'First pass done.' } },
      { type: 'message.delta', data: { text: 'Now fixing ' } },
      { type: 'message.delta', data: { text: 'the tests' } },
    ];
    const summary = summarize(events);
    expect(summary.lastMessage).toBe('Now fixing the tests');
    expect(summary.steps).toHaveLength(20);
    expect(summary.steps[0]).toBe('Step 6');
  });

  it('cuts a long message', () => {
    const summary = summarize([{ type: 'message.completed', data: { text: 'x'.repeat(5_000) } }]);
    expect(summary.lastMessage).toHaveLength(HANDOFF_MESSAGE_CHARS);
    expect(summary.lastMessage?.endsWith('…')).toBe(true);
  });

  it('says where it started and what it did there', () => {
    const note = handoffNote({ agentName: 'Claude Code', fromName: "Alex's MacBook Pro", reason: 'asleep', summary: { lastMessage: 'Half done.', steps: ['Read plan.md', 'Edit plan.md'] } });
    expect(note).toBe(
      "Claude Code started this on Alex's MacBook Pro, which went to sleep before it finished. What it did there: Its last steps: Read plan.md; Edit plan.md. " +
        'Its last message: "Half done." Carry on from what is in the folder now: changes it made there after it stopped aren\'t here yet.',
    );
    expect(handoffNote({ agentName: 'Codex', fromName: 'alex-server', reason: 'offline', summary: { lastMessage: null, steps: [] } })).toBe(
      "Codex started this on alex-server, which went offline before it finished. Carry on from what is in the folder now: changes it made there after it stopped aren't here yet.",
    );
  });

  it('says what the move pushed, and what stayed behind (contracts/github.md, "Moving keeps the code")', () => {
    const note = handoffNote({
      agentName: 'Claude Code',
      fromName: "Alex's MacBook Pro",
      reason: 'moved',
      summary: { lastMessage: null, steps: [] },
      code: { answered: true, pushed: [{ repo: 'acme/lib', branch: 'otterflo/ENG-1-fix' }], notPushed: [{ repo: 'acme/app' }] },
    });
    expect(note).toContain('Its work in acme/lib was pushed to otterflo/ENG-1-fix before the move: the checkout here starts from it.');
    expect(note).toContain("Changes in acme/app on Alex's MacBook Pro weren't pushed: they are still there.");
    expect(codeLines('alex-server', { answered: false, pushed: [], notPushed: [] })).toEqual([
      "alex-server didn't say in time whether it pushed its work, so changes there may not be here yet.",
    ]);
    expect(codeLines('alex-server', { answered: true, pushed: [], notPushed: [] })).toEqual([]);
  });
});
