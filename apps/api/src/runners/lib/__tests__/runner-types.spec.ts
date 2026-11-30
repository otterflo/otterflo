import { describe, expect, it } from 'vitest';
import { cleanList, isOnline, offlineMessage, ONLINE_SECONDS, servesOf } from '../runner-types.js';

describe('runner heartbeats', () => {
  it('keeps short, well-formed, distinct items only', () => {
    expect(cleanList(['opencode', 'opencode', 'otterflo', 7, 'bad id!', 'x'.repeat(100)], 10, /^[a-z0-9][a-z0-9_.:-]{0,63}$/i)).toEqual(['opencode', 'otterflo']);
    expect(cleanList('opencode', 10, /./)).toEqual([]);
    expect(cleanList(['a', 'b', 'c'], 2, /./)).toEqual(['a', 'b']);
  });

  it('reads a stored serves defensively', () => {
    expect(servesOf({})).toEqual({ agents: [], models: [], sandbox: false, sources: [] });
    expect(servesOf({ agents: ['opencode'], sandbox: 'yes' })).toEqual({ agents: ['opencode'], models: [], sandbox: false, sources: [] });
  });

  it('is online for 60 seconds after it was last seen', () => {
    const now = Date.parse('2026-11-24T10:00:00Z');
    expect(isOnline(null, now)).toBe(false);
    expect(isOnline(new Date(now - ONLINE_SECONDS * 1000), now)).toBe(true);
    expect(isOnline(new Date(now - ONLINE_SECONDS * 1000 - 1), now)).toBe(false);
    expect(offlineMessage('Build box')).toBe('The runner Build box is offline.');
  });
});
