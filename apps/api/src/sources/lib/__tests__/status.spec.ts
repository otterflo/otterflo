import { describe, expect, it } from 'vitest';
import type { RunnerCheck } from '../source-types.js';
import { statusFrom } from '../status.js';

const readOnly: RunnerCheck = {
  serverVersion: '18.1',
  user: 'otterflo_reader',
  transactionReadOnly: true,
  superuser: false,
  replication: false,
  bypassRls: false,
  createDb: false,
  createRole: false,
  writable: { count: 0, tables: [] },
  create: { database: false, schemas: [] },
  roles: [
    { role: 'otterflo_default', exists: true, superuser: false, canSet: true, writable: { count: 0, tables: [] }, schema: { exists: true, views: 6, comment: 'otterflo:abc' } },
  ],
};

const checker = { enforcement: 'checker' as const, roles: [], fingerprint: null, tables: 6 };
const database = { enforcement: 'database' as const, roles: ['otterflo_default'], fingerprint: 'abc', tables: 6 };

describe('a source status from its connection test', () => {
  it('is ready for a role that can only read', () => {
    expect(statusFrom(readOnly, checker)).toEqual({
      status: 'ready',
      message: 'Connected as otterflo_reader, read-only.',
      problems: [],
      warnings: [],
      serverVersion: '18.1',
      tables: 6,
    });
    expect(statusFrom(readOnly, database).status).toBe('ready');
  });

  it('refuses a superuser, a replication role, or transactions that are not read-only', () => {
    expect(statusFrom({ ...readOnly, superuser: true }, checker).status).toBe('refused');
    expect(statusFrom({ ...readOnly, replication: true }, checker).status).toBe('refused');
    expect(statusFrom({ ...readOnly, transactionReadOnly: false }, checker).status).toBe('refused');
  });

  it('warns about a login that can write, since every query still runs read-only', () => {
    const writer = statusFrom({ ...readOnly, writable: { count: 5, tables: ['public.a', 'public.b', 'public.c', 'public.d', 'public.e'] } }, checker);
    expect(writer).toMatchObject({ status: 'warning', message: 'This login can write. Every query still runs read-only.', problems: [] });
    // It comes before the create warnings, and a superuser that can write is still refused.
    const creator = statusFrom({ ...readOnly, writable: { count: 1, tables: ['public.a'] }, createRole: true }, checker);
    expect(creator.warnings).toEqual(['This login can write. Every query still runs read-only.', 'otterflo_reader can create roles.']);
    expect(statusFrom({ ...readOnly, writable: { count: 1, tables: ['public.a'] }, superuser: true }, checker).status).toBe('refused');
  });

  it('warns about a role that can create', () => {
    const creator = statusFrom({ ...readOnly, create: { database: false, schemas: ['public'] }, createRole: true }, checker);
    expect(creator.status).toBe('warning');
    expect(creator.warnings).toEqual(['otterflo_reader can create tables in public.', 'otterflo_reader can create roles.']);
  });

  it('checks each audience role under database roles', () => {
    const role = readOnly.roles[0]!;
    expect(statusFrom({ ...readOnly, roles: [] }, database).problems).toEqual(["The role otterflo_default doesn't exist. Run the setup script."]);
    expect(statusFrom({ ...readOnly, roles: [{ ...role, canSet: false }] }, database).status).toBe('refused');
    const writes = statusFrom({ ...readOnly, roles: [{ ...role, writable: { count: 1, tables: ['public.accounts'] } }] }, database);
    expect(writes).toMatchObject({ status: 'warning', message: 'The role otterflo_default can write. Every query still runs read-only.' });
    expect(statusFrom({ ...readOnly, roles: [{ ...role, schema: { exists: true, views: 0, comment: null } }] }, database).status).toBe('refused');
    const stale = statusFrom({ ...readOnly, roles: [{ ...role, schema: { ...role.schema, comment: 'otterflo:old' } }] }, database);
    expect(stale.status).toBe('warning');
    expect(stale.message).toBe('The views in otterflo_default are out of date. Run the setup script again.');
  });
});
