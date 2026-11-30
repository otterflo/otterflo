import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { allowedEntry, inviteOnlyMessage, SignupGate, type SignupGateSettings, type StartLookups } from '../signup-gate.js';

const settings = (over: Partial<SignupGateSettings> = {}): SignupGateSettings => ({
  mode: 'invite',
  emails: ['alex@acme.example'],
  domains: ['@salesrevv.example'],
  serverAdmins: ['dana@otterflo.example'],
  waitlistUrl: 'https://otterflo.example/waitlist/',
  ...over,
});

/** A pool that answers the allowlist's one query, and counts its calls. */
function fakePool(rows: Array<{ kind: 'email' | 'domain'; value: string }> | Error) {
  const calls: string[] = [];
  const pool = {
    query: async (sql: string) => {
      calls.push(sql);
      if (rows instanceof Error) throw rows;
      return { rows };
    },
  } as unknown as Pool;
  return { pool, calls };
}

const lookups = (over: Partial<Record<'invited' | 'anyUser' | 'hasAccount', boolean>> = {}): StartLookups & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    invited: async (email) => (asked.push(`invited:${email}`), over.invited ?? false),
    anyUser: async () => (asked.push('anyUser'), over.anyUser ?? true),
    hasAccount: async (email) => (asked.push(`hasAccount:${email}`), over.hasAccount ?? false),
  };
};

describe('allowlist entries', () => {
  it('takes an email address or a domain, in any case, and nothing else', () => {
    expect(allowedEntry(' Alex@Acme.Example ')).toEqual({ kind: 'email', value: 'alex@acme.example' });
    expect(allowedEntry('acme.example')).toEqual({ kind: 'domain', value: 'acme.example' });
    expect(allowedEntry('@Acme.Example')).toEqual({ kind: 'domain', value: 'acme.example' });
    expect(allowedEntry('sub.team.acme.example')).toEqual({ kind: 'domain', value: 'sub.team.acme.example' });
    for (const bad of ['acme', 'alex@', '@', 'alex@acme', 'two words.example', '-acme.example', 'a'.repeat(255)]) expect(allowedEntry(bad)).toBeNull();
  });
});

describe('the invite-only message', () => {
  it('names the waitlist as people read it, or says to ask for an invitation', () => {
    expect(inviteOnlyMessage('https://otterflo.example/waitlist/')).toBe('Otterflo is invite-only for now. Join the waitlist at otterflo.example/waitlist.');
    expect(inviteOnlyMessage(null)).toBe('Signing up here needs an invitation. Ask someone who uses this server to invite you.');
  });
});

describe('the sign-up gate', () => {
  it('lets anyone through in open mode, reading nothing', async () => {
    const { pool, calls } = fakePool([]);
    const gate = new SignupGate(settings({ mode: 'open' }), pool);
    await gate.start();
    const asked = lookups();
    expect(await gate.allows('stranger@elsewhere.example', asked)).toBe(true);
    expect(await gate.mayStart('stranger@elsewhere.example', asked)).toBe(true);
    expect(calls).toEqual([]);
    expect(asked.asked).toEqual([]);
    gate.stop();
  });

  it('lets listed addresses, listed domains and server admins sign up without a lookup', async () => {
    const gate = new SignupGate(settings(), fakePool([]).pool);
    const asked = lookups();
    expect(await gate.allows('ALEX@acme.example', asked)).toBe(true);
    expect(await gate.allows('sam@salesrevv.example', asked)).toBe(true);
    expect(await gate.allows('dana@otterflo.example', asked)).toBe(true);
    expect(asked.asked).toEqual([]);
    // A subdomain is another domain.
    expect(gate.listed('sam@eu.salesrevv.example')).toBe(false);
    expect(gate.listed('sam@acme.example')).toBe(false);
  });

  it('reads the list server admins keep, and keeps the last one read when a read fails', async () => {
    let rows: Array<{ kind: 'email' | 'domain'; value: string }> | Error = [
      { kind: 'email', value: 'sam@other.example' },
      { kind: 'domain', value: 'kept.example' },
    ];
    const pool = { query: async () => (rows instanceof Error ? Promise.reject(rows) : { rows }) } as unknown as Pool;
    const warnings: string[] = [];
    const gate = new SignupGate(settings(), pool, (message) => warnings.push(message));
    expect(gate.listed('sam@other.example')).toBe(false);
    await gate.refresh();
    expect(gate.listed('sam@other.example')).toBe(true);
    expect(gate.listed('anyone@kept.example')).toBe(true);
    rows = new Error('relation "signup_allowlist" does not exist');
    await gate.refresh();
    expect(gate.listed('anyone@kept.example')).toBe(true);
    expect(warnings).toHaveLength(1);
    rows = [];
    await gate.refresh();
    expect(gate.listed('anyone@kept.example')).toBe(false);
  });

  it('lets a pending invitation through, and refuses everyone else', async () => {
    const gate = new SignupGate(settings(), fakePool([]).pool);
    expect(await gate.allows('sam@elsewhere.example', lookups({ invited: true }))).toBe(true);
    const asked = lookups();
    expect(await gate.allows(' Sam@Elsewhere.example', asked)).toBe(false);
    expect(asked.asked).toEqual(['invited:sam@elsewhere.example']);
  });

  it('lets the first person on an empty server in only when no server admin is named', async () => {
    const open = new SignupGate(settings({ serverAdmins: [] }), fakePool([]).pool);
    expect(await open.allows('first@elsewhere.example', lookups({ anyUser: false }))).toBe(true);
    expect(await open.allows('second@elsewhere.example', lookups({ anyUser: true }))).toBe(false);
    const named = new SignupGate(settings(), fakePool([]).pool);
    expect(await named.allows('first@elsewhere.example', lookups({ anyUser: false }))).toBe(false);
  });

  it('lets someone with an account start: they sign in, never up', async () => {
    const gate = new SignupGate(settings(), fakePool([]).pool);
    expect(await gate.mayStart('sam@elsewhere.example', lookups({ hasAccount: true }))).toBe(true);
    expect(await gate.mayStart('sam@elsewhere.example', lookups())).toBe(false);
    expect(gate.message).toBe('Otterflo is invite-only for now. Join the waitlist at otterflo.example/waitlist.');
  });
});
