import { describe, expect, it } from 'vitest';
import { looserRules, looserSettings } from '../looser-rules.js';
import { type Audience, type ColumnRule, LEVELS, type Level, MASKS, type SourceRules } from '../source-types.js';

const support: Audience = { id: 'a-support', name: 'Support', teamIds: ['t-success'], dbRole: null };
const finance: Audience = { id: 'a-finance', name: 'Finance', teamIds: ['t-finance'], dbRole: null };
const rulesOf = (rule: ColumnRule | undefined, column: string): SourceRules => ({ public: { contacts: { id: { default: 'visible' }, ...(rule ? { [column]: rule } : {}) } } });
const looser = (before: ColumnRule | undefined, after: ColumnRule | undefined, column = 'email') => looserRules(rulesOf(before, column), rulesOf(after, column), [support, finance]);

describe('column rules that show more', () => {
  it('compares every level of an audience, and of the default audience', () => {
    const order: Level[] = ['hidden', 'masked', 'visible'];
    for (const before of LEVELS) {
      for (const after of LEVELS) {
        const more = order.indexOf(after) > order.indexOf(before);
        const at = (level: Level): ColumnRule => ({ default: 'hidden', audiences: { 'a-support': 'visible', 'a-finance': level }, mask: 'email' });
        expect([before, after, looser(at(before), at(after))]).toEqual([before, after, more]);
      }
    }
    expect(looser({ default: 'hidden' }, { default: 'visible' })).toBe(true);
    expect(looser({ default: 'visible' }, { default: 'hidden' })).toBe(false);
    expect(looser({ default: 'visible' }, { default: 'visible' })).toBe(false);
  });

  it('counts a column with no rule, and an audience a rule leaves out, as hidden', () => {
    expect(looser(undefined, { default: 'visible' })).toBe(true);
    expect(looser(undefined, { audiences: { 'a-support': 'masked' } })).toBe(true);
    expect(looser({ default: 'visible' }, { default: 'visible', audiences: { 'a-support': 'masked' } })).toBe(true);
    expect(looser(undefined, { default: 'hidden', audiences: { 'a-support': 'hidden', 'a-finance': 'hidden' } })).toBe(false);
  });

  it('finds the one column that shows more among columns that show less', () => {
    const before: SourceRules = { public: { contacts: { email: { default: 'visible' }, phone: { default: 'hidden' } }, orders: { id: { default: 'visible' } } } };
    const after: SourceRules = { public: { contacts: { email: { default: 'hidden' }, phone: { default: 'visible' } }, orders: { id: { default: 'hidden' } } } };
    expect(looserRules(before, after, [])).toBe(true);
    expect(looserRules(before, { public: { ...after.public, contacts: { ...after.public!.contacts, phone: { default: 'hidden' } } } }, [])).toBe(false);
  });

  it('counts any other mask but full, which shows nothing', () => {
    for (const before of MASKS) {
      for (const after of MASKS) {
        const more = after !== before && after !== 'full';
        for (const level of LEVELS) {
          const at = (mask: ColumnRule['mask']): ColumnRule => ({ audiences: { 'a-support': level }, mask });
          expect([level, before, after, looser(at(before), at(after))]).toEqual([level, before, after, more]);
        }
      }
    }
  });

  it('lets a column nobody gave a mask take the one its name suggests, while nobody sees it masked', () => {
    expect(looser(undefined, { default: 'hidden', mask: 'email' })).toBe(false);
    expect(looser({ default: 'visible' }, { default: 'hidden', mask: 'email' })).toBe(false);
    // Not one its name doesn't suggest: the last digits of an identity number, set aside for later.
    expect(looser(undefined, { default: 'hidden', mask: 'card' }, 'ssn')).toBe(true);
    expect(looser(undefined, { default: 'hidden', mask: 'name' })).toBe(true);
    // Someone sees it masked, all of it: its own mask would show them a part.
    expect(looser({ audiences: { 'a-support': 'masked' } }, { audiences: { 'a-support': 'masked' }, mask: 'email' })).toBe(true);
  });
});

describe('settings that show more', () => {
  it('lets a name and the stricter settings through, and nothing else', () => {
    expect(looserSettings({})).toBe(false);
    expect(looserSettings({ name: 'Larkspur', newColumns: 'hidden', enforcement: 'database' })).toBe(false);
    for (const change of [
      { newColumns: 'recommended' },
      { enforcement: 'checker' },
      { teamId: 't-finance' },
      { connection: { host: 'other.acme.example' } },
      { connection: null },
      { passwordSealed: null },
      { runnerId: 'r-1' },
      { runnerId: null },
      { schemas: ['crm'] },
      { defaultDbRole: 'otterflo_everyone' },
      { name: 'Larkspur', newColumns: 'recommended' },
      // A setting this doesn't know yet.
      { shared: true },
    ]) {
      expect([change, looserSettings(change)]).toEqual([change, true]);
    }
  });
});
