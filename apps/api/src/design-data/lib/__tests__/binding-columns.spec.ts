import { describe, expect, it } from 'vitest';
import type { SourceCatalog } from '../../../sources/lib/source-types.js';
import { identifiers, namedColumns } from '../binding-columns.js';

const table = (name: string, columns: string[]) => ({
  schema: 'public',
  name,
  kind: 'table',
  rows: 10,
  columns: columns.map((column) => ({ name: column, type: 'text', nullable: true, primaryKey: false })),
});
const catalog: SourceCatalog = {
  truncated: false,
  tables: [table('invoices', ['id', 'status', 'amount_cents', 'billing_email']), table('accounts', ['id', 'name', 'plan']), table('Events', ['kind'])],
};

describe('identifiers', () => {
  it('reads words outside strings and comments, folding bare ones', () => {
    const words = identifiers(`SELECT "Plan", sum(Amount_Cents) AS total -- billing_email\nFROM invoices /* accounts */ WHERE status = 'paid name' AND note = $$plan$$`);
    expect([...words]).toEqual(expect.arrayContaining(['select', 'Plan', 'sum', 'amount_cents', 'as', 'total', 'from', 'invoices', 'where', 'status', 'and', 'note']));
    for (const hidden of ['billing_email', 'accounts', 'paid', 'name', 'plan']) expect(words.has(hidden)).toBe(false);
  });
});

describe('namedColumns', () => {
  it('lists the columns a query names in the tables it names', () => {
    expect(namedColumns("select status, sum(amount_cents) as total from invoices where status <> 'void' group by status", catalog)).toEqual([
      { schema: 'public', table: 'invoices', column: 'status' },
      { schema: 'public', table: 'invoices', column: 'amount_cents' },
    ]);
  });

  it('errs toward naming more: a shared name counts in every table the query names', () => {
    const named = namedColumns('select a.name, i.id from accounts a join invoices i on i.id = a.id', catalog);
    expect(named.map((c) => `${c.table}.${c.column}`)).toEqual(['invoices.id', 'accounts.id', 'accounts.name']);
  });

  it('matches quoted names as written', () => {
    expect(namedColumns('select kind from "Events"', catalog)).toEqual([{ schema: 'public', table: 'Events', column: 'kind' }]);
    expect(namedColumns('select kind from events', catalog)).toEqual([]);
  });
});
