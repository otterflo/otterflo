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

  // Security review 2026-12-08: names a member picks must never hang the API or break a token.
  it('ends with a free name even when the item names already take all 255 bytes', () => {
    const long = 'x'.repeat(255);
    const names = shareNames([share('a', long, 'Sam Taylor', 1, 'folder'), share('b', long, 'Sam Taylor', 2, 'folder'), share('c', long, 'Sam Taylor', 3, 'folder')]);
    const all = [...names.values()];
    expect(new Set(all.map((name) => name.toLowerCase())).size).toBe(3);
    for (const name of all) expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
    expect(names.get('b')!.endsWith(' (Sam Taylor)')).toBe(true);
    expect(names.get('c')!.endsWith(' (Sam Taylor 2)')).toBe(true);
  });

  it('never cuts an emoji in half, so the token stays valid JSON for the storage service', () => {
    // 239 bytes of base, so the sharer's emoji would straddle byte 255 when cut from the end.
    const base = 'a'.repeat(239);
    const names = shareNames([share('a', `${base}.md`, 'Sam Taylor 🦦', 1), share('b', `${base}.md`, 'Sam Taylor 🦦', 2), share('c', 'x'.repeat(250) + '🦦🦦', 'Sam Taylor', 3)]);
    for (const name of names.values()) {
      expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
      expect(JSON.stringify(name)).not.toMatch(/\\ud[89ab]/i);
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
    }
    expect(names.get('b')!.endsWith(' (Sam Taylor 🦦).md')).toBe(true);
  });

  it('keeps a long extension-like tail and a long sharer name from crowding out the clash number', () => {
    const name = `plan.${'y'.repeat(240)}`;
    const sharer = 'S'.repeat(500);
    const names = shareNames([share('a', name, sharer, 1), share('b', name, sharer, 2), share('c', name, sharer, 3)]);
    expect(new Set([...names.values()].map((each) => each.toLowerCase())).size).toBe(3);
  });

  it('compares names as the storage service does, so neither share is dropped from the token', () => {
    const names = shareNames([share('a', 'Straße.md', 'Sam Taylor', 1), share('b', 'STRASSE.md', 'Dana Brooks', 2)]);
    expect(names.get('a')).toBe('Straße.md');
    expect(names.get('b')).toBe('STRASSE (Dana Brooks).md');
  });

  it('turns C1 control characters into spaces, as the storage service refuses them', () => {
    expect(shareNames([share('a', 'Plan\u0085notes.md', 'Sam Taylor', 1)]).get('a')).toBe('Plan notes.md');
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
