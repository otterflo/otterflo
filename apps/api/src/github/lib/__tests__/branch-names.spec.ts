import { describe, expect, it } from 'vitest';
import { branchSlug, chatBranch, chatPrefixFromBranch, taskBranch, taskIdFromBranch } from '../branch-names.js';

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
