import { describe, expect, it } from 'vitest';
import { allowedMethods, type MergeInput, mergeBox } from '../merge-box.js';
import type { PullCheck, PullPerson } from '../pull-types.js';

const person = (name: string): PullPerson => ({ login: name.toLowerCase().replace(' ', '-'), name, avatarUrl: null, kind: 'person', otterflo: null, agent: null });
const check = (name: string, status: PullCheck['status'], conclusion: string | null, required: boolean | null = true): PullCheck => ({
  id: `run-${name}`,
  kind: 'check_run',
  name,
  status,
  conclusion,
  required,
  url: null,
  startedAt: null,
  completedAt: null,
  durationSeconds: null,
  summary: null,
  annotations: null,
  logAvailable: false,
});
const base: MergeInput = {
  repo: 'acme/api',
  state: 'open',
  draft: false,
  mergeStateStatus: 'CLEAN',
  reviewDecision: null,
  baseBranch: 'main',
  checks: [check('build', 'completed', 'success'), check('test', 'completed', 'success')],
  reviews: [],
  methods: ['squash', 'merge', 'rebase'],
  autoMergeAllowed: true,
  autoMerge: null,
  behindBy: null,
  baseCommits: [],
  conflicts: null,
  viewerCanMerge: true,
  mergedBy: null,
  mergedWith: null,
};
const box = (input: Partial<MergeInput>) => mergeBox({ ...base, ...input });

