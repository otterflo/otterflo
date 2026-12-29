import { describe, expect, it } from 'vitest';
import type { PullDetails } from '../../../github/lib/github-provider.js';
import { type ChangeRow, decodePlace, encodePlace, openChanges, type OpenPulls, pageAfter, readyToMerge, sizeAt } from '../code-changes.js';

const MOUNT = { id: '6f0c1b52-6f5e-4c2b-9d5e-0a8f3a1c7d21' };
const NOW = Date.parse('2030-01-08T10:00:00Z');
const HEAD = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const ago = (ms: number) => new Date(NOW - ms);

let made = 0;
/** A chat's branch, last changed a day ago. */
const row = (patch: Partial<ChangeRow> = {}): ChangeRow => ({
  id: `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`,
  mountId: MOUNT.id,
  chatId: 'chat-1',
  taskId: null,
  branch: `otterflo/chat-0000000${made % 10}-tidy`,
  startedBy: 'alex',
  updatedAt: ago(86_400_000),
  mergedAt: null,
  workedSince: false,
  number: null,
  url: null,
  title: null,
  state: null,
  draft: false,
  headSha: HEAD,
  mergeState: null,
  mergeStateSha: null,
  additions: null,
  deletions: null,
  files: null,
  ...patch,
});
const opened = (number: number, patch: Partial<ChangeRow> = {}) => row({ number, url: `https://github.com/acme/api/pull/${number}`, title: `Row ${number}`, state: 'open', ...patch });
const pull = (number: number, patch: Partial<PullDetails> = {}): PullDetails => ({
  number,
  url: `https://github.com/acme/api/pull/${number}`,
  title: `Pull ${number}`,
  state: 'open',
  draft: false,
  merged: false,
  mergedAt: null,
  headRef: `feature-${number}`,
  headSha: HEAD,
  baseRef: 'main',
  author: 'sam-taylor',
  headRepo: 'acme/api',
  baseRepo: 'acme/api',
  createdAt: null,
  updatedAt: '2030-01-08T09:00:00Z',
  ...patch,
});
const listed = (...pulls: PullDetails[]): OpenPulls => ({ pulls, readAt: NOW, unread: null });
const NOTHING: OpenPulls = { pulls: null, readAt: 0, unread: 'unreachable' };
/** What is open, by number and by the branch row's id. */
const shown = (list: OpenPulls, rows: ChangeRow[]) => openChanges(MOUNT, list, rows).map((change) => [change.pull?.number ?? null, change.row?.id ?? null]);

