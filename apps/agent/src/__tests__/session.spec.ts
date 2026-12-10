import { describe, expect, it } from 'vitest';
import { checklistEntries, permissionOf } from '../session.js';

describe('the session', () => {
  it("reads the runner's answer to a permission request", () => {
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'allow_once' } })).toBe('allowed');
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'allow_always' } })).toBe('allowed');
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'reject_once' } })).toBe('denied');
    expect(permissionOf({ outcome: { outcome: 'cancelled' } })).toBe('cancelled');
    expect(permissionOf(null)).toBe('cancelled');
  });

  it('turns a checklist into ACP plan entries, and says plainly what is wrong with one', () => {
    expect(checklistEntries({ items: [{ text: ' Read ', status: 'done' }, { text: 'Write', status: 'in_progress' }, { text: 'Send', status: 'pending' }] })).toEqual([
      { content: 'Read', priority: 'medium', status: 'completed' },
      { content: 'Write', priority: 'medium', status: 'in_progress' },
      { content: 'Send', priority: 'medium', status: 'pending' },
    ]);
    expect(() => checklistEntries({})).toThrow('update_checklist needs items');
    expect(() => checklistEntries({ items: [{ text: 'Read', status: 'started' }] })).toThrow('Item 1 needs text and a status: pending, in_progress or done.');
  });
});
