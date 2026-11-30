import { describe, expect, it } from 'vitest';
import { DEFAULT_KEEP_AWAKE, keepAwakeOf, RUNNER_KEEP_AWAKE } from '../runner-types.js';

describe("a Mac's keep awake", () => {
  it('takes the four values the desktop sends, running_on_power by default', () => {
    expect(RUNNER_KEEP_AWAKE).toEqual(['running_on_power', 'running', 'on_power', 'never']);
    expect(DEFAULT_KEEP_AWAKE).toBe('running_on_power');
  });

  it("is a Mac's alone, and a Mac from before it reads as the default", () => {
    expect(keepAwakeOf('mac', 'on_power')).toBe('on_power');
    expect(keepAwakeOf('mac', null)).toBe('running_on_power');
    expect(keepAwakeOf('mac', 'sometimes')).toBe('running_on_power');
    expect(keepAwakeOf('server', 'never')).toBeNull();
    expect(keepAwakeOf('workspace', null)).toBeNull();
  });
});
