import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { accountsNamed, baseAccountName, firstNameOf, nameKey, parseAccountName, pickAccountName, providerName, quotedNames } from '../account-names.js';

const fails = (input: unknown): string => {
  try {
    parseAccountName(input);
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).getStatus()).toBe(400);
    expect((error as AppError).details).toEqual({ field: 'name' });
    return (error as AppError).message;
  }
  throw new Error('it was accepted');
};

describe('a name someone types', () => {
  it('is one line of 1 to 60 characters, its spaces tidied', () => {
    expect(parseAccountName('  Acme   support inbox ')).toBe('Acme support inbox');
    expect(parseAccountName('Sam’s\tLinkedIn')).toBe('Sam’s LinkedIn');
    expect(parseAccountName('x'.repeat(60))).toHaveLength(60);
    expect(parseAccountName('🦦'.repeat(60))).toBe('🦦'.repeat(60));
  });

  it('says what is wrong otherwise', () => {
    expect(fails('')).toBe('Give the account a name.');
    expect(fails('   ')).toBe('Give the account a name.');
    expect(fails(42)).toBe('Give the account a name.');
    expect(fails('Acme\nsupport')).toBe('A name is one line.');
    expect(fails('Acme\u0007')).toBe('A name has no control characters.');
    expect(fails('x'.repeat(61))).toBe('A name has at most 60 characters.');
  });
});

describe('the name an account starts with', () => {
  it("is \"<first name>'s <provider>\" for someone's own, \"<workspace> <provider>\" for the workspace's", () => {
    expect(baseAccountName({ provider: 'linkedin', ownerKind: 'person', ownerName: 'Sam Taylor' })).toBe(`Sam's ${providerName('linkedin')}`);
    expect(baseAccountName({ provider: 'notion', ownerKind: 'workspace', workspaceName: 'Acme' })).toBe('Acme Notion');
    expect(baseAccountName({ provider: 'imap', ownerKind: 'person', ownerName: 'Dana Brooks' })).toBe("Dana's Email");
    expect(baseAccountName({ provider: 'imap', ownerKind: 'workspace', workspaceName: 'Acme' })).toBe('Acme Email');
  });

  it("falls back on the email's first part, then on the provider alone", () => {
    expect(baseAccountName({ provider: 'notion', ownerKind: 'person', ownerName: '  ', ownerEmail: 'alex@acme.example' })).toBe("alex's Notion");
    expect(baseAccountName({ provider: 'notion', ownerKind: 'person' })).toBe('Notion');
    expect(baseAccountName({ provider: 'notion', ownerKind: 'workspace', workspaceName: '' })).toBe('Notion');
    expect(firstNameOf('Alex Morgan')).toBe('Alex');
    expect(firstNameOf(null, null)).toBeNull();
  });

  it('keeps to 60 characters', () => {
    expect([...baseAccountName({ provider: 'notion', ownerKind: 'workspace', workspaceName: 'A'.repeat(80) })].length).toBe(60);
  });

  it('adds the handle when the name is taken, then a number', () => {
    const taken = new Set([nameKey("Sam's LinkedIn")]);
    expect(pickAccountName("Sam's LinkedIn", '@sam', new Set())).toBe("Sam's LinkedIn");
    expect(pickAccountName("Sam's LinkedIn", '@sam', taken)).toBe("Sam's LinkedIn (@sam)");
    expect(pickAccountName("Sam's LinkedIn", '@sam', new Set([...taken, nameKey("sam's linkedin (@SAM)")]))).toBe("Sam's LinkedIn (@sam) 2");
    expect(pickAccountName("Sam's LinkedIn", null, taken)).toBe("Sam's LinkedIn 2");
  });

  it('cuts the name, not the handle, to fit 60 characters', () => {
    const base = 'B'.repeat(58);
    const name = pickAccountName(base, 'hello@acme.example', new Set([nameKey(base)]));
    expect(name).toHaveLength(60);
    expect(name.endsWith(' (hello@acme.example)')).toBe(true);
  });
});

describe('what a plugin argument names', () => {
  const accounts = [
    { id: 'a1', name: 'Acme LinkedIn', handle: '@acme' },
    { id: 'a2', name: 'acme', handle: '@sam' },
    { id: 'a3', name: "Sam's LinkedIn", handle: 'sam@acme.example' },
  ];

  it('is a name in any case first, then a handle with @ optional, then an id', () => {
    expect(accountsNamed(accounts, '  acme linkedin ').map((account) => account.id)).toEqual(['a1']);
    expect(accountsNamed(accounts, 'ACME').map((account) => account.id)).toEqual(['a2']);
    expect(accountsNamed(accounts, 'sam').map((account) => account.id)).toEqual(['a2']);
    expect(accountsNamed(accounts, 'SAM@acme.example').map((account) => account.id)).toEqual(['a3']);
    expect(accountsNamed(accounts, 'a3').map((account) => account.id)).toEqual(['a3']);
    expect(accountsNamed(accounts, 'Dana')).toEqual([]);
    expect(accountsNamed(accounts, ' ')).toEqual([]);
  });

  it('quotes names for an agent to copy', () => {
    expect(quotedNames(accounts.slice(0, 2))).toBe('"Acme LinkedIn", "acme"');
  });
});
