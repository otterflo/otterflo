import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyChange, ChangeError, diffLines, layerName, limitProblem, occurrences, shownStatus, staleMessage } from '../instruction-rules.js';

describe('applying a change', () => {
  it('replaces the whole text, or each find that is there exactly once, in order', () => {
    expect(applyChange('Old text.', { content: 'New text.' }, 'x')).toBe('New text.');
    const text = 'Write in American English.\nKeep answers short.\n';
    expect(applyChange(text, { patch: [{ find: 'short', replace: 'brief' }, { find: 'brief.', replace: 'brief, with links.' }] }, 'x')).toBe(
      'Write in American English.\nKeep answers brief, with links.\n',
    );
    // A replacement's $ is text, not a pattern.
    expect(applyChange('cost: X', { patch: [{ find: 'X', replace: '$5 ($&)' }] }, 'x')).toBe('cost: $5 ($&)');
  });

  it("refuses a find that isn't there, or is there more than once, saying how often", () => {
    const name = layerName('workspace');
    expect(() => applyChange('a b a', { patch: [{ find: 'a', replace: 'c' }] }, name)).toThrow(new ChangeError(`"a" is in the workspace's instructions 2 times; a find must match exactly once. Read them with get_instructions, then send a find that does.`));
    expect(() => applyChange('a b', { patch: [{ find: 'z', replace: 'c' }] }, name)).toThrow(/is in the workspace's instructions nowhere/);
    expect(() => applyChange('a', { patch: [] }, name)).toThrow(ChangeError);
  });

  it('counts occurrences without overlapping them', () => {
    expect(occurrences('aaaa', 'aa')).toBe(2);
    expect(occurrences('abc', '')).toBe(0);
  });
});

describe('the layers', () => {
  it('names each layer and keeps it within its limit', () => {
    expect(layerName('team', 'Marketing')).toBe("the Marketing team's instructions");
    expect(layerName('personal')).toBe('your own instructions');
    expect(limitProblem('personal', 'x'.repeat(4_000), 'your own instructions')).toBeNull();
    expect(limitProblem('personal', 'x'.repeat(4_001), 'your own instructions')).toBe('Your own instructions can be at most 4,000 characters; this would make them 4,001.');
    expect(limitProblem('workspace', 'x'.repeat(8_001), "the workspace's instructions")).toMatch(/^The workspace's instructions can be at most 8,000/);
    expect(limitProblem('team', 'a\0b', 'x')).toMatch(/NUL/);
    expect(staleMessage("the workspace's instructions", 2, 3)).toBe(
      "The workspace's instructions changed since version 2: they are at version 3 now. Read them again with get_instructions, then change them.",
    );
  });
});

describe('the diff a request shows', () => {
  it('marks removed and added lines, with two kept lines around each change', () => {
    const before = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].join('\n');
    const after = ['one', 'two', 'three', 'four', 'FIVE', 'six', 'seven', 'eight', 'nine'].join('\n');
    expect(diffLines(before, after).split('\n')).toEqual(['…', '  three', '  four', '- five', '+ FIVE', '  six', '  seven', '  eight', '+ nine']);
    expect(diffLines('', 'New.')).toBe('+ New.');
    expect(diffLines('Old.\n', '')).toBe('- Old.');
  });
});

describe('a request’s status', () => {
  afterEach(() => vi.useRealTimers());
  it('is expired once a pending one is past its time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T00:00:00Z'));
    expect(shownStatus('pending', '2026-12-05T23:59:59Z')).toBe('expired');
    expect(shownStatus('deciding', '2026-12-06T00:00:01Z')).toBe('pending');
    expect(shownStatus('approved', '2026-12-01T00:00:00Z')).toBe('approved');
  });
});
