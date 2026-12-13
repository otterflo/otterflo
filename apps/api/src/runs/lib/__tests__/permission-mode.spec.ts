import { describe, expect, it } from 'vitest';
import { permissionModeFor } from '../permission-mode.js';

describe('a start\'s permission mode (contracts/agent-runs.md, "Ask")', () => {
  it('keeps Ask for chats and tasks, and none for a fix run, whose one save is its person\'s own ask', () => {
    expect(permissionModeFor('chat', 'ask')).toBe('ask');
    expect(permissionModeFor('task', 'ask')).toBe('ask');
    expect(permissionModeFor('fix', 'ask')).toBeNull();
    expect(permissionModeFor('chat', null)).toBeNull();
    expect(permissionModeFor('chat', undefined)).toBeNull();
  });
});
