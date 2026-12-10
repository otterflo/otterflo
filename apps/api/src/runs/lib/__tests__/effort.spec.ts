import { describe, expect, it } from 'vitest';
import { DEFAULT_EFFORT, EFFORT_NAMES, EFFORTS, effortCheck, isEffort, resolveEffort } from '../effort.js';

describe('effort', () => {
  it('has six levels, medium by default, each with its name', () => {
    expect(EFFORTS).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(DEFAULT_EFFORT).toBe('medium');
    expect(EFFORT_NAMES.xhigh).toBe('Extra high');
    expect(isEffort('ultra')).toBe(true);
    expect(isEffort('extreme')).toBe(false);
  });

  it('takes the first level named: the start’s, the chat’s, the person’s, the workspace’s', () => {
    expect(resolveEffort('high', 'low', 'max', 'ultra')).toBe('high');
    expect(resolveEffort(null, 'low', 'max')).toBe('low');
    expect(resolveEffort(undefined, null, 'max')).toBe('max');
    expect(resolveEffort(null, null, null)).toBe('medium');
    expect(resolveEffort('nonsense', 'xhigh')).toBe('xhigh');
  });

  it('writes the column checks', () => {
    expect(effortCheck('effort', false)).toBe(`"effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra')`);
    expect(effortCheck('default_effort', true)).toBe(`"default_effort" IS NULL OR "default_effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra')`);
  });
});
