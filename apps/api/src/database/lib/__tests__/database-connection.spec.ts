import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IAM_TOKEN_REUSE_MS, iamAuthFromEnvironment, iamAuthOf, pgConnection, reusedTokens, type TokenSigner } from '../database-connection.js';

const IAM = { region: 'us-east-2' };
const HOST = 'otterflo.cluster-abc123.us-east-2.rds.amazonaws.com';

/** A signer that counts its tokens and says what it signed for. */
function fakeSigner() {
  const signed: Array<{ host: string; port: number; user: string; region: string }> = [];
  let n = 0;
  const signer: TokenSigner = (target) => {
    signed.push(target);
    return async () => `token-${++n}`;
  };
  return { signer, signed };
}

describe('IAM database auth settings', () => {
  it('is off unless DATABASE_IAM_AUTH is on, and takes the region from DATABASE_IAM_REGION, then AWS_REGION', () => {
    expect(iamAuthOf({ DATABASE_IAM_AUTH: false, AWS_REGION: 'us-east-2' })).toBeNull();
    expect(iamAuthOf({ DATABASE_IAM_AUTH: true, DATABASE_IAM_REGION: 'us-west-2', AWS_REGION: 'us-east-2' })).toEqual({ region: 'us-west-2' });
    expect(iamAuthOf({ DATABASE_IAM_AUTH: true, AWS_DEFAULT_REGION: 'eu-west-1' })).toEqual({ region: 'eu-west-1' });
    expect(() => iamAuthOf({ DATABASE_IAM_AUTH: true })).toThrow('IAM database auth needs a region');
  });

  it('reads the same settings from a raw environment, for the migrations CLI', () => {
    expect(iamAuthFromEnvironment({})).toBeNull();
    expect(iamAuthFromEnvironment({ DATABASE_IAM_AUTH: 'TRUE', AWS_REGION: 'us-east-2' })).toEqual({ region: 'us-east-2' });
    expect(iamAuthFromEnvironment({ DATABASE_IAM_AUTH: 'false', AWS_REGION: 'us-east-2' })).toBeNull();
    expect(() => iamAuthFromEnvironment({ DATABASE_IAM_AUTH: 'yes' })).toThrow('DATABASE_IAM_AUTH must be true or false');
  });
});

describe('a connection', () => {
  it('is DATABASE_URL as it is without IAM', () => {
    expect(pgConnection('postgres://otterflo:secret@localhost:5432/otterflo', null)).toEqual({ connectionString: 'postgres://otterflo:secret@localhost:5432/otterflo' });
  });

  it("with IAM, is the server's fields, TLS that checks the server, and a token signed for its user", async () => {
    const { signer, signed } = fakeSigner();
    const connection = pgConnection(`postgres://otterflo@${HOST}:5432/otterflo`, IAM, signer);
    expect(connection).toEqual({ host: HOST, port: 5432, user: 'otterflo', database: 'otterflo', ssl: { rejectUnauthorized: true }, password: expect.any(Function) });
    if ('connectionString' in connection) throw new Error('expected fields');
    expect(await connection.password()).toBe('token-1');
    expect(signed).toEqual([{ host: HOST, port: 5432, user: 'otterflo', region: 'us-east-2' }]);
  });

  it('defaults the port and the database, and reads the certificate bundle from sslrootcert', () => {
    const dir = mkdtempSync(join(tmpdir(), 'otterflo-rds-'));
    const bundle = join(dir, 'global-bundle.pem');
    writeFileSync(bundle, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
    const connection = pgConnection(`postgresql://otterflo_cloud@${HOST}/?sslmode=verify-full&sslrootcert=${encodeURIComponent(bundle)}`, IAM, fakeSigner().signer);
    expect(connection).toMatchObject({ port: 5432, database: 'otterflo_cloud', ssl: { rejectUnauthorized: true, ca: expect.stringContaining('BEGIN CERTIFICATE') } });
    const ca = pgConnection(`postgres://otterflo@${HOST}/otterflo?sslmode=verify-ca`, IAM, fakeSigner().signer) as { ssl: { checkServerIdentity?: () => undefined } };
    expect(ca.ssl.checkServerIdentity?.()).toBeUndefined();
  });

  it('refuses what would send a token unchecked or ignore a setting, without repeating the URL', () => {
    const signer = fakeSigner().signer;
    const refusals: Array<[string, string]> = [
      [`postgres://otterflo:hunter2-secret@${HOST}/otterflo`, 'leave the password out'],
      [`postgres://${HOST}/otterflo`, 'names no user'],
      [`postgres://otterflo@${HOST}/otterflo?sslmode=require`, 'sslmode=verify-full or verify-ca, not require'],
      [`postgres://otterflo@${HOST}/otterflo?sslmode=disable`, 'not disable'],
      [`postgres://otterflo@${HOST}/otterflo?application_name=x`, 'not application_name'],
      [`postgres://otterflo@${HOST}/otterflo?sslrootcert=/nowhere/bundle.pem`, "sslrootcert can't be read (ENOENT)"],
      ['mysql://otterflo@db/otterflo', 'not a postgres:// URL'],
      ['not a url', 'not a postgres:// URL'],
    ];
    for (const [url, message] of refusals) {
      let error: Error | null = null;
      try {
        pgConnection(url, IAM, signer);
      } catch (thrown) {
        error = thrown as Error;
      }
      expect(error?.message, url).toContain(message);
      expect(error?.message).not.toContain('hunter2-secret');
      expect(error?.message).not.toContain(HOST);
    }
  });
});

describe('tokens', () => {
  it('reuses a token for IAM_TOKEN_REUSE_MS of its 15 minutes, then signs a new one', async () => {
    let now = 1_000_000;
    let n = 0;
    const password = reusedTokens(async () => `token-${++n}`, () => now);
    expect(await password()).toBe('token-1');
    now += IAM_TOKEN_REUSE_MS - 1;
    expect(await password()).toBe('token-1');
    now += 1;
    expect(await password()).toBe('token-2');
    expect(IAM_TOKEN_REUSE_MS).toBeLessThan(15 * 60_000);
  });

  it('signs once for connections that ask at once, and again after a failed signing', async () => {
    let n = 0;
    let fail = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const password = reusedTokens(async () => {
      await gate;
      n++;
      if (fail) throw new Error('no credentials');
      return `token-${n}`;
    });
    const both = Promise.allSettled([password(), password()]);
    release();
    const [first, second] = await both;
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('rejected');
    expect(n).toBe(1);
    fail = false;
    expect(await password()).toBe('token-2');
  });
});
