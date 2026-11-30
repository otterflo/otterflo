import { describe, expect, it } from 'vitest';
import { strictestTables, type TableRules, tableRulesFor } from '../rules.js';
import type { SourceCatalog, SourceRules } from '../source-types.js';

const catalog: SourceCatalog = {
  truncated: false,
  tables: [
    {
      schema: 'public',
      name: 'invoices',
      kind: 'table',
      rows: 180,
      columns: ['id', 'amount_cents', 'billing_email', 'card_number', 'status'].map((name) => ({ name, type: 'text', nullable: true, primaryKey: name === 'id' })),
    },
    { schema: 'public', name: 'payouts', kind: 'table', rows: 4, columns: [{ name: 'total', type: 'numeric', nullable: false, primaryKey: false }] },
  ],
};

// Like the demo source: Finance sees amounts and emails; Support sees emails masked and no amounts.
const rules: SourceRules = {
  public: {
    invoices: {
      id: { default: 'visible', audiences: { support: 'visible', finance: 'visible' } },
      status: { default: 'visible', audiences: { support: 'visible', finance: 'visible' } },
      amount_cents: { audiences: { support: 'hidden', finance: 'visible' } },
      billing_email: { audiences: { support: 'masked', finance: 'visible' }, mask: 'email' },
      card_number: { audiences: { support: 'hidden', finance: 'masked' }, mask: 'card' },
    },
    payouts: { total: { audiences: { finance: 'visible' } } },
  },
};

const levels = (audience: string | null) => tableRulesFor(catalog, rules, audience);
const columns = (tables: TableRules[], table: string) => tables.find((t) => t.table === table)?.columns;

describe('strictestTables', () => {
  it('keeps each column at the stricter level of the two', () => {
    const merged = strictestTables(levels('finance'), levels('support'));
    expect(columns(merged, 'invoices')).toEqual({
      id: { access: 'visible' },
      status: { access: 'visible' },
      billing_email: { access: 'masked', mask: 'email' },
    });
    // A table one side can't see at all is gone.
    expect(columns(merged, 'payouts')).toBeUndefined();
  });

  it('is the same whichever side asks, and never shows more than either', () => {
    const one = strictestTables(levels('finance'), levels('support'));
    const other = strictestTables(levels('support'), levels('finance'));
    expect(one).toEqual(other);
    for (const side of [levels('finance'), levels('support'), levels(null)]) {
      for (const merged of [strictestTables(side, levels('support')), strictestTables(levels('finance'), side)]) {
        for (const table of merged) {
          for (const [name, level] of Object.entries(table.columns)) {
            const theirs = columns(side, table.table)?.[name];
            expect(theirs).toBeDefined();
            if (theirs!.access === 'masked') expect(level.access).toBe('masked');
          }
        }
      }
    }
  });

  it('keeps the column mask, and the default audience sees visible columns only', () => {
    expect(columns(strictestTables(levels('finance'), levels('finance')), 'invoices')?.card_number).toEqual({ access: 'masked', mask: 'card' });
    expect(columns(strictestTables(levels('finance'), levels(null)), 'invoices')).toEqual({ id: { access: 'visible' }, status: { access: 'visible' } });
  });
});
