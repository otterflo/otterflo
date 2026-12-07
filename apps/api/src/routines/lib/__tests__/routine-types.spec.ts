import { describe, expect, it } from 'vitest';
import { NOTICE_REASONS, PAUSED_REASONS } from '../routine-types.js';

describe('the reasons a routine pauses for', () => {
  it("give an Inbox item for every one but combined, which tells nobody: routine_notices' check holds just these", () => {
    // A new reason to pause that sends an Inbox item changes routine_notices' check: it needs a migration too.
    expect([...NOTICE_REASONS]).toEqual(PAUSED_REASONS.filter((reason) => reason !== 'combined'));
  });
});
