import { describe, expect, it } from 'vitest';
import { pickedMounts } from '../repo-picks.js';

const mounts = [
  { id: 'm-api', nodeId: 'n-api' },
  { id: 'm-web', nodeId: 'n-web' },
  { id: 'm-old', nodeId: null },
];

describe('pickedMounts', () => {
  it('takes a repo whose folder is attached to a message, or that a message is about', () => {
    expect([...pickedMounts(mounts, [{ nodeIds: ['n-web', 'n-notes'], mountId: null }])]).toEqual(['m-web']);
    expect([...pickedMounts(mounts, [{ nodeIds: [], mountId: 'm-old' }])]).toEqual(['m-old']);
    // Several messages started one run: all they point at counts.
    expect([...pickedMounts(mounts, [{ nodeIds: ['n-api'], mountId: null }, { nodeIds: [], mountId: 'm-web' }])]).toEqual(['m-api', 'm-web']);
  });

  it('takes none for a message that points at none, and none the person has no mount for', () => {
    expect(pickedMounts(mounts, [])).toEqual(new Set());
    expect(pickedMounts(mounts, [{ nodeIds: ['n-notes'], mountId: 'm-gone' }])).toEqual(new Set());
  });
});
