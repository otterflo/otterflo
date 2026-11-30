import { describe, expect, it } from 'vitest';
import { limitWrites } from '../storage-access.service.js';

describe('limitWrites', () => {
  it('keeps write on the given roots only, and reading everywhere', () => {
    expect(limitWrites({ '*': ['list', 'read', 'write'] }, ['general'])).toEqual({ '*': ['list', 'read'], general: ['list', 'read', 'write'] });
    expect(limitWrites({ general: ['list', 'read', 'write'], sales: ['list', 'read', 'write'] }, ['general'])).toEqual({
      general: ['list', 'read', 'write'],
      sales: ['list', 'read'],
    });
  });

  it('never adds write where there was none', () => {
    expect(limitWrites({ sales: ['list', 'read', 'write'] }, ['general'])).toEqual({ sales: ['list', 'read'] });
    expect(limitWrites({ '*': ['list', 'read'] }, ['general'])).toEqual({ '*': ['list', 'read'] });
  });
});
