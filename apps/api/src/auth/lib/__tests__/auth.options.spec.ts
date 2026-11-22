import { getAuthTables } from 'better-auth/db';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { apiKeyFromHeaders } from '../api-key-header.js';
import { AUTH_TABLES, buildAuthOptions } from '../auth.options.js';

const options = buildAuthOptions({
  env: parseEnv({
    API_PUBLIC_URL: 'http://localhost:4302',
    WEB_URL: 'http://localhost:4301',
    DATABASE_URL: 'postgres://user:pass@localhost:1/none',
    REDIS_URL: 'redis://localhost:1',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    STORAGE_INTERNAL_URL: 'http://localhost:4303',
    STORAGE_PUBLIC_URL: 'http://localhost:4303',
    STORAGE_SERVICE_TOKEN: 't',
  }),
  pool: new pg.Pool({ connectionString: 'postgres://user:pass@localhost:1/none', max: 1 }),
  mailer: { sendVerifyEmail: async () => {}, sendResetPassword: async () => {}, sendInvitation: async () => {} },
});

describe('Better Auth schema', () => {
  // Columns are snake_case (SnakeNamingStrategy). An unmapped camelCase field would make
  // Better Auth write to a column the migrations never created.
  it('maps every field to a snake_case column', () => {
    const camelCase: string[] = [];
    for (const [model, table] of Object.entries(getAuthTables(options))) {
      for (const [field, attribute] of Object.entries(table.fields)) {
        const column = (attribute as { fieldName?: string }).fieldName ?? field;
        if (/[A-Z]/.test(column)) camelCase.push(`${model}.${field} -> ${column}`);
      }
    }
    expect(camelCase).toEqual([]);
  });

  it('uses the tables the migrations create', () => {
    const tables = Object.values(getAuthTables(options)).map((table) => table.modelName);
    expect(tables.sort()).toEqual(Object.values(AUTH_TABLES).sort());
  });
});

describe('apiKeyFromHeaders', () => {
  it('finds ofk_ keys in Authorization or X-API-Key, and nothing else', () => {
    expect(apiKeyFromHeaders({ authorization: 'Bearer ofk_abc' })).toBe('ofk_abc');
    expect(apiKeyFromHeaders(new Headers({ authorization: 'bearer   ofk_abc ' }))).toBe('ofk_abc');
    expect(apiKeyFromHeaders({ 'x-api-key': 'ofk_xyz' })).toBe('ofk_xyz');
    expect(apiKeyFromHeaders({ authorization: 'Bearer eyJhbGciOi.session' })).toBeNull();
    expect(apiKeyFromHeaders({ authorization: 'Basic b2ZrX2FiYw==' })).toBeNull();
    expect(apiKeyFromHeaders({})).toBeNull();
  });
});
