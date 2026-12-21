import { describe, expect, it } from 'vitest';
import { firstNameOf, ownerChangeMessages, peopleWhoLose, stillUses } from '../account-sharing.js';

const member = (...teamIds: string[]) => ({ role: 'member' as const, teamIds: new Set(['general', ...teamIds]) });
const admin = { role: 'admin' as const, teamIds: new Set(['general']) };

describe('sharing an account', () => {
  it('keeps it for its new person only when it becomes someone’s own', () => {
    const after = { kind: 'person' as const, userId: 'alex' };
    expect(stillUses(member(), 'alex', after)).toBe(true);
    expect(stillUses(admin, 'dana', after)).toBe(false);
    expect(peopleWhoLose(['alex', 'dana', 'sam'], () => member(), after)).toEqual(['dana', 'sam']);
  });

  it('keeps it for the teams its entries name when it is shared, owners and admins in every team', () => {
    const sales = { kind: 'workspace' as const, entries: [{ teamId: 'sales', isGeneral: false }] };
    expect(stillUses(member('sales'), 'sam', sales)).toBe(true);
    expect(stillUses(member('design'), 'casey', sales)).toBe(false);
    expect(stillUses(admin, 'dana', sales)).toBe(true);
    const everyone = { kind: 'workspace' as const, entries: [{ teamId: 'general', isGeneral: true }] };
    expect(stillUses(member(), 'casey', everyone)).toBe(true);
    // Someone who left the workspace has no reach: they lose it.
    expect(peopleWhoLose(['gone', 'sam'], (userId) => (userId === 'gone' ? null : member('sales')), sales)).toEqual(['gone']);
    expect(stillUses(admin, 'dana', { kind: 'workspace', entries: [] })).toBe(false);
  });

  it('words the Inbox item and the canceled card', () => {
    expect(ownerChangeMessages('Acme Sales HubSpot', 'me', firstNameOf('Dana Brooks'))).toEqual({
      routine: 'Paused: Acme Sales HubSpot is now only for Dana. Change the routine, or ask Dana to share it again.',
      approval: 'Acme Sales HubSpot is now only for Dana, so this no longer applies.',
    });
    expect(ownerChangeMessages("Sam's Notion", 'workspace', null).routine).toBe(
      "Paused: Sam's Notion is now shared with team folders you aren't in. Change the routine, or ask an owner or admin to add your team.",
    );
    expect(firstNameOf('  ')).toBe('its new owner');
  });
});
