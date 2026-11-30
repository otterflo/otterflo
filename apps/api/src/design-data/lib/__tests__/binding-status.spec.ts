import { describe, expect, it } from 'vitest';
import { conflict, forbidden, invalid, notFound, unavailable } from '../../../common/lib/errors.js';
import type { SourceCatalog } from '../../../sources/lib/source-types.js';
import { refusalOf } from '../binding-status.js';

const catalog: SourceCatalog = {
  truncated: false,
  tables: [
    {
      schema: 'public',
      name: 'invoices',
      kind: 'table',
      rows: 180,
      columns: ['id', 'amount_cents', 'billing_email'].map((name) => ({ name, type: 'text', nullable: true, primaryKey: name === 'id' })),
    },
    { schema: 'public', name: 'payouts', kind: 'table', rows: 4, columns: [{ name: 'total', type: 'numeric', nullable: false, primaryKey: false }] },
  ],
};

const check = (message: string) => invalid(message, { details: { reason: 'check' } });

describe('refusalOf', () => {
  it('is hidden when the query is refused for the caller', () => {
    expect(refusalOf(check('Unknown column amount_cents.'), catalog)).toEqual({ status: 'hidden' });
    expect(refusalOf(check('Unknown column invoices.amount_cents.'), catalog)).toEqual({ status: 'hidden' });
    expect(refusalOf(check('Unknown table payouts.'), catalog)).toEqual({ status: 'hidden' });
    expect(
      refusalOf(check('billing_email is masked for you, so you can only select it as it is, in the outer SELECT list. It can’t be filtered.'), catalog),
    ).toEqual({ status: 'hidden' });
    // A source in a folder they can't open, or one they can't see at all.
    expect(refusalOf(forbidden("You can't open the Finance folder, so you can't query sources in it."), catalog)).toEqual({ status: 'hidden' });
    expect(refusalOf(notFound('Source not found.'), catalog)).toEqual({ status: 'hidden' });
  });

  it('is an error, with the message, for what the designer can fix', () => {
    expect(refusalOf(check('Unknown column amount.'), catalog)).toEqual({ status: 'error', error: 'Unknown column amount.' });
    expect(refusalOf(check('Unknown table invoice.'), catalog)).toEqual({ status: 'error', error: 'Unknown table invoice.' });
    expect(refusalOf(check('Name the columns you want, such as SELECT id, name FROM accounts.'), catalog).status).toBe('error');
    expect(refusalOf(invalid('A column in the query doesn’t exist (SQLSTATE 42703).', { details: { reason: 'database', sqlstate: '42703' } }), catalog).status).toBe(
      'error',
    );
    expect(refusalOf(conflict('Test the connection of Larkspur demo first.'), catalog)).toEqual({ status: 'error', error: 'Test the connection of Larkspur demo first.' });
    expect(refusalOf(unavailable('No runner answered for Larkspur demo. Try again shortly.'), catalog).status).toBe('error');
    expect(refusalOf(new Error('socket hang up'), catalog)).toEqual({ status: 'error', error: 'The query failed. Try again.' });
  });
});
