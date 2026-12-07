import { describe, expect, it } from 'vitest';
import { mergeBlock } from '../merge-cards.js';

const head = '9f2c1ab0000000000000000000000000000000aa';
const open = { state: 'open' as const, merged: false, draft: false, headSha: head, mergeableState: 'clean', baseRef: 'main' };

describe('a merge card\'s Merge (contracts/agent-swarms.md, "Asking the person": ask_to_merge)', () => {
  it('goes ahead while the head is the one asked about and GitHub can merge it', () => {
    expect(mergeBlock(open, head, [])).toBeNull();
    // A check that isn't required failing leaves it mergeable (unstable); GitHub still working it out leaves it to the merge.
    expect(mergeBlock({ ...open, mergeableState: 'unstable' }, head, [{ name: 'lint', status: 'completed', conclusion: 'failure' }])).toBeNull();
    expect(mergeBlock({ ...open, mergeableState: 'unknown' }, head.toUpperCase(), [])).toBeNull();
  });

  it('says why not: a moved head, a draft, conflicts, a required check, merged or closed', () => {
    expect(mergeBlock({ ...open, headSha: 'b'.repeat(40) }, head, [])).toBe('The head moved past 9f2c1ab.');
    expect(mergeBlock({ ...open, draft: true }, head, [])).toBe('It is a draft.');
    expect(mergeBlock({ ...open, mergeableState: 'dirty' }, head, [])).toBe('It has conflicts with main.');
    expect(mergeBlock({ ...open, mergeableState: 'behind' }, head, [])).toBe('It is behind main: update its branch first.');
    expect(mergeBlock({ ...open, mergeableState: 'blocked' }, head, [{ name: 'test (web)', status: 'completed', conclusion: 'failure' }])).toBe('A required check failed: test (web).');
    expect(mergeBlock({ ...open, mergeableState: 'blocked' }, head, [{ name: 'test (web)', status: 'in_progress', conclusion: null }])).toBe('Its required checks are still running.');
    expect(mergeBlock({ ...open, mergeableState: 'blocked' }, head, [])).toBe('GitHub blocks it: a required review or check is missing.');
    expect(mergeBlock({ ...open, merged: true, state: 'closed' }, head, [])).toBe('It was merged.');
    expect(mergeBlock({ ...open, state: 'closed' }, head, [])).toBe('It was closed.');
  });

  it('holds a card to the base it was asked with, and never merges a fork', () => {
    const pinned = { ...open, headRepo: 'acme/web', baseRepo: 'acme/web' };
    expect(mergeBlock(pinned, head, [], { base: 'main' })).toBeNull();
    expect(mergeBlock({ ...pinned, baseRef: 'release' }, head, [], { base: 'main' })).toBe('Its base changed from main to release since it was asked: ask again.');
    expect(mergeBlock({ ...pinned, baseRef: 'Main' }, head, [], { base: 'main' })).toBe('Its base changed from main to Main since it was asked: ask again.');
    expect(mergeBlock({ ...pinned, headRepo: 'outsider/web' }, head, [], { base: 'main' })).toBe('It comes from a fork, so Otterflo does not merge it.');
    // A fork deleted since: its head repo is gone, so it counts as a fork.
    expect(mergeBlock({ ...pinned, headRepo: null }, head, [], { base: 'main' })).toBe('It comes from a fork, so Otterflo does not merge it.');
  });
});