describe('the merge box (contracts/pull-request-review.md, "MergeBox")', () => {
  it('is ready for CLEAN, HAS_HOOKS and UNSTABLE, saying when a check that isn’t required failed', () => {
    expect(box({})).toMatchObject({ state: 'ready', title: 'Ready to merge', message: null });
    expect(box({ mergeStateStatus: 'HAS_HOOKS' }).state).toBe('ready');
    const unstable = box({ mergeStateStatus: 'UNSTABLE', checks: [check('build', 'completed', 'success'), check('lint', 'completed', 'failure', false)] });
    expect(unstable).toMatchObject({ state: 'ready', message: "1 check failed that isn't required" });
    expect(box({}).lines).toEqual([
      { kind: 'checks', ok: true, text: 'All checks passed', detail: 'build, test' },
      { kind: 'reviews', ok: true, text: 'No review required', detail: null },
      { kind: 'base', ok: true, text: 'No conflicts with main', detail: 'Up to date' },
    ]);
  });

  it('reads BLOCKED by the checks and the reviews', () => {
    expect(box({ mergeStateStatus: 'BLOCKED', checks: [check('build', 'in_progress', null)] })).toMatchObject({ state: 'checks_pending', title: 'Checks running' });
    expect(box({ mergeStateStatus: 'BLOCKED', checks: [check('build', 'in_progress', null), check('lint', 'completed', 'failure')] })).toMatchObject({
      state: 'checks_failed',
      title: 'A required check failed: lint',
      failedCheck: 'lint',
    });
    expect(box({ mergeStateStatus: 'BLOCKED', reviewDecision: 'review_required' })).toMatchObject({ state: 'review_required', title: 'Waiting for an approval' });
    expect(box({ mergeStateStatus: 'BLOCKED', reviewDecision: 'changes_requested', reviews: [{ state: 'changes_requested', person: person('Dana Brooks') }] })).toMatchObject({
      state: 'review_required',
      title: 'Changes requested by Dana Brooks',
    });
    expect(box({ mergeStateStatus: 'BLOCKED' })).toMatchObject({ state: 'blocked', message: "GitHub blocks merging: one of acme/api's rules isn't met yet." });
  });

  it('says behind, conflicts, draft, unknown, merged and closed in their words', () => {
    expect(box({ mergeStateStatus: 'BEHIND', behindBy: 4 })).toMatchObject({ state: 'behind', title: 'This branch is 4 commits behind main', message: 'Checks run again after the update', behindBy: 4 });
    expect(box({ mergeStateStatus: 'BEHIND', behindBy: 1 }).title).toBe('This branch is 1 commit behind main');
    expect(box({ mergeStateStatus: 'DIRTY', conflicts: { files: ['src/middleware/rate-limit.ts'], more: 0 } })).toMatchObject({
      state: 'conflicts',
      title: 'Conflicts with main',
      message: 'in src/middleware/rate-limit.ts',
      conflicts: { files: ['src/middleware/rate-limit.ts'], more: 0 },
    });
    expect(box({ mergeStateStatus: 'DIRTY', conflicts: { files: ['a.ts', 'b.ts', 'c.ts'], more: 2 } }).message).toBe('in a.ts, b.ts, c.ts and 2 more');
    expect(box({ mergeStateStatus: 'DRAFT' })).toMatchObject({ state: 'draft', title: 'This pull request is a draft.' });
    expect(box({ draft: true }).state).toBe('draft');
    expect(box({ mergeStateStatus: 'UNKNOWN' })).toMatchObject({ state: 'unknown', title: 'Checking whether it can merge…' });
    expect(box({ mergeStateStatus: null }).state).toBe('unknown');
    expect(box({ state: 'merged', mergedBy: person('Dana Brooks'), mergedWith: 'squash' })).toMatchObject({ state: 'merged', title: 'Merged by Dana Brooks', message: 'Squash and merge', lines: [] });
    expect(box({ state: 'closed' })).toMatchObject({ state: 'closed', title: 'Closed', lines: [] });
  });

  it('shows Merge when checks pass only while checks are pending, the repo allows it, it isn’t on and the viewer can merge', () => {
    const pending = { mergeStateStatus: 'BLOCKED', checks: [check('build', 'in_progress', null)] };
    expect(box(pending).autoMerge).toEqual({ allowed: true, shown: true, enabled: null });
    expect(box({ ...pending, autoMergeAllowed: false }).autoMerge).toEqual({ allowed: false, shown: false, enabled: null });
    expect(box({ ...pending, viewerCanMerge: false }).autoMerge.shown).toBe(false);
    const enabled = { method: 'squash' as const, by: person('Alex Morgan'), at: '2026-12-17T10:00:00Z' };
    expect(box({ ...pending, autoMerge: enabled }).autoMerge).toEqual({ allowed: true, shown: false, enabled });
    // Ready, failed or behind: never.
    for (const state of ['CLEAN', 'BEHIND', 'DIRTY', 'DRAFT', 'UNKNOWN']) expect(box({ mergeStateStatus: state }).autoMerge.shown, state).toBe(false);
    expect(box({ mergeStateStatus: 'BLOCKED', checks: [check('lint', 'completed', 'failure')] }).autoMerge.shown).toBe(false);
  });

  it('lists only the methods the repo allows, squash first', () => {
    expect(allowedMethods({ mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true })).toEqual(['squash', 'merge', 'rebase']);
    expect(allowedMethods({ mergeCommitAllowed: true, squashMergeAllowed: false, rebaseMergeAllowed: true })).toEqual(['merge', 'rebase']);
    expect(allowedMethods({ mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false })).toEqual(['squash']);
  });

  it('words its review lines by approvals and change requests', () => {
    const approved = box({ reviews: [{ state: 'approved', person: person('Dana Brooks') }, { state: 'commented', person: person('Sam Taylor') }] });
    expect(approved.lines[1]).toEqual({ kind: 'reviews', ok: true, text: '1 approval', detail: 'Dana Brooks' });
    const changes = box({ reviews: [{ state: 'changes_requested', person: person('Sam Taylor') }] });
    expect(changes.lines[1]).toEqual({ kind: 'reviews', ok: false, text: 'Changes requested', detail: 'Sam Taylor' });
    const running = box({ mergeStateStatus: 'BLOCKED', checks: [check('build', 'completed', 'success'), check('test', 'in_progress', null)] });
    expect(running.lines[0]).toEqual({ kind: 'checks', ok: null, text: '1 of 2 checks passed', detail: 'test running' });
  });
});
