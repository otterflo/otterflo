import { describe, expect, it } from 'vitest';
import { eachPersonAllows, eachPersonEndedText, eachPersonHint, eachPersonKey, eachPersonMissingText, liveEntries } from '../team-plugins.js';

describe('teamspace plugins (contracts/plugins.md, "Teamspace plugins")', () => {
  const rule = { personId: 'sam', providers: new Set(['gmail']) };

  it("lets a task run use only its person's own account of an each-person provider", () => {
    expect(eachPersonAllows({ ownerKind: 'person', ownerUserId: 'sam', provider: 'gmail' }, rule)).toBe(true);
    expect(eachPersonAllows({ ownerKind: 'person', ownerUserId: 'alex', provider: 'gmail' }, rule)).toBe(false);
    expect(eachPersonAllows({ ownerKind: 'person', ownerUserId: 'sam', provider: 'notion' }, rule)).toBe(false);
    expect(eachPersonAllows({ ownerKind: 'workspace', ownerUserId: null, provider: 'gmail' }, rule)).toBe(false);
    expect(eachPersonAllows({ ownerKind: 'person', ownerUserId: 'sam', provider: 'gmail' }, null)).toBe(false);
  });

  it('tells agents what to do', () => {
    expect(eachPersonMissingText('Sales', 'Gmail', 'Sam Taylor')).toBe(
      "The Sales team uses each person's own Gmail, and Sam Taylor hasn't connected theirs yet. Ask them to connect it in Plugins: one click, and only they see what you read.",
    );
    expect(eachPersonEndedText('Sales', 'Gmail', 'sam@acme.example')).toContain("Sales no longer uses each person's own Gmail, so this run can't use sam@acme.example.");
    expect(eachPersonHint('Sales', 'Gmail')).toBe(" An owner or admin can set Sales to use each person's own Gmail on the Sales page.");
    expect(eachPersonHint(null, 'Gmail')).toBe('');
  });

  it("drops a shared account's entry for a team that uses its provider each person's way, and only that one", () => {
    const entries = [{ teamId: 'sales' }, { teamId: 'support' }];
    expect(liveEntries(entries, 'gmail', new Set([eachPersonKey('sales', 'gmail')]))).toEqual([{ teamId: 'support' }]);
    expect(liveEntries(entries, 'notion', new Set([eachPersonKey('sales', 'gmail')]))).toEqual(entries);
    expect(liveEntries(entries, 'gmail', new Set())).toEqual(entries);
  });
});
