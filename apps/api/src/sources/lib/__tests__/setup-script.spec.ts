import { describe, expect, it } from 'vitest';
import { maskSql, quoteIdent, rulesFingerprint, type SetupInput, setupScript } from '../setup-script.js';
import type { SourceRules } from '../source-types.js';

const rules: SourceRules = {
  public: {
    contacts: {
      id: { default: 'visible', audiences: { a1: 'visible' } },
      email: { default: 'hidden', audiences: { a1: 'masked' }, mask: 'email' },
      ssn: { default: 'hidden', audiences: { a1: 'hidden' } },
    },
    'Odd "Table"': { x: { default: 'hidden', audiences: { a1: 'visible' } } },
  },
};

const input = (over: Partial<SetupInput> = {}): SetupInput => ({
  sourceName: 'Larkspur demo',
  loginRole: 'otterflo_reader',
  schema: 'public',
  catalog: {
    truncated: false,
    tables: [
      { schema: 'public', name: 'contacts', kind: 'table', rows: 0, columns: ['id', 'email', 'ssn'].map((name) => ({ name, type: 'text', nullable: true, primaryKey: false })) },
      { schema: 'public', name: 'Odd "Table"', kind: 'table', rows: 0, columns: [{ name: 'x', type: 'text', nullable: true, primaryKey: false }] },
      { schema: 'other', name: 'elsewhere', kind: 'table', rows: 0, columns: [{ name: 'x', type: 'text', nullable: true, primaryKey: false }] },
    ],
  },
  rules,
  audiences: [
    { id: null, name: 'Default', dbRole: 'otterflo_default' },
    { id: 'a1', name: 'Finance', dbRole: 'otterflo_finance' },
  ],
  ...over,
});

describe('the database setup script (masking layer (a))', () => {
  it('makes a read-only login role, and a role and schema of views for each audience', () => {
    const script = setupScript(input(), new Date('2026-11-23T00:00:00Z'));
    expect(script).toContain('CREATE ROLE "otterflo_reader" LOGIN NOINHERIT');
    expect(script).toContain('ALTER ROLE "otterflo_reader" SET default_transaction_read_only = on;');
    expect(script).toContain('GRANT "otterflo_finance" TO "otterflo_reader" WITH INHERIT FALSE, SET TRUE;');
    expect(script).toContain('GRANT USAGE ON SCHEMA "otterflo_finance" TO "otterflo_finance";');
    // Visible columns as they are, masked ones through the mask, hidden ones left out.
    expect(script).toContain(
      `CREATE VIEW "otterflo_finance"."contacts" WITH (security_barrier) AS SELECT "id", ${maskSql('email', 'email')} AS "email" FROM "public"."contacts";`,
    );
    expect(script).toContain('CREATE VIEW "otterflo_default"."contacts" WITH (security_barrier) AS SELECT "id" FROM "public"."contacts";');
    expect(script).not.toMatch(/"ssn"/);
    // A table with no column to see gets no view; other schemas get none.
    expect(script).not.toContain('"otterflo_default"."Odd ""Table"""');
    expect(script).toContain('"otterflo_finance"."Odd ""Table"""');
    expect(script).not.toContain('elsewhere');
    expect(script).toContain(`COMMENT ON SCHEMA "otterflo_finance" IS 'otterflo:${rulesFingerprint(input())}';`);
    expect(script.trim().startsWith('-- Otterflo')).toBe(true);
    expect(script.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('changes its fingerprint when what a view shows changes, and only then', () => {
    const base = rulesFingerprint(input());
    expect(rulesFingerprint(input({ sourceName: 'Renamed' }))).toBe(base);
    const masked = structuredClone(rules);
    masked.public!.contacts!.id!.audiences = { a1: 'masked' };
    expect(rulesFingerprint(input({ rules: masked }))).not.toBe(base);
    const otherMask = structuredClone(rules);
    otherMask.public!.contacts!.email!.mask = 'full';
    expect(rulesFingerprint(input({ rules: otherMask }))).not.toBe(base);
  });

  it('quotes every name it writes', () => {
    expect(quoteIdent('Odd "Table"')).toBe('"Odd ""Table"""');
    const script = setupScript(input({ sourceName: "Bobby'); DROP TABLE x; --\nmore", loginRole: 'we"ird' }));
    expect(script).toContain(`rolname = 'we"ird'`);
    expect(script).toContain('CREATE ROLE "we""ird"');
    expect(script.split('\n')[0]).toBe("-- Otterflo: database roles and masked views for the source Bobby'); DROP TABLE x; -- more.");
  });

  it('masks in SQL as the runner does', () => {
    expect(maskSql('email', 'full')).toBe(`CASE WHEN "email" IS NULL THEN NULL ELSE '•••' END`);
    expect(maskSql('phone', 'phone')).toContain(`'•••' || right(regexp_replace("phone"::text, '[^0-9]', '', 'g'), 2)`);
    expect(maskSql('card', 'card')).toContain(`'•••• ' || right(`);
    expect(maskSql('name', 'name')).toContain(`WHEN left("name"::text, 1) IN ('', '•') THEN '•••'`);
  });
});
