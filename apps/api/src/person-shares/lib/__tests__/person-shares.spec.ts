import { describe, expect, it } from 'vitest';
import { actionsFor, higherLevel, itemGrants, sharedPath, sharedWithText, shareNames } from '../person-shares.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 8, 10, minutes));
const share = (id: string, name: string, sharerName: string, minutes: number, kind: 'file' | 'folder' = 'file') => ({ id, name, kind, sharerName, createdAt: at(minutes) });

describe('names in Shared with you (contracts/person-shares.md, "SharedWithMe")', () => {
  it('keeps the oldest its name, and gives a later one its sharer\'s name before the extension', () => {
    const names = shareNames([
      share('b', 'Offsite plan.md', 'Sam Taylor', 5),
      share('a', 'Offsite plan.md', 'Dana Brooks', 1),
      share('c', 'offsite PLAN.md', 'Sam Taylor', 9),
      share('d', 'Offsite plan', 'Jordan Carter', 2, 'folder'),
      share('e', 'Offsite plan', 'Casey Foster', 3, 'folder'),
    ]);
    expect(names.get('a')).toBe('Offsite plan.md');
    expect(names.get('b')).toBe('Offsite plan (Sam Taylor).md');
    // Same sharer again: a number.
    expect(names.get('c')).toBe('offsite PLAN (Sam Taylor 2).md');
    // A folder has no extension; "Offsite plan" and "Offsite plan.md" don't clash.
    expect(names.get('d')).toBe('Offsite plan');
    expect(names.get('e')).toBe('Offsite plan (Casey Foster)');
  });

  it('makes every name one safe path segment', () => {
    const names = shareNames([share('a', 'a/b\u0000c.md', 'Sam Taylor', 1), share('b', '..', 'Sam Taylor', 2), share('c', 'x'.repeat(300), 'Sam Taylor', 3)]);
    expect(names.get('a')).toBe('a b c.md');
    expect(names.get('b')).toBe('Shared item');
    expect(Buffer.byteLength(names.get('c')!)).toBeLessThanOrEqual(255);
  });
});

describe('the items claim', () => {
  const grantable = (id: string, minutes: number, level: 'view' | 'edit', name = `${id}.md`) => ({
    ...share(id, name, 'Sam Taylor', minutes),
    nodeId: `node-${id}`,
    rootId: 'root',
    level,
  });

  it('names the newest shares, each at its level, named among all of them', () => {
    const grants = itemGrants([grantable('a', 1, 'view', 'Plan.md'), grantable('b', 2, 'edit', 'Plan.md'), grantable('c', 3, 'edit')], { limit: 2 });
    expect(grants).toEqual([
      { node: 'node-c', root: 'root', actions: ['list', 'read', 'write'], as: 'c.md' },
      { node: 'node-b', root: 'root', actions: ['list', 'read', 'write'], as: 'Plan (Sam Taylor).md' },
    ]);
  });

  it('keeps a run to reading', () => {
    expect(itemGrants([grantable('a', 1, 'edit')], { limit: 100, readOnly: true })[0]!.actions).toEqual(['list', 'read']);
  });
});

describe('levels and words', () => {
  it('maps levels to actions', () => {
    expect(actionsFor('view')).toEqual(['list', 'read']);
    expect(actionsFor('edit')).toEqual(['list', 'read', 'write']);
    expect(higherLevel('view', 'edit')).toBe('edit');
    expect(higherLevel('view', 'view')).toBe('view');
  });

  it('says who it is shared with', () => {
    expect(sharedWithText(['Sam Taylor'])).toBe('Shared with Sam Taylor');
    expect(sharedWithText(['Sam Taylor', 'Dana Brooks'])).toBe('Shared with Sam Taylor and Dana Brooks');
    expect(sharedWithText(['Sam Taylor', 'Dana Brooks', 'Jordan Carter'])).toBe('Shared with Sam Taylor and 2 others');
    expect(sharedPath('Plan.md')).toBe('/Shared with you/Plan.md');
  });
});
