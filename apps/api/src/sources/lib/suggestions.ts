// Columns whose names look personal are suggested masked (contracts/data-sources.md, "Column
// rules"). Suggestions only: nothing applies them but an owner or admin. Framework-free.
import type { Mask } from './source-types.js';

export interface Suggestion {
  access: 'masked';
  mask: Mask;
  /** The default audience never sees masked columns. */
  defaultAccess: 'hidden';
  reason: string;
}

/** `firstName`, `first_name` and `First Name` as ["first", "name"]. */
export function words(column: string): string[] {
  return column
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const has = (parts: string[], ...any: string[]) => any.some((word) => parts.includes(word));
const joined = (parts: string[]) => parts.join('');

type Rule = { test: (parts: string[]) => boolean; mask: Mask; reason: string };

// The first that matches wins, so email_address is an email and ip_address an IP address.
const RULES: Rule[] = [
  { test: (p) => has(p, 'email', 'mail') || joined(p).includes('email'), mask: 'email', reason: 'Looks like an email address' },
  { test: (p) => has(p, 'ip', 'ipv4', 'ipv6') || joined(p) === 'ipaddress', mask: 'full', reason: 'Looks like an IP address' },
  {
    test: (p) => has(p, 'phone', 'mobile', 'cell', 'fax', 'tel', 'telephone', 'sms') || joined(p).includes('phone'),
    mask: 'phone',
    reason: 'Looks like a phone number',
  },
  {
    test: (p) => has(p, 'card', 'pan', 'cc', 'creditcard') || joined(p).includes('cardnumber'),
    mask: 'card',
    reason: 'Looks like a card number',
  },
  {
    test: (p) =>
      has(p, 'password', 'passwd', 'pwd', 'secret', 'token', 'hash', 'salt', 'otp', 'apikey') ||
      (has(p, 'api') && has(p, 'key')) ||
      joined(p).includes('password'),
    mask: 'full',
    reason: 'Looks like a secret',
  },
  {
    test: (p) => has(p, 'ssn', 'passport', 'iban', 'nin') || (has(p, 'social') && has(p, 'security')) || (has(p, 'tax', 'national') && has(p, 'id', 'number', 'no')),
    mask: 'full',
    reason: 'Looks like an identity number',
  },
  {
    test: (p) => has(p, 'dob', 'birth', 'birthday', 'birthdate') || joined(p).includes('dateofbirth'),
    mask: 'full',
    reason: 'Looks like a date of birth',
  },
  {
    test: (p) => has(p, 'address', 'addr', 'street', 'zip', 'zipcode', 'postal', 'postcode'),
    mask: 'full',
    reason: 'Looks like an address',
  },
  {
    test: (p) =>
      (p.length === 1 && has(p, 'name', 'firstname', 'lastname', 'fullname', 'surname')) ||
      (has(p, 'name') && has(p, 'first', 'last', 'full', 'given', 'family', 'middle', 'contact', 'person', 'customer', 'display', 'legal', 'user')) ||
      has(p, 'firstname', 'lastname', 'fullname', 'surname'),
    mask: 'name',
    reason: 'Looks like a person’s name',
  },
];

/** A suggestion for a column, or null when its name doesn't look personal. */
export function suggest(column: string): Suggestion | null {
  const parts = words(column);
  const rule = RULES.find((candidate) => candidate.test(parts));
  return rule ? { access: 'masked', mask: rule.mask, defaultAccess: 'hidden', reason: rule.reason } : null;
}
