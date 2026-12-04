import { describe, expect, it } from 'vitest';
import { branchSlug, chatBranch, chatPrefixFromBranch, conversationBranchPrefix, isConversationBranch, taskBranch, taskIdFromBranch } from '../branch-names.js';

describe("a task's branch", () => {
  it('is otterflo/<TASK-ID>-<slug>, the slug at most 40 characters, cut at a word', () => {
    expect(taskBranch('dev-12', 'Fix the login page')).toBe('otterflo/DEV-12-fix-the-login-page');
    expect(taskBranch('DEV-3', 'Café: déjà vu!! (again)')).toBe('otterflo/DEV-3-cafe-deja-vu-again');
    expect(taskBranch('DEV-4', '!!!')).toBe('otterflo/DEV-4');
    const long = branchSlug('Make the onboarding checklist remember which steps people skipped');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe('make-the-onboarding-checklist-remember');
    expect(branchSlug('x'.repeat(60))).toBe('x'.repeat(40));
  });

  it("reads the task back from a branch Otterflo named, and nothing from others", () => {
    expect(taskIdFromBranch('otterflo/DEV-12-fix-the-login-page')).toBe('DEV-12');
    expect(taskIdFromBranch('otterflo/dev-12')).toBe('DEV-12');
    expect(taskIdFromBranch('feature/DEV-12-fix')).toBeNull();
    expect(taskIdFromBranch('otterflo/DEV-12x')).toBeNull();
    expect(taskIdFromBranch('otterflo/DEV-12-Fix')).toBeNull();
  });
});

describe("a chat's branch", () => {
  it('is otterflo/chat-<8 characters of the chat id>-<slug of its title>', () => {
    expect(chatBranch('4F0E2A77-1111-4000-8000-000000000001', 'Tidy the styles!')).toBe('otterflo/chat-4f0e2a77-tidy-the-styles');
    expect(chatBranch('4f0e2a77-1111-4000-8000-000000000001', null)).toBe('otterflo/chat-4f0e2a77');
    expect(chatBranch('4f0e2a77-1111-4000-8000-000000000001', '¿?')).toBe('otterflo/chat-4f0e2a77');
  });

  it("is never read as a task's, even when the chat id starts with digits", () => {
    expect(chatPrefixFromBranch('otterflo/chat-12345678-fix-it')).toBe('12345678');
    expect(chatPrefixFromBranch('otterflo/chat-4f0e2a77')).toBe('4f0e2a77');
    expect(taskIdFromBranch('otterflo/chat-12345678-fix-it')).toBeNull();
    expect(chatPrefixFromBranch('otterflo/DEV-12-fix')).toBeNull();
    expect(chatPrefixFromBranch('otterflo/chat-4f0e2a7')).toBeNull();
  });
});

describe("a conversation's branches", () => {
  const chatId = '4F0E2A77-1111-4000-8000-000000000001';

  it('start with otterflo/<TASK-ID> or otterflo/chat-<8 characters of the chat id>', () => {
    expect(conversationBranchPrefix({ taskId: 'dev-12' })).toBe('otterflo/DEV-12');
    expect(conversationBranchPrefix({ chatId })).toBe('otterflo/chat-4f0e2a77');
    expect(taskBranch('DEV-12', 'Fix the login page').startsWith(conversationBranchPrefix({ taskId: 'DEV-12' }))).toBe(true);
    expect(chatBranch(chatId, 'Tidy the styles').startsWith(conversationBranchPrefix({ chatId }))).toBe(true);
  });

  it('take the name it would get, or the prefix with any slug, the title having changed since', () => {
    expect(isConversationBranch(taskBranch('DEV-12', 'Fix the login page'), { taskId: 'DEV-12' })).toBe(true);
    expect(isConversationBranch('otterflo/DEV-12', { taskId: 'dev-12' })).toBe(true);
    expect(isConversationBranch('otterflo/DEV-12-an-older-title', { taskId: 'DEV-12' })).toBe(true);
    expect(isConversationBranch(chatBranch(chatId, null), { chatId })).toBe(true);
    expect(isConversationBranch('otterflo/chat-4f0e2a77-tidy-the-styles', { chatId })).toBe(true);
  });

  it("refuse another conversation's branch, even one whose name starts the same", () => {
    expect(isConversationBranch('otterflo/DEV-123-fix', { taskId: 'DEV-12' })).toBe(false);
    expect(isConversationBranch('otterflo/DEV-1', { taskId: 'DEV-12' })).toBe(false);
    expect(isConversationBranch('otterflo/chat-4f0e2a78-tidy', { chatId })).toBe(false);
    expect(isConversationBranch('otterflo/chat-4f0e2a77x', { chatId })).toBe(false);
    expect(isConversationBranch('otterflo/DEV-12-fix', { chatId })).toBe(false);
    expect(isConversationBranch('feature/DEV-12-fix', { taskId: 'DEV-12' })).toBe(false);
  });

  it('refuse slugs Otterflo never makes', () => {
    for (const slug of ['', 'Fix', 'fix--it', 'fix-', '-fix', 'fix/it', 'fix it', 'fix..it', 'fix.lock']) {
      expect(isConversationBranch(`otterflo/DEV-12-${slug}`, { taskId: 'DEV-12' })).toBe(false);
    }
    expect(isConversationBranch('otterflo/dev-12-fix', { taskId: 'DEV-12' })).toBe(false);
  });
});