describe("what is open in a repo", () => {
  it("is GitHub's open pull requests with the branches they are of, and the branches without one", () => {
    const [mine, alone] = [opened(7), row()];
    expect(shown(listed(pull(9), pull(7)), [mine, alone])).toEqual([
      [9, null],
      [7, mine.id],
      [null, alone.id],
    ]);
  });

  it('knows a pull request by its branch until its number is on record, and never a fork’s', () => {
    const branch = row();
    expect(shown(listed(pull(9, { headRef: branch.branch })), [branch])).toEqual([[9, branch.id]]);
    for (const headRepo of ['someone/api', null]) {
      expect(shown(listed(pull(9, { headRef: branch.branch, headRepo })), [branch])).toEqual([
        [9, null],
        [null, branch.id],
      ]);
    }
    // Renamed on GitHub since it was put in Files: both have its new name.
    expect(shown(listed(pull(9, { headRef: branch.branch, headRepo: 'acme/orders', baseRepo: 'acme/orders' })), [branch])).toEqual([[9, branch.id]]);
  });

  it("shows Otterflo's own when GitHub couldn't be asked", () => {
    const [open, alone, draft] = [opened(7), row(), opened(8, { draft: true })];
    const changes = openChanges(MOUNT, NOTHING, [open, alone, draft, opened(5, { state: 'closed' }), opened(4, { state: 'merged' })]);
    expect(changes.map((change) => [change.pull?.number ?? null, change.pull?.title ?? null, change.pull?.draft ?? null])).toEqual([
      [7, 'Row 7', false],
      [null, null, null],
      [8, 'Row 8', true],
    ]);
  });

  it('has a branch with work since its pull request was merged as one without', () => {
    const merged = opened(4, { state: 'merged', mergedAt: ago(3_600_000) });
    const again = { ...merged, workedSince: true };
    for (const list of [listed(), NOTHING]) {
      expect(shown(list, [merged])).toEqual([]);
      expect(openChanges(MOUNT, list, [again])).toEqual([{ mountId: MOUNT.id, row: again, pull: null, size: null }]);
    }
    // The next one, which nobody told of yet.
    expect(shown(listed(pull(9, { headRef: merged.branch })), [again])).toEqual([[9, merged.id]]);
  });

  it('leaves out one that GitHub says is no longer open, whoever closed it', () => {
    expect(shown(listed(pull(9)), [opened(7)])).toEqual([[9, null]]);
    // Among 100 or more, one that isn't in the list may only be older than they are.
    const many = Array.from({ length: 100 }, (_, n) => pull(100 + n));
    expect(shown(listed(...many), [opened(7)])).toHaveLength(101);
  });

  it('believes what was heard after GitHub was asked', () => {
    const just = { updatedAt: ago(1_000) };
    // Opened, closed and merged a moment ago; GitHub's list is from before.
    const openedNow = opened(12, just);
    expect(shown(listed(pull(9)), [openedNow])).toEqual([
      [9, null],
      [12, openedNow.id],
    ]);
    expect(shown(listed(pull(9), pull(7)), [opened(7, { ...just, state: 'closed' })])).toEqual([[9, null]]);
    // An older word on a closed one gives way to GitHub's: it was opened again.
    const again = opened(7, { state: 'closed' });
    expect(shown(listed(pull(7)), [again])).toEqual([[7, again.id]]);
    // Merged is for good, however old the word.
    expect(shown(listed(pull(7)), [opened(7, { state: 'merged' })])).toEqual([]);
  });

  it("takes the pull request's title and draft from whichever is newer", () => {
    const list = listed(pull(7, { title: 'On GitHub', draft: true, headSha: NEXT }));
    expect(openChanges(MOUNT, list, [opened(7)])[0]!.pull).toMatchObject({ title: 'On GitHub', draft: true, headSha: NEXT, author: 'sam-taylor' });
    expect(openChanges(MOUNT, list, [opened(7, { updatedAt: ago(1_000), title: 'Renamed' })])[0]!.pull).toMatchObject({ title: 'Renamed', draft: false, updatedAt: '2030-01-08T09:00:00Z' });
  });

  it('knows its newest commit only when GitHub was asked now, and nothing else was heard since', () => {
    const head = (list: OpenPulls, branch: ChangeRow) => openChanges(MOUNT, list, [branch])[0]!.pull!.headSha;
    const just = { updatedAt: ago(1_000) };
    expect(head(listed(pull(7)), opened(7, just))).toBe(HEAD);
    // Which of the two is the newer can't be told.
    expect(head(listed(pull(7, { headSha: NEXT })), opened(7, just))).toBeNull();
    expect(head(listed(pull(7, { headSha: NEXT })), opened(7, { ...just, headSha: null }))).toBe(NEXT);
    // Opened since: only its branch is on record.
    expect(head(listed(), opened(7, just))).toBe(HEAD);
    expect(head(NOTHING, opened(7))).toBeNull();
    expect(head({ ...listed(pull(7)), unread: 'rate_limited' }, opened(7))).toBeNull();
  });
});

describe('ready to merge', () => {
  const ready = (branch: ChangeRow, list: OpenPulls = listed(pull(7))) => readyToMerge(openChanges(MOUNT, list, [branch])[0]!);
  const said = (mergeState: string | null, patch: Partial<ChangeRow> = {}) => opened(7, { mergeState, mergeStateSha: HEAD, ...patch });

  it("is only what GitHub calls clean, of its newest commit", () => {
    expect(ready(said('clean'))).toBe(true);
    expect(ready(said('has_hooks'))).toBe(true);
    for (const state of ['unstable', 'blocked', 'behind', 'dirty', 'draft', 'something new']) expect(ready(said(state)), state).toBe(false);
  });

  it("isn't known before GitHub said, or once there is a newer commit", () => {
    expect(ready(said(null))).toBeNull();
    // Pushed since: known here first, and then on GitHub first.
    expect(ready(said('clean', { headSha: NEXT, updatedAt: ago(1_000) }))).toBeNull();
    expect(ready(said('clean'), listed(pull(7, { headSha: NEXT })))).toBeNull();
    // An old commit's word, heard of late, doesn't make GitHub's newest one ready.
    expect(ready(said('clean', { mergeStateSha: NEXT, headSha: NEXT }))).toBeNull();
    expect(ready(said('clean', { mergeStateSha: null }))).toBeNull();
  });

  it("isn't known while GitHub can't be asked: there may be a newer commit", () => {
    expect(ready(said('clean'), NOTHING)).toBeNull();
    expect(ready(said('clean'), { ...listed(pull(7)), unread: 'unreachable' })).toBeNull();
  });

  it('is never a draft', () => {
    expect(ready(said('clean'), listed(pull(7, { draft: true })))).toBe(false);
    expect(ready(said('clean', { draft: true }), NOTHING)).toBe(false);
  });

  it("isn't known of a person's own, of a branch without one, or by what was said of another", () => {
    expect(readyToMerge(openChanges(MOUNT, listed(pull(9)), [])[0]!)).toBeNull();
    expect(readyToMerge(openChanges(MOUNT, listed(), [row({ mergeState: 'clean', mergeStateSha: HEAD })])[0]!)).toBeNull();
    const reopened = said('clean', { branch: 'otterflo/ENG-1', state: 'closed' });
    expect(ready(reopened, listed(pull(9, { headRef: 'otterflo/ENG-1' })))).toBeNull();
  });
});

