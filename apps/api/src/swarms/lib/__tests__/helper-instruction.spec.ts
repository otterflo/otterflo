import { describe, expect, it } from 'vitest';
import { cut, helperInstruction, messagesPrompt, retryInstruction, startNote, wakeText } from '../helper-instruction.js';
import { canLead, typesOnly } from '../leading.js';
import { DEFAULT_HELPERS_SETTINGS } from '../limits.js';

describe("a helper's lines", () => {
  it('say whose helper it is, what it may change, and where its summary goes', () => {
    expect(helperInstruction({ leadAgent: 'Claude Code', person: 'Alex Morgan', scope: { write: ['/Engineering/web/src/pricing'], shared: [] } })).toBe(
      'You are a helper of Claude Code for Alex Morgan. You may change only /Engineering/web/src/pricing. ' +
        'Shared files change only through write_file with baseVersion. End with a short summary: it goes back to Claude Code.',
    );
    expect(helperInstruction({ leadAgent: 'Otterflo', person: 'Sam Taylor', scope: { write: ['/Marketing/copy', '/Marketing/banner'], shared: ['/Marketing/plan.md'] } })).toContain(
      'You may change only /Marketing/copy and /Marketing/banner. Shared files (/Marketing/plan.md) change only through write_file with baseVersion.',
    );
  });

  it("say a retry's number and pass a lead's message on", () => {
    expect(retryInstruction({ attempt: 2, extra: 'Use the new prices.' })).toBe(
      "This is run 2 on this task: earlier runs' work is in its folder and its session.\n\nUse the new prices.",
    );
    expect(messagesPrompt([{ from: 'Claude Code', text: 'Skip the footer.' }])).toBe('Claude Code (lead) says:\n\nSkip the footer.');
  });
});

describe("a lead's wake text", () => {
  it("gives each ended helper's state and summary, cut to 2,000 characters, and how to read more", () => {
    const text = wakeText({
      reason: 'helpers',
      helpers: [
        { helper: 'DEV-13', title: 'Pricing table', state: 'finished', result: { summary: 'Built the table.', error: null, changedFiles: ['/Engineering/web/src/pricing/Table.tsx'], conflicts: [], stoppedBy: null } },
        { helper: 'DEV-14', title: 'Plan copy', state: 'failed', result: { summary: null, error: 'x'.repeat(3000), changedFiles: [], conflicts: [], stoppedBy: null } },
        { helper: 'DEV-15', title: 'Check prices', state: 'working', result: null },
      ],
    });
    expect(text).toContain('DEV-13 "Pricing table" finished.\nBuilt the table.\nChanged: /Engineering/web/src/pricing/Table.tsx');
    expect(text).toContain(`DEV-14 "Plan copy" failed.\n${'x'.repeat(1999)}…`);
    expect(text).toContain('Still going: DEV-15 (working).');
    expect(text).toContain('Read a whole result with get_helper_result.');
  });

  it("ends a chat lead's news asking it to post what it decided, since their reports are in its chat", () => {
    const ended = [{ helper: 'DEV-13', title: 'Pricing table', state: 'finished' as const, result: { summary: 'Built the table.', error: null, changedFiles: [], conflicts: [], stoppedBy: null } }];
    const text = wakeText({ reason: 'helpers', helpers: ended, chat: true });
    expect(text.endsWith('\n\nTheir reports are in the chat. Post what you decided: what you take from each, and what happens next.')).toBe(true);
    // A task lead's reports aren't posted, and a chat lead woken with no news has none to decide on.
    expect(wakeText({ reason: 'helpers', helpers: ended })).not.toContain('Their reports are in the chat');
    expect(wakeText({ reason: 'message', helpers: [{ helper: 'DEV-14', title: 'Plan copy', state: 'working', result: null }], message: { from: 'Alex Morgan', text: 'How is it going?' }, chat: true })).not.toContain(
      'Their reports are in the chat',
    );
  });

  it('carries a message from the chat, or says it waited too long', () => {
    expect(wakeText({ reason: 'message', helpers: [], message: { from: 'Alex Morgan', text: 'How is it going?' } })).toMatch(/^Alex Morgan sent a message while you waited:\n\nHow is it going\?/);
    expect(wakeText({ reason: 'timeout', helpers: [], waitedHours: 24 })).toMatch(/^You waited 24 hours for your helpers\./);
  });

  it('cuts with an ellipsis', () => {
    expect(cut('abcdef', 4)).toEqual({ text: 'abc…', truncated: true });
    expect(cut('abc', 4)).toEqual({ text: 'abc', truncated: false });
  });
});

describe("the start's note", () => {
  it('says what started, what waits for a place, and what to do next', () => {
    expect(startNote({ started: ['DEV-13', 'DEV-14', 'DEV-15'], pending: ['DEV-16'], local: false })).toBe(
      'Started 4 helpers; DEV-16 waits for a free place. End your turn when you have nothing else to do: Otterflo wakes you with their results.',
    );
    expect(startNote({ started: ['DEV-13'], pending: [], local: true })).toBe('Started 1 helper. Call wait_for_helpers to wait for their results, or come back later: results keep.');
  });
});

describe('who may lead', () => {
  const run = { kind: 'chat', depth: 0, agent: { id: 'opencode', name: 'OpenCode', harness: 'opencode' }, writeScope: null, routineId: null };

  it('is a run while helpers are on, below the depth limit, never Antigravity, a fix or a scoped run, and a routine only once let', () => {
    expect(canLead(run, DEFAULT_HELPERS_SETTINGS, null)).toBeNull();
    expect(canLead(run, { ...DEFAULT_HELPERS_SETTINGS, enabled: false }, null)).toMatchObject({ code: 'helpers_off' });
    expect(canLead({ ...run, depth: 1 }, DEFAULT_HELPERS_SETTINGS, null)).toEqual({
      code: 'depth',
      message: "This run is at the workspace's depth limit (1), so it can't start helpers.",
    });
    expect(canLead({ ...run, depth: 1 }, { ...DEFAULT_HELPERS_SETTINGS, maxDepth: 2 }, null)).toBeNull();
    expect(canLead({ ...run, kind: 'fix' }, DEFAULT_HELPERS_SETTINGS, null)).toMatchObject({ code: 'helpers_off' });
    expect(canLead({ ...run, routineId: 'r1' }, DEFAULT_HELPERS_SETTINGS, 0)).toMatchObject({ code: 'helpers_off' });
    expect(canLead({ ...run, routineId: 'r1' }, DEFAULT_HELPERS_SETTINGS, 2)).toBeNull();
    expect(typesOnly({ id: 'antigravity', harness: 'antigravity' })).toBe(true);
    expect(typesOnly({ id: 'claude-code', harness: 'claude-code' })).toBe(false);
  });
});
