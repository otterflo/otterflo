import { describe, expect, it } from 'vitest';
import { audienceFor, columnAccess, tableRulesFor, withNewAudience, withoutAudience } from '../rules.js';
import type { Audience, SourceCatalog, SourceRules } from '../source-types.js';
import { dbRoleFor } from '../source-types.js';

const support: Audience = { id: 'a-support', name: 'Support', teamIds: ['t-success', 't-data'], dbRole: 'otterflo_support' };
const finance: Audience = { id: 'a-finance', name: 'Finance', teamIds: ['t-finance'], dbRole: 'otterflo_finance' };

const rules: SourceRules = {
  public: {
    contacts: {
      id: { default: 'visible', audiences: { 'a-support': 'visible', 'a-finance': 'visible' } },
      email: { default: 'hidden', audiences: { 'a-support': 'visible', 'a-finance': 'masked' }, mask: 'email' },
      phone: { audiences: { 'a-support': 'masked' }, mask: 'phone' },
      notes: { default: 'visible', audiences: { 'a-support': 'masked' } },
    },
  },
};

const catalog: SourceCatalog = {
  truncated: false,
  tables: [
    {
      schema: 'public',
      name: 'contacts',
      kind: 'table',
      rows: 3,
      columns: ['id', 'email', 'phone', 'notes', 'ssn'].map((name) => ({ name, type: 'text', nullable: true, primaryKey: name === 'id' })),
    },
    { schema: 'public', name: 'audit_log', kind: 'table', rows: 9, columns: [{ name: 'detail', type: 'text', nullable: true, primaryKey: false }] },
  ],
};

describe('audiences', () => {
  it('gives a person the first audience in the list that has one of their teams', () => {
    expect(audienceFor([support, finance], ['t-general', 't-finance'])).toBe(finance);
    expect(audienceFor([support, finance], ['t-finance', 't-data'])).toBe(support);
    expect(audienceFor([finance, support], ['t-finance', 't-data'])).toBe(finance);
    // In none of the teams: the default audience.
    expect(audienceFor([support, finance], ['t-general'])).toBeNull();
  });

  it('names audience roles after the audience', () => {
    expect(dbRoleFor('Customer success')).toBe('otterflo_customer_success');
    expect(dbRoleFor('Équipe données')).toBe('otterflo_equipe_donnees');
    expect(dbRoleFor('!!!')).toBe('otterflo_audience');
  });
});

describe('column rules', () => {
  it('hides every column without a rule, and every column an audience has no level for', () => {
    expect(columnAccess(rules, 'a-support', 'public', 'contacts', 'ssn')).toEqual({ access: 'hidden', mask: 'full' });
    expect(columnAccess(rules, 'a-finance', 'public', 'contacts', 'phone').access).toBe('hidden');
    expect(columnAccess(rules, 'a-new', 'public', 'contacts', 'id').access).toBe('hidden');
    expect(columnAccess(rules, 'a-support', 'public', 'nowhere', 'id').access).toBe('hidden');
  });

  it('lets the default audience see visible columns only', () => {
    expect(columnAccess(rules, null, 'public', 'contacts', 'id').access).toBe('visible');
    expect(columnAccess(rules, null, 'public', 'contacts', 'email').access).toBe('hidden');
    expect(columnAccess(rules, null, 'public', 'contacts', 'phone').access).toBe('hidden');
  });

  it('sends the runner visible and masked columns only, with their masks', () => {
    expect(tableRulesFor(catalog, rules, 'a-support')).toEqual([
      {
        schema: 'public',
        table: 'contacts',
        columns: {
          id: { access: 'visible' },
          email: { access: 'visible' },
          phone: { access: 'masked', mask: 'phone' },
          notes: { access: 'masked', mask: 'full' },
        },
      },
    ]);
    expect(tableRulesFor(catalog, rules, 'a-finance')[0]!.columns).toEqual({
      id: { access: 'visible' },
      email: { access: 'masked', mask: 'email' },
    });
    // A table with nothing to see isn't sent at all.
    expect(tableRulesFor(catalog, rules, null)).toEqual([
      { schema: 'public', table: 'contacts', columns: { id: { access: 'visible' }, notes: { access: 'visible' } } },
    ]);
  });

  it("starts a new audience with the default audience's levels, and forgets a deleted one", () => {
    const added = withNewAudience(rules, 'a-new');
    expect(columnAccess(added, 'a-new', 'public', 'contacts', 'id').access).toBe('visible');
    expect(columnAccess(added, 'a-new', 'public', 'contacts', 'email').access).toBe('hidden');
    expect(columnAccess(rules, 'a-new', 'public', 'contacts', 'id').access).toBe('hidden');
    const removed = withoutAudience(added, 'a-support');
    expect(removed.public!.contacts!.email!.audiences).toEqual({ 'a-finance': 'masked', 'a-new': 'hidden' });
  });

  it('starts a new audience on the recommended team levels for a database on the recommended rules', () => {
    const recommended: SourceRules = {
      public: {
        contacts: {
          ...rules.public!.contacts!,
          api_token: { default: 'hidden', audiences: { 'a-support': 'hidden' } },
          revenue: { default: 'hidden', audiences: { 'a-support': 'visible' } },
        },
      },
    };
    const added = withNewAudience(recommended, 'a-new', true);
    const level = (column: string) => columnAccess(added, 'a-new', 'public', 'contacts', column);
    // Personal: masked, with the column's mask. Secrets stay hidden.
    expect(level('email')).toEqual({ access: 'masked', mask: 'email' });
    expect(level('phone')).toEqual({ access: 'masked', mask: 'phone' });
    expect(level('api_token').access).toBe('hidden');
    // What the default audience sees stays visible; what an admin hid from it stays hidden.
    expect(level('id').access).toBe('visible');
    expect(level('notes').access).toBe('visible');
    expect(level('revenue').access).toBe('hidden');
    // Columns with no rule get none.
    expect(added.public!.contacts!.ssn).toBeUndefined();
  });
});
