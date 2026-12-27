import { describe, expect, it } from 'vitest';
import { PLUGIN_RULES } from '../../../plugins/lib/abilities.js';
import { RUN_MODES } from '../../../runs/lib/run-types.js';
import { LEVELS } from '../../../sources/lib/source-types.js';
import type { Actor } from '../actor.js';
import { higher, isSignedIn, looserLevel, looserMode, looserRule, requireSignedIn, switchedOn, wider } from '../looser.js';

/** Every pair of `values` for which `looser` says yes, as "before > after". */
const pairs = <T extends string>(values: readonly T[], looser: (before: T, after: T) => boolean) =>
  values.flatMap((before) => values.filter((after) => looser(before, after)).map((after) => `${before} > ${after}`)).sort();

describe('what gives agents more', () => {
  it('orders rules: Off, Ask, Needs approval, Allowed', () => {
    expect(pairs(PLUGIN_RULES, looserRule)).toEqual(
      ['off > ask', 'off > needs_approval', 'off > allowed', 'ask > needs_approval', 'ask > allowed', 'needs_approval > allowed'].sort(),
    );
  });

  it('orders run modes: Ask before changes, Accept edits, Auto, Full access', () => {
    expect(pairs(RUN_MODES, looserMode)).toEqual(
      [
        'ask_before_changes > accept_edits',
        'ask_before_changes > auto',
        'ask_before_changes > full_access',
        'accept_edits > auto',
        'accept_edits > full_access',
        'auto > full_access',
      ].sort(),
    );
  });

  it('orders the levels of a column: Hidden, Masked, Visible', () => {
    expect(pairs(LEVELS, looserLevel)).toEqual(['hidden > masked', 'hidden > visible', 'masked > visible'].sort());
  });

  it('counts a switch turned on and a higher limit', () => {
    expect([switchedOn(false, true), switchedOn(true, true), switchedOn(false, false), switchedOn(true, false)]).toEqual([true, false, false, false]);
    expect([higher(2, 3), higher(3, 3), higher(3, 2), higher(0, 1)]).toEqual([true, false, false, true]);
  });

  it('counts anything new in a set, unless something in it covered it', () => {
    expect(wider(['a'], ['a', 'b'])).toBe(true);
    expect(wider(['a'], ['b'])).toBe(true);
    expect(wider([], ['a'])).toBe(true);
    expect(wider(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(wider(['a', 'b'], ['b'])).toBe(false);
    expect(wider(['a'], [])).toBe(false);
    // /Sales covers /Sales/Leads, not the other way around.
    const inside = (had: string, now: string) => now === had || now.startsWith(`${had}/`);
    expect(wider(['/Sales'], ['/Sales/Leads'], inside)).toBe(false);
    expect(wider(['/Sales/Leads'], ['/Sales'], inside)).toBe(true);
    expect(wider(['/Sales'], ['/Sales/Leads', '/Marketing'], inside)).toBe(true);
  });
});

describe('who may give agents more', () => {
  const key = { id: 'k', name: 'Scripts', workspaceId: 'w' };
  const callers: Array<[string, Pick<Actor, 'apiKey' | 'run' | 'connection'>, boolean]> = [
    ['a person, signed in', { apiKey: null }, true],
    ['their API key', { apiKey: key }, false],
    ['a run', { apiKey: null, run: { id: 'r', agent: { id: 'otterflo', name: 'Otterflo' }, expiresAt: new Date(0) } }, false],
    ['a connected agent', { apiKey: null, connection: { id: 'c', agent: { id: 'claude-code', name: 'Claude Code' }, device: null, mode: 'auto' } }, false],
  ];

  it.each(callers)('%s', (_who, caller, may) => {
    expect(isSignedIn(caller)).toBe(may);
    if (may) expect(() => requireSignedIn(caller)).not.toThrow();
    else expect(() => requireSignedIn(caller)).toThrow("An API key can't give agents more. Sign in and change it in Otterflo.");
  });
});
