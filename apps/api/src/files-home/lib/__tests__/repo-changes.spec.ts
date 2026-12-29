import { describe, expect, it } from 'vitest';
import { chatBranch, taskBranch } from '../../../github/lib/branch-names.js';
import { branchOwner, type BranchOwner, changeTitle, readableBranch } from '../repo-changes.js';

const CHAT = '4f0e2a77-1111-4111-8111-111111111111';
const OWN: BranchOwner = { kind: 'own', chatTitle: 'why do we lose customers in March' };

/** The title of a change with these commits (newest first), for its reader. */
const titled = (owner: BranchOwner, subjects: string[], patch: Partial<Parameters<typeof changeTitle>[0]> = {}) =>
  changeTitle({ pullTitle: null, subjects, branch: chatBranch(CHAT, owner.kind === 'task' ? null : owner.chatTitle), repoName: 'api', owner, ...patch });

describe('branchOwner', () => {
  const chat = { title: 'why do we lose customers in March', createdBy: 'alex' };

  it("is the reader's own chat, or somebody else's, shared with them or not", () => {
    expect(branchOwner({ taskId: null, readable: true }, chat, 'alex')).toEqual(OWN);
    for (const readable of [true, false]) expect(branchOwner({ taskId: null, readable }, chat, 'sam')).toEqual({ kind: 'theirs', chatTitle: chat.title });
  });

  it("is a task's when the reader can open it", () => {
    expect(branchOwner({ taskId: 'DEV-12', readable: true }, undefined, 'sam')).toEqual({ kind: 'task' });
    expect(branchOwner({ taskId: 'DEV-12', readable: false }, undefined, 'sam')).toEqual({ kind: 'theirs', chatTitle: null });
  });
});

describe('readableBranch', () => {
  it("reads a branch's name as words", () => {
    expect(readableBranch(taskBranch('DEV-12', 'Fix the login page'))).toBe('DEV-12 Fix the login page');
    expect(readableBranch('otterflo/DEV-12')).toBe('DEV-12');
    expect(readableBranch(chatBranch(CHAT, 'Tidy the styles'))).toBe('Tidy the styles');
  });

  it('is null for a name with no words in it', () => {
    expect(readableBranch(chatBranch(CHAT, null))).toBeNull();
    expect(readableBranch('main')).toBeNull();
  });
});

describe('changeTitle', () => {
  it("takes the pull request's title first, for everyone", () => {
    for (const owner of [OWN, { kind: 'task' }, { kind: 'theirs', chatTitle: 'why do we lose customers in March' }] as BranchOwner[]) {
      expect(titled(owner, ['Answer Retry-After'], { pullTitle: ' Add Retry-After to 429 answers ' })).toBe('Add Retry-After to 429 answers');
      expect(titled(owner, ['Answer Retry-After'], { pullTitle: '  ' })).toBe('Answer Retry-After');
    }
  });

  it('then the newest commit that says something of the work', () => {
    const written = ["Undo: why do we lose customers in March", 'Undo "why do we lose customers in March"', "WIP: moved from Alex's Mac", "Merge branch 'main' into otterflo/chat-4f0e2a77-why-do-we-lose-customers-in-march", 'Otterflo chat 4f0e2a77', ' '];
    expect(titled(OWN, [...written, 'Answer Retry-After', 'Read the limits'])).toBe('Answer Retry-After');
    // Undo and merge as words of the work itself stay.
    expect(titled(OWN, ['Undo a payment twice'])).toBe('Undo a payment twice');
    expect(titled(OWN, ['Merge two duplicate customers'])).toBe('Merge two duplicate customers');
  });

  it("then the chat's title, for its own person only", () => {
    expect(titled(OWN, [])).toBe('why do we lose customers in March');
    expect(titled({ kind: 'theirs', chatTitle: 'why do we lose customers in March' }, [])).toBe('Changes in api');
  });

  it("then the branch's name as words: a task's, or the reader's own chat with no title now", () => {
    expect(titled({ kind: 'task' }, [], { branch: taskBranch('DEV-12', 'Fix the login page') })).toBe('DEV-12 Fix the login page');
    expect(titled({ kind: 'own', chatTitle: null }, [], { branch: chatBranch(CHAT, 'Tidy the styles') })).toBe('Tidy the styles');
    expect(titled({ kind: 'own', chatTitle: null }, [])).toBe('Changes in api');
  });

  describe("of someone else's chat", () => {
    const theirs = (chatTitle: string | null): BranchOwner => ({ kind: 'theirs', chatTitle });

    it('shows a commit that says nothing of the chat', () => {
      expect(titled(theirs('why do we lose customers in March'), ['Answer Retry-After'])).toBe('Answer Retry-After');
    });

    it("never shows the commit of leftover work, which goes by the chat's title", () => {
      const title = 'why do we lose customers in March';
      expect(titled(theirs(title), [title, 'Answer Retry-After'])).toBe('Answer Retry-After');
      expect(titled(theirs(title), [`${title} (2)`])).toBe('Changes in api');
      expect(titled(theirs(title), ['chore: Why do we lose customers in March?'])).toBe('Changes in api');
    });

    it('knows the title in any spelling, cut where a branch name ends', () => {
      const long = 'Sam wants the Acmé team’s renewal at half the price before the quarter ends';
      expect(chatBranch(CHAT, long)).toBe('otterflo/chat-4f0e2a77-sam-wants-the-acme-team-s-renewal-at');
      for (const subject of [long, long.toUpperCase(), 'sam wants the acme team s renewal at', 'Sam wants the Acmé team’s renewal at half']) {
        expect(titled(theirs(long), [subject])).toBe('Changes in api');
      }
    });

    it("shows no commit once the chat goes by another title: one from before could hold the old one", () => {
      const branch = chatBranch(CHAT, 'why do we lose customers in March');
      expect(titled(theirs('Churn'), ['why do we lose customers in March'], { branch })).toBe('Changes in api');
      expect(titled(theirs('Churn'), ['Answer Retry-After'], { branch })).toBe('Changes in api');
      expect(titled(theirs(null), ['Answer Retry-After'], { branch })).toBe('Changes in api');
    });

    it("shows none where the branch's name can't spell the title", () => {
      expect(titled(theirs('顧客が三月に離れる理由'), ['顧客が三月に離れる理由'])).toBe('Changes in api');
      expect(titled(theirs(null), ['Answer Retry-After'])).toBe('Changes in api');
      expect(titled(theirs('Q1 顧客が離れる理由'), ['Q1 顧客が離れる理由'])).toBe('Changes in api');
    });

    it("never spells out the branch's name", () => {
      expect(titled(theirs('why do we lose customers in March'), [])).not.toContain('customers');
    });
  });
});
