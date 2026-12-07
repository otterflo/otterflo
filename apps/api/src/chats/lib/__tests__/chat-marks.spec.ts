import { describe, expect, it } from 'vitest';
import { canDeleteChat, markChanges, PIN_LIMIT, PIN_LIMIT_MESSAGE } from '../chat-marks.js';

// contracts/product-api.md, "Pin, archive and delete".
describe('who may delete a chat', () => {
  it('lets its creator, owners and admins delete it, and no one else', () => {
    expect(canDeleteChat('owner', 'member')).toBe(true);
    // Owners and admins, whether or not it is shared with them.
    expect(canDeleteChat(null, 'owner')).toBe(true);
    expect(canDeleteChat('view', 'admin')).toBe(true);
    expect(canDeleteChat('reply', 'member')).toBe(false);
    expect(canDeleteChat('view', 'member')).toBe(false);
    expect(canDeleteChat(null, 'member')).toBe(false);
  });
});

describe('the pin limit', () => {
  it('is 20, and says how to make room', () => {
    expect(PIN_LIMIT).toBe(20);
    expect(PIN_LIMIT_MESSAGE).toBe('You can pin up to 20 chats. Unpin one to pin this one.');
  });
});

describe("update_chat's changes", () => {
  it('clears marks before it sets them, so the last word wins', () => {
    expect(markChanges({ pinned: true })).toEqual(['pin']);
    expect(markChanges({ archived: true })).toEqual(['archive']);
    expect(markChanges({ pinned: false, archived: true })).toEqual(['unpin', 'archive']);
    expect(markChanges({ pinned: true, archived: false })).toEqual(['unarchive', 'pin']);
    expect(markChanges({ pinned: false, archived: false })).toEqual(['unpin', 'unarchive']);
    expect(markChanges({})).toEqual([]);
  });
});
