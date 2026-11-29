import { describe, expect, it } from 'vitest';
import { suggest, words } from '../suggestions.js';

describe('suggested levels for personal and secret-looking columns', () => {
  it('reads column names in any style', () => {
    expect(words('firstName')).toEqual(['first', 'name']);
    expect(words('billing_email')).toEqual(['billing', 'email']);
    expect(words('IP Address')).toEqual(['ip', 'address']);
  });

  it('suggests a mask for each kind of personal column, and hides it from the default audience', () => {
    const cases: Array<[string, string]> = [
      ['email', 'email'],
      ['billing_email', 'email'],
      ['emailAddress', 'email'],
      ['phone', 'phone'],
      ['mobile_number', 'phone'],
      ['fax', 'phone'],
      ['first_name', 'name'],
      ['lastName', 'name'],
      ['full_name', 'name'],
      ['surname', 'name'],
      ['name', 'name'],
      ['contact_name', 'name'],
      ['street_address', 'full'],
      ['zip', 'full'],
      ['postal_code', 'full'],
      ['card_number', 'card'],
      ['pan', 'card'],
      ['ssn', 'full'],
      ['tax_id', 'full'],
      ['national_id', 'full'],
      ['passport_number', 'full'],
      ['date_of_birth', 'full'],
      ['dob', 'full'],
      ['ip', 'full'],
      ['ip_address', 'full'],
      ['iban', 'full'],
    ];
    for (const [column, mask] of cases) {
      expect(suggest(column), column).toMatchObject({ access: 'masked', mask, defaultAccess: 'hidden', kind: 'personal' });
    }
  });

  it('suggests secrets hidden for every audience', () => {
    for (const column of ['api_key', 'password_hash', 'reset_token', 'client_secret', 'session_token']) {
      expect(suggest(column), column).toEqual({ access: 'hidden', mask: 'full', defaultAccess: 'hidden', kind: 'secret', reason: 'Looks like a secret' });
    }
  });

  it("reads a bare name by its table", () => {
    expect(suggest('name', 'customers')).toMatchObject({ access: 'masked', mask: 'name', kind: 'personal' });
    expect(suggest('name', 'products')).toBeNull();
  });

  it('suggests nothing for columns that look like plain data', () => {
    for (const column of ['id', 'account_id', 'plan', 'seats', 'created_at', 'status', 'amount_cents', 'title', 'zipper_size', 'company_domain']) {
      expect(suggest(column), column).toBeNull();
    }
  });
});
