// The encryption keyring end to end (docs/self-hosting/encryption-keys.md): values sealed with
// BETTER_AUTH_SECRET before the keyring still open with it, `keys reseal` moves them onto key a,
// then onto b once b is added, and after that a keyring of b alone opens everything. Storage tokens
// keep their signing key's kid, and owner tags made before they were kept keep their value.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ownerTag } from '../src/cloud/lib/cloud-wire.js';
import { Keyring } from '../src/encryption/lib/keyring.js';
import { runKeysCommand } from '../src/encryption/lib/keys-command.js';
import { resealAll, SEALED_COLUMNS } from '../src/encryption/lib/reseal.js';
import { OwnerTagsService } from '../src/plugins/services/owner-tags.service.js';
import { SecretsService } from '../src/secrets/services/secrets.service.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const AUTH_SECRET = 'e2e-secret-e2e-secret-e2e-secret-e2e-secret';
const A = `a:${Buffer.alloc(32, 0xa1).toString('base64')}`;
const B = `b:${Buffer.alloc(32, 0xb2).toString('base64')}`;
const FIRST = 'sk_test_51AcmeSealedBeforeTheKeyring00';
const SECOND = 'sk_test_51AcmeSealedWithKeyA1111111111';

/** A free port, so every restart listens where the people's browsers (and cookies) point. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

describe('encryption keys (e2e)', () => {
  let t: TestApp | null = null;
  let port = 0;

  /** The API with ENCRYPTION_KEYS set to `keys` (unset: none). */
  const start = async (keys: string | null) => {
    await t?.close();
    if (keys === null) delete process.env.ENCRYPTION_KEYS;
    else process.env.ENCRYPTION_KEYS = keys;
    port ||= await freePort();
    t = await startTestApp({ port });
    return t;
  };
  const query = (sql: string, params?: unknown[]) => t!.db.query(sql, params).then((r) => r.rows as Array<Record<string, unknown>>);
  const sealedSecrets = async (ws: string) =>
    (await query(`SELECT "id", "name", "value_sealed" FROM "secrets" WHERE "workspace_id" = $1 ORDER BY "name"`, [ws])) as Array<{ id: string; name: string; value_sealed: string }>;
  const opened = async (ws: string) => {
    const secrets = t!.app.get(SecretsService);
    return (await sealedSecrets(ws)).map((row) => secrets.open({ id: row.id, valueSealed: row.value_sealed }));
  };
  /**
   * The suites share one database, and the ones after this run with no keyring: what this suite reseals (every suite's
   * rows, not only its own) goes back as it was, and what it sealed with its keys goes, so none of them finds a value it
   * can't open.
   */
  const snapshot = async () => {
    const rows: Array<{ table: string; column: string; id: string; value: string }> = [];
    for (const { table, column } of SEALED_COLUMNS) {
      for (const row of await query(`SELECT "id"::text AS "id", "${column}" AS "value" FROM "${table}" WHERE "${column}" IS NOT NULL`)) {
        rows.push({ table, column, id: row.id as string, value: row.value as string });
      }
    }
    return rows;
  };
  const restore = async (rows: Awaited<ReturnType<typeof snapshot>>, ws: string) => {
    for (const { table, column, id, value } of rows) await query(`UPDATE "${table}" SET "${column}" = $1 WHERE "id"::text = $2`, [value, id]);
    await query(`DELETE FROM "workspaces" WHERE "id" = $1`, [ws]);
    await query(`DELETE FROM "signing_key" WHERE "private_key" LIKE 'v2.%'`);
  };
  const kidOfJwks = async () => ((await t!.browser().get('/.well-known/jwks.json').expect(200)).body as { keys: Array<{ kid: string }> }).keys.map((k) => k.kid);

  afterEach(async () => {
    await t?.close();
    t = null;
    delete process.env.ENCRYPTION_KEYS;
  });

  it('opens what BETTER_AUTH_SECRET sealed, reseals it onto a, then onto b, and b alone opens it all', async () => {
    // Before the keyring: sealed the old way.
    await start(null);
    const alex = await t!.signUp('Alex Morgan');
    const sam = await t!.signUp('Sam Taylor');
    const ws = (await t!.createWorkspace(alex.agent, 'Acme')).id;
    await alex.agent.post(`/v1/workspaces/${ws}/secrets`).send({ name: 'STRIPE_FIRST', value: FIRST, scope: { kind: 'workspace' }, uses: ['chats'] }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    const jwks = await kidOfJwks();
    expect((await sealedSecrets(ws)).map((r) => r.value_sealed.split('.')[0])).toEqual(['v1']);
    // Alex connected an account before owner tags were kept: Otterflo Cloud knows it by the old tag.
    await query(`INSERT INTO "plugin_accounts" ("id", "workspace_id", "provider", "via", "owner_kind", "owner_user_id", "handle", "name") VALUES ($1, $2, 'gmail', 'cloud', 'person', $3, 'alex@acme.example', 'Alex''s Gmail')`, [
      randomUUID(),
      ws,
      alex.userId,
    ]);

    const before = await snapshot();
    try {
    // Key a: the old values still open, new ones are sealed with a, and the old owner tag is stored as it was.
    await start(A);
    expect(await opened(ws)).toEqual([FIRST]);
    await alex.agent.post(`/v1/workspaces/${ws}/secrets`).send({ name: 'STRIPE_SECOND', value: SECOND, scope: { kind: 'workspace' }, uses: ['chats'] }).expect(201);
    expect((await sealedSecrets(ws)).map((r) => (r.value_sealed.startsWith('v2.') ? r.value_sealed.split('.')[1] : r.value_sealed.split('.')[0]))).toEqual(['v1', 'a']);
    const tags = t!.app.get(OwnerTagsService);
    const legacy = ownerTag(AUTH_SECRET, ws, { kind: 'person', userId: alex.userId });
    expect(await tags.tag(ws, 'person', alex.userId)).toBe(legacy);
    const samTag = await tags.tag(ws, 'person', sam.userId);
    expect(samTag).toMatch(/^person:[A-Za-z0-9_-]{32}$/);
    expect(samTag).not.toBe(ownerTag(AUTH_SECRET, ws, { kind: 'person', userId: sam.userId }));
    expect(await tags.tag(ws, 'person', sam.userId)).toBe(samTag);
    expect(await tags.tag(ws, 'workspace', null)).toBe('workspace');

    const first = await resealAll(query, t!.app.get(Keyring));
    // Every suite's values are in this database: nothing is left unreadable, and this workspace's moved to a.
    expect(first.columns.reduce((n, c) => n + c.unreadable, 0)).toBe(0);
    expect(first.columns.find((c) => c.table === 'secrets')!.resealed).toBeGreaterThanOrEqual(1);
    expect(first.columns.find((c) => c.table === 'signing_key')!.resealed).toBeGreaterThanOrEqual(1);
    expect((await sealedSecrets(ws)).every((r) => r.value_sealed.startsWith('v2.a.'))).toBe(true);
    // A second run has nothing left to do.
    const again = await resealAll(query, t!.app.get(Keyring));
    expect(again.columns.reduce((n, c) => n + c.resealed, 0)).toBe(0);

    // b added in front of a: both open, reseal moves everything to b.
    await start(`${B},${A}`);
    expect(await opened(ws)).toEqual([FIRST, SECOND]);
    const out = await runKeysCommand({ kind: 'reseal', batchSize: 1 }, query, t!.app.get(Keyring));
    expect(out.code).toBe(0);
    expect(out.lines.at(-1)).toMatch(/^Resealed \d+ values onto b\.$/);
    const status = await runKeysCommand({ kind: 'status' }, query, t!.app.get(Keyring));
    expect(status.lines.find((line) => line.startsWith('secrets.value_sealed:'))).toMatch(/^secrets\.value_sealed: \d+ b$/);

    // b alone: everything opens, and storage tokens still verify against the same kid.
    await start(B);
    expect(await opened(ws)).toEqual([FIRST, SECOND]);
    expect(await kidOfJwks()).toEqual(jwks);
    await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    expect(await t!.app.get(OwnerTagsService).tag(ws, 'person', alex.userId)).toBe(legacy);
    // Without a (and its values resealed off it), nothing sealed with a is left behind.
    expect((await sealedSecrets(ws)).every((r) => r.value_sealed.startsWith('v2.b.'))).toBe(true);
    } finally {
      await restore(before, ws);
    }
  });
});
