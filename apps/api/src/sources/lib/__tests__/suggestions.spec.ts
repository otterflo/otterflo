import { describe, expect, it } from 'vitest';
import { suggest, words } from '../suggestions.js';

describe('suggested masks for personal-looking columns', () => {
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
      ['api_key', 'full'],
      ['password_hash', 'full'],
      ['reset_token', 'full'],
      ['client_secret', 'full'],
      ['ip', 'full'],
      ['ip_address', 'full'],
      ['iban', 'full'],
    ];
    for (const [column, mask] of cases) {
      expect(suggest(column), column).toMatchObject({ access: 'masked', mask, defaultAccess: 'hidden' });
    }
  });

  it('suggests nothing for columns that look like plain data', () => {
    for (const column of ['id', 'account_id', 'plan', 'seats', 'created_at', 'status', 'amount_cents', 'title', 'zipper_size', 'company_domain']) {
      expect(suggest(column), column).toBeNull();
    }
  });
});
