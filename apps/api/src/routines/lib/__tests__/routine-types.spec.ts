import { describe, expect, it } from 'vitest';
import { NOTICE_REASONS, PAUSED_REASONS, shownChange } from '../routine-types.js';

describe('the reasons a routine pauses for', () => {
  it("give an Inbox item for every one but combined, which tells nobody: routine_notices' check holds just these", () => {
    // A new reason to pause that sends an Inbox item changes routine_notices' check: it needs a migration too.
    expect([...NOTICE_REASONS]).toEqual(PAUSED_REASONS.filter((reason) => reason !== 'combined'));
  });
});

describe('a change as it is shown', () => {
  it('leaves out what only the server reads: how it tells one delivered twice, and the share root it was in', () => {
    const shown = { kind: 'file.updated' as const, path: '/Marketing/q4.csv', by: 'Alex Morgan', at: '2026-12-14T09:00:00.000Z' };
    expect(shownChange({ key: 'file.updated:n1:2:', rootId: 'root-marketing', ...shown })).toEqual(shown);
  });
});