describe("a pull request's size", () => {
  it('is what GitHub said of the same commit', () => {
    const sized = opened(7, { mergeStateSha: HEAD, additions: 40, deletions: 8, files: 2 });
    expect(sizeAt(sized, HEAD)).toEqual({ files: 2, added: 40, removed: 8 });
    expect(sizeAt(sized, NEXT)).toBeNull();
    expect(sizeAt(sized, null)).toBeNull();
    expect(sizeAt({ ...sized, files: null }, HEAD)).toBeNull();
  });

  it("stays as GitHub had it while it can't be asked, and is never another pull request's", () => {
    const sized = opened(7, { mergeStateSha: HEAD, additions: 40, deletions: 8, files: 2 });
    const size = (list: OpenPulls, branch = sized) => openChanges(MOUNT, list, [branch])[0]!.size;
    for (const list of [listed(pull(7)), { ...listed(pull(7)), unread: 'rate_limited' } as OpenPulls, NOTHING]) expect(size(list)).toEqual({ files: 2, added: 40, removed: 8 });
    expect(size(listed(pull(7, { headSha: NEXT })))).toBeNull();
    // From the same commit, into another base maybe.
    expect(size(listed(pull(9, { headRef: sized.branch })), { ...sized, state: 'closed' })).toBeNull();
    expect(size(listed(pull(9)), { ...sized, state: 'closed' })).toBeNull();
  });
});

describe('pages', () => {
  const change = (at: number, id: string) => ({ at: ago(at), id });

  it('neither lose nor repeat one, also of the same time', () => {
    const all = [change(0, 'c'), change(5, 'b'), change(5, 'a'), change(5, 'd'), change(9, 'e')];
    const seen: string[] = [];
    let last: (typeof all)[number] | undefined;
    for (let more = true; more; ) {
      const next = pageAfter(all, last ? { at: last.at.toISOString(), id: last.id } : null, 2);
      seen.push(...next.page.map((each) => each.id));
      last = next.page.at(-1);
      more = next.more;
    }
    expect(seen).toEqual(['c', 'a', 'b', 'd', 'e']);
    expect(pageAfter(all, null, 5)).toMatchObject({ more: false });
    expect(pageAfter([], null, 5)).toEqual({ page: [], more: false });
  });

  it('start where a cursor of the same list says', () => {
    const place = { at: '2030-01-08T10:00:00.123456Z', id: `${MOUNT.id}:318` };
    expect(decodePlace('open', encodePlace('open', place))).toEqual(place);
    expect(decodePlace('merged', encodePlace('open', place))).toBeNull();
    const written = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const cursor of ['', 'nope', written('open'), written(['open', place.at]), written(['open', "x'; --", place.id]), written(['open', place.at, 'chat']), written(['open', '2030-13-41T10:00:00Z', place.id])]) {
      expect(decodePlace('open', cursor), cursor).toBeNull();
    }
    // The merged list's goes to the database as it is: a branch's id, and a time there is.
    expect(decodePlace('merged', encodePlace('merged', { ...place, id: MOUNT.id }))).toEqual({ ...place, id: MOUNT.id });
    expect(decodePlace('merged', encodePlace('open', { ...place, id: MOUNT.id }))).toBeNull();
    expect(decodePlace('merged', encodePlace('merged', place))).toBeNull();
    for (const at of ['2030-02-31T10:00:00Z', '2030-01-08T24:00:00Z', '0000-01-08T10:00:00Z']) expect(decodePlace('merged', encodePlace('merged', { at, id: MOUNT.id })), at).toBeNull();
  });
});
