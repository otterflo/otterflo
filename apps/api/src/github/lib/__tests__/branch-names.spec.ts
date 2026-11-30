import { describe, expect, it } from 'vitest';
import { branchSlug, taskBranch, taskIdFromBranch } from '../branch-names.js';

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
