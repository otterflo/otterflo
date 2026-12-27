// Recommended rules, bulk rules, the column search and new columns (contracts/data-sources.md,
// "Name rules" to "New columns"): an admin applies rules by column name after a dry run, sets a
// whole table or schema per audience, finds columns across tables, and columns that appear later
// follow the name rules (or stay hidden, per database) with an Inbox item for owners and admins.
// The test plays the runner's source worker: it answers connection tests and introspections with
// the tables each source has at the time. No database is queried.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript shared with the dev helper.
import { demo } from '../../../.docker/demo-db/demo-source.mjs';
import { deriveSourceKey, open, replyAad, requestAad, seal } from '../src/sources/lib/envelope.js';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';
import { savedMeanwhile } from './setup/two-saves.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Tables = Record<string, string[]>;

/** A connection test that passes: a read-only login. */
const runnerCheck = {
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
  roles: [],
};

const TYPES: Record<string, string> = { id: 'int8', price_cents: 'int8', amount_cents: 'int8', session_count: 'int4', login_count: 'int4', created_at: 'timestamptz' };

/** The introspection of `public` with these tables and columns, in this order. */
const catalogOf = (tables: Tables) => ({
  truncated: false,
  tables: Object.entries(tables).map(([name, columns]) => ({
    schema: 'public',
    name,
    kind: 'table',
    rows: 10,
    columns: columns.map((column) => ({ name: column, type: TYPES[column] ?? 'text', nullable: column !== 'id', primaryKey: column === 'id' })),
  })),
});

/** Plays the runner's source worker: each source's tables are what `tables` holds for it then, by its id or its database's name. */
function sourceWorker(redis: Redis) {
  const key = deriveSourceKey(AGENTS_TOKEN);
  const reader = redis.duplicate();
  const tables = new Map<string, Tables>();
  let running = true;
  const loop = (async () => {
    const tail = (await reader.xrevrange('otterflo:source-requests', '+', '-', 'COUNT', 1)) as Array<[string, string[]]>;
    let last = tail[0]?.[0] ?? '0-0';
    while (running) {
      const read = (await reader.xread('BLOCK', 300, 'STREAMS', 'otterflo:source-requests', last).catch(() => null)) as Array<[string, Array<[string, string[]]>]> | null;
      for (const [, entries] of read ?? []) {
        for (const [entryId, fields] of entries) {
          last = entryId;
          const id = fields[fields.indexOf('id') + 1]!;
          const opened = open(key, requestAad(id), fields[fields.indexOf('sealed') + 1]!);
          if (!opened) continue;
          const request = JSON.parse(opened.toString('utf8')) as Json;
          const result = request.op === 'test' ? runnerCheck : request.op === 'introspect' ? catalogOf(tables.get(request.source.id) ?? tables.get(request.source.connection?.database) ?? {}) : null;
          if (!result) continue;
          await redis.rpush(`otterflo:source-replies:${id}`, seal(key, replyAad(id), Buffer.from(JSON.stringify({ ok: true, result }), 'utf8')));
          await redis.expire(`otterflo:source-replies:${id}`, 60);
        }
      }
    }
  })();
  return {
    tables,
    stop: async () => {
      running = false;
      await loop.catch(() => undefined);
      reader.disconnect();
    },
  };
}

const CONTACTS = ['id', 'first_name', 'email', 'phone', 'password_hash', 'session_token', 'session_count', 'tokenizer_version', 'created_at'];
const START: Tables = {
  contacts: CONTACTS,
  products: ['id', 'name', 'price_cents'],
  accounts: ['id', 'name', 'tax_id'],
};

describe('recommended rules, bulk rules and new columns (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner, in Customer data and Customer success: the Support audience. */
  let alex: Person;
  /** Admin in no team: the default audience, sees the Inbox. */
  let jamie: Person;
  /** Customer data and Customer success: Support. */
  let sam: Person;
  /** Customer data only: the default audience. */
  let dana: Person;
  let data: Json;
  let support: string;
  let sourceId: string;
  let worker: ReturnType<typeof sourceWorker>;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const team = async (name: string, color: string, members: Person[]) => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    for (const member of members) await alex.agent.post(`/v1/workspaces/${ws}/teams/${created.id}/members`).send({ userId: member.userId }).expect(204);
    return created;
  };
  const connect = async (name: string, tables: Tables, extra: Json = {}) => {
    const created = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name, kind: 'postgres', teamId: data.id, connection: { host: 'db.acme.example', database: 'crm', user: 'otterflo_reader', password: 'local-only-password' }, ...extra })
      .expect(201);
    worker.tables.set(created.body.id, tables);
    return created.body as Json;
  };
  const test = (id: string) => alex.agent.post(`/v1/plugins/databases/${id}/test`).expect(200);
  const rules = async (id: string = sourceId) => (await alex.agent.get(`/v1/plugins/databases/${id}/rules`).expect(200)).body as Json;
  const column = (view: Json, table: string, name: string) => view.tables.find((t: Json) => t.name === table).columns.find((c: Json) => c.name === name) as Json;
  /** A column's levels: [Support, default, mask]. */
  const levels = (view: Json, table: string, name: string) => {
    const found = column(view, table, name);
    return [found.audiences[support], found.default, found.mask];
  };
  const recommended = (body: Json, id: string = sourceId) => alex.agent.post(`/v1/plugins/databases/${id}/rules/recommended`).send(body);
  const bulk = (body: Json, id: string = sourceId) => alex.agent.post(`/v1/plugins/databases/${id}/rules/bulk`).send(body);
  const search = (query: string, person: Person = alex, id: string = sourceId) => person.agent.get(`/v1/plugins/databases/${id}/rules/columns?${query}`);
  const inbox = async (person: Person, status = 'all') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/new-columns?status=${status}`).expect(200)).body as Json[];

  beforeAll(async () => {
    t = await startTestApp();
    worker = sourceWorker(t.redis);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    jamie = await join(await t.signUp('Jamie Fox'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    data = await team('Customer data', 'indigo', [sam, dana]);
    const success = await team('Customer success', 'orange', [sam]);

    const created = await connect('Larkspur', START);
    sourceId = created.id;
    expect(created.newColumns).toBe('recommended');
    const audiences = (await alex.agent.put(`/v1/plugins/databases/${sourceId}/audiences`).send({ audiences: [{ name: 'Support', teamIds: [success.id] }] }).expect(200)).body as Json[];
    support = audiences[0]!.id;
    expect((await test(sourceId)).body.check).toMatchObject({ status: 'ready', tables: 3 });
  });

  afterAll(async () => {
    await worker?.stop();
    await t?.close();
  });

  it("leaves a new database's columns unset on its first test, with the name rules' suggestions", async () => {
    const view = await rules();
    expect(view.newColumns).toBe('recommended');
    expect(view.unset).toBe(15);
    expect(column(view, 'contacts', 'email')).toMatchObject({ set: false, default: 'hidden', audiences: { [support]: 'hidden' } });
    expect(column(view, 'contacts', 'email').suggestion).toEqual({ access: 'masked', mask: 'email', defaultAccess: 'hidden', kind: 'personal', reason: 'Looks like an email address' });
    expect(column(view, 'contacts', 'password_hash').suggestion).toMatchObject({ access: 'hidden', kind: 'secret', reason: 'Looks like a secret' });
    expect(column(view, 'contacts', 'tokenizer_version').suggestion).toBeNull();
    expect(column(view, 'contacts', 'session_count').suggestion).toBeNull();
    // A bare name is a person's in accounts, not in products.
    expect(column(view, 'accounts', 'name').suggestion).toMatchObject({ mask: 'name' });
    expect(column(view, 'products', 'name').suggestion).toBeNull();
    expect(await inbox(alex)).toEqual([]);
  });

  it('shows a dry run that saves nothing, then applies it with the changes made to it', async () => {
    const dry = (await recommended({ dryRun: true }).expect(200)).body as Json;
    expect(dry).toMatchObject({ dryRun: true, rules: null, truncated: false });
    // Masked: first_name, email, phone, accounts.name, tax_id. Hidden: password_hash, session_token.
    expect(dry.counts).toEqual({ columns: 15, visible: 8, masked: 5, hidden: 2 });
    expect(dry.audiences).toEqual([
      { id: support, name: 'Support', visible: 8, masked: 5, hidden: 2 },
      { id: null, name: 'Default', visible: 8, masked: 0, hidden: 7 },
    ]);
    expect(dry.columns.map((c: Json) => [`${c.table}.${c.column}`, c.level, c.kind, c.mask])).toEqual([
      ['contacts.first_name', 'masked', 'personal', 'name'],
      ['contacts.email', 'masked', 'personal', 'email'],
      ['contacts.phone', 'masked', 'personal', 'phone'],
      ['contacts.password_hash', 'hidden', 'secret', 'full'],
      ['contacts.session_token', 'hidden', 'secret', 'full'],
      ['accounts.name', 'masked', 'personal', 'name'],
      ['accounts.tax_id', 'masked', 'personal', 'full'],
    ]);
    expect(dry.columns[1]).toMatchObject({ schema: 'public', type: 'text', reason: 'Looks like an email address', default: 'hidden', audiences: { [support]: 'masked' }, overridden: false });
    expect((await rules()).unset).toBe(15);

    // The admin shows accounts.name (a company here) and keeps phones from Support, before saving.
    const overrides = [
      { schema: 'public', table: 'accounts', column: 'name', default: 'visible', audiences: { [support]: 'visible' } },
      { schema: 'public', table: 'contacts', column: 'phone', audiences: { [support]: 'hidden' } },
    ];
    const adjusted = (await recommended({ dryRun: true, overrides }).expect(200)).body as Json;
    expect(adjusted.counts).toEqual({ columns: 15, visible: 9, masked: 3, hidden: 3 });
    expect(adjusted.columns.find((c: Json) => c.column === 'phone')).toMatchObject({ level: 'hidden', kind: 'personal', overridden: true });
    expect(adjusted.columns.some((c: Json) => c.table === 'accounts' && c.column === 'name')).toBe(false);

    // Overrides name columns this change sets, with real levels.
    const unknown = await recommended({ dryRun: true, overrides: [{ schema: 'public', table: 'contacts', column: 'nope', default: 'visible' }] }).expect(400);
    expect(unknown.body.error.message).toMatch(/no column public\.contacts\.nope/);
    await recommended({ dryRun: true, overrides: [{ schema: 'public', table: 'contacts', column: 'email', default: 'masked' }] }).expect(400);
    await recommended({ dryRun: true, overrides: [{ schema: 'public', table: 'contacts', column: 'email', audiences: { 'a-stranger': 'visible' } }] }).expect(400);
    await recommended({ dryRun: true, table: 'contacts' }).expect(400);
    await recommended({ dryRun: true, schema: 'billing' }).expect(400);
    await sam.agent.post(`/v1/plugins/databases/${sourceId}/rules/recommended`).send({ dryRun: true }).expect(403);

    const applied = (await recommended({ overrides }).expect(200)).body as Json;
    expect(applied).toMatchObject({ dryRun: false, counts: adjusted.counts });
    expect(applied.rules.unset).toBe(0);
    const view = await rules();
    expect(view.unset).toBe(0);
    expect(levels(view, 'contacts', 'email')).toEqual(['masked', 'hidden', 'email']);
    expect(levels(view, 'contacts', 'phone')).toEqual(['hidden', 'hidden', 'phone']);
    expect(levels(view, 'contacts', 'password_hash')).toEqual(['hidden', 'hidden', 'full']);
    expect(levels(view, 'contacts', 'session_count')).toEqual(['visible', 'visible', 'full']);
    expect(levels(view, 'accounts', 'name')).toEqual(['visible', 'visible', 'name']);
    expect(levels(view, 'products', 'name')).toEqual(['visible', 'visible', 'full']);
    expect(column(view, 'contacts', 'email').set).toBe(true);

    // What each audience now sees, without a query.
    const seen = (await sam.agent.get(`/v1/plugins/databases/${sourceId}/schema`).expect(200)).body as Json;
    expect(seen.tables.find((table: Json) => table.name === 'contacts').columns.map((c: Json) => [c.name, c.access])).toEqual([
      ['id', 'visible'],
      ['first_name', 'masked'],
      ['email', 'masked'],
      ['session_count', 'visible'],
      ['tokenizer_version', 'visible'],
      ['created_at', 'visible'],
    ]);
    const outside = (await dana.agent.get(`/v1/plugins/databases/${sourceId}/schema`).expect(200)).body as Json;
    expect(outside.tables.find((table: Json) => table.name === 'contacts').columns.map((c: Json) => c.name)).toEqual(['id', 'session_count', 'tokenizer_version', 'created_at']);

    // Again, it sets nothing: every column has a rule, and an override of one is refused.
    expect((await recommended({ dryRun: true }).expect(200)).body.counts).toEqual({ columns: 0, visible: 0, masked: 0, hidden: 0 });
    const kept = await recommended({ overrides: [overrides[1]] }).expect(400);
    expect(kept.body.error.message).toMatch(/has a rule already/);
    // Unless it replaces them: back to the recommendation, for one table.
    const replaced = (await recommended({ replace: true, schema: 'public', table: 'accounts', dryRun: true }).expect(200)).body as Json;
    expect(replaced.counts).toEqual({ columns: 3, visible: 1, masked: 2, hidden: 0 });
  });

  it('sets a level per audience for a whole table or schema, leaving secrets out of what would show them', async () => {
    const dry = (await bulk({ schema: 'public', table: 'contacts', audiences: { [support]: 'visible' }, dryRun: true }).expect(200)).body as Json;
    expect(dry).toEqual({
      dryRun: true,
      columns: 7,
      skipped: [
        { schema: 'public', table: 'contacts', column: 'password_hash', type: 'text', reason: 'Looks like a secret' },
        { schema: 'public', table: 'contacts', column: 'session_token', type: 'text', reason: 'Looks like a secret' },
      ],
      rules: null,
    });
    expect(levels(await rules(), 'contacts', 'email')).toEqual(['masked', 'hidden', 'email']);

    const applied = (await bulk({ schema: 'public', table: 'contacts', audiences: { [support]: 'visible' } }).expect(200)).body as Json;
    expect(applied).toMatchObject({ dryRun: false, columns: 7 });
    expect(levels(applied.rules, 'contacts', 'email')).toEqual(['visible', 'hidden', 'email']);
    expect(levels(applied.rules, 'contacts', 'phone')).toEqual(['visible', 'hidden', 'phone']);
    expect(levels(applied.rules, 'contacts', 'password_hash')).toEqual(['hidden', 'hidden', 'full']);

    // Only when the admin says so.
    const secrets = (await bulk({ schema: 'public', table: 'contacts', audiences: { [support]: 'masked' }, includeSecrets: true }).expect(200)).body as Json;
    expect(secrets).toMatchObject({ columns: 9, skipped: [] });
    expect(levels(secrets.rules, 'contacts', 'password_hash')).toEqual(['masked', 'hidden', 'full']);
    // Hiding applies to secrets too, with nothing left out.
    const hidden = (await bulk({ schema: 'public', table: 'contacts', audiences: { [support]: 'hidden' }, default: 'hidden' }).expect(200)).body as Json;
    expect(hidden).toMatchObject({ columns: 9, skipped: [] });
    expect(levels(hidden.rules, 'contacts', 'password_hash')).toEqual(['hidden', 'hidden', 'full']);
    expect(levels(hidden.rules, 'contacts', 'email')).toEqual(['hidden', 'hidden', 'email']);

    // A whole schema, with a mask for every column.
    const schema = (await bulk({ schema: 'public', default: 'visible', audiences: { [support]: 'visible' }, dryRun: true }).expect(200)).body as Json;
    expect(schema).toMatchObject({ columns: 13, skipped: [{ column: 'password_hash' }, { column: 'session_token' }] });
    const masked = (await bulk({ schema: 'public', table: 'accounts', audiences: { [support]: 'masked' }, mask: 'name' }).expect(200)).body as Json;
    expect(levels(masked.rules, 'accounts', 'tax_id')).toEqual(['masked', 'hidden', 'name']);
    expect(levels(masked.rules, 'accounts', 'id')).toEqual(['masked', 'visible', 'name']);

    // It says what to send, and refuses what can't be.
    await bulk({ schema: 'public', table: 'contacts' }).expect(400);
    await bulk({ schema: 'public', table: 'contacts', default: 'masked' }).expect(400);
    await bulk({ schema: 'public', table: 'contacts', audiences: { [support]: 'nope' } }).expect(400);
    await bulk({ schema: 'public', table: 'contacts', audiences: { 'a-stranger': 'visible' } }).expect(400);
    await bulk({ schema: 'public', table: 'nowhere', default: 'hidden' }).expect(400);
    await bulk({ schema: 'billing', default: 'hidden' }).expect(400);
    await sam.agent.post(`/v1/plugins/databases/${sourceId}/rules/bulk`).send({ schema: 'public', default: 'visible' }).expect(403);
  });

  it('finds columns across every table, with type and levels', async () => {
    const found = (await search('q=NAME').expect(200)).body as Json;
    expect(found).toMatchObject({ total: 3, truncated: false });
    expect(found.columns.map((c: Json) => `${c.table}.${c.column}`)).toEqual(['contacts.first_name', 'products.name', 'accounts.name']);
    expect(found.columns[0]).toEqual({
      schema: 'public',
      table: 'contacts',
      tableKind: 'table',
      column: 'first_name',
      type: 'text',
      default: 'hidden',
      audiences: { [support]: 'hidden' },
      mask: 'name',
      set: true,
      suggestion: { access: 'masked', mask: 'name', defaultAccess: 'hidden', kind: 'personal', reason: 'Looks like a person’s name' },
    });
    expect((await search('q=name&limit=1').expect(200)).body).toMatchObject({ total: 3, truncated: true, columns: [{ column: 'first_name' }] });
    expect((await search('q=name&table=accounts&schema=public').expect(200)).body.columns.map((c: Json) => c.column)).toEqual(['name']);
    expect((await search('').expect(200)).body.total).toBe(15);
    await search('q=name', sam).expect(403);
  });

  it('gives columns that appear later the name rules, with an Inbox item for owners and admins', async () => {
    worker.tables.set(sourceId, {
      contacts: [...CONTACTS, 'work_email', 'api_key', 'login_count'],
      products: START.products!,
      accounts: START.accounts!,
      invoices: ['id', 'card_number', 'amount_cents'],
    });
    await test(sourceId);
    const view = await rules();
    expect(view.unset).toBe(0);
    expect(levels(view, 'contacts', 'work_email')).toEqual(['masked', 'hidden', 'email']);
    expect(levels(view, 'contacts', 'api_key')).toEqual(['hidden', 'hidden', 'full']);
    expect(levels(view, 'contacts', 'login_count')).toEqual(['visible', 'visible', 'full']);
    expect(levels(view, 'invoices', 'card_number')).toEqual(['masked', 'hidden', 'card']);
    expect(levels(view, 'invoices', 'id')).toEqual(['visible', 'visible', 'full']);
    // What was set before stays as it was.
    expect(levels(view, 'contacts', 'email')).toEqual(['hidden', 'hidden', 'email']);

    const [item, ...rest] = await inbox(alex);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({
      kind: 'new_columns',
      database: { id: sourceId, name: 'Larkspur', teamId: data.id },
      policy: 'recommended',
      counts: { columns: 6, visible: 3, masked: 2, hidden: 1 },
      truncated: false,
      doneAt: null,
    });
    expect(item!.columns.map((c: Json) => [`${c.table}.${c.column}`, c.level, c.kind])).toEqual([
      ['contacts.work_email', 'masked', 'personal'],
      ['contacts.api_key', 'hidden', 'secret'],
      ['contacts.login_count', 'visible', 'plain'],
      ['invoices.id', 'visible', 'plain'],
      ['invoices.card_number', 'masked', 'personal'],
      ['invoices.amount_cents', 'visible', 'plain'],
    ]);
    expect(item!.columns[0]).toEqual({ schema: 'public', table: 'contacts', column: 'work_email', type: 'text', level: 'masked', kind: 'personal', reason: 'Looks like an email address', mask: 'email' });
    // The other admin has it too; members don't.
    expect((await inbox(jamie)).map((notice) => notice.id)).toEqual([item!.id]);
    expect(await inbox(sam)).toEqual([]);

    // The Inbox's link: those columns as they are now.
    const linked = (await search(`notice=${item!.id}`).expect(200)).body as Json;
    expect(linked.columns.map((c: Json) => c.column)).toEqual(['work_email', 'api_key', 'login_count', 'id', 'card_number', 'amount_cents']);
    expect(linked.columns[1]).toMatchObject({ set: true, default: 'hidden', audiences: { [support]: 'hidden' } });
    await search('notice=00000000-0000-4000-8000-000000000000').expect(404);

    // Each marks their own done.
    await alex.agent.post(`/v1/workspaces/${ws}/inbox/new-columns/done`).send({}).expect(400);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/inbox/new-columns/done`).send({ noticeIds: [item!.id] }).expect(200)).body).toEqual({ noticeIds: [item!.id] });
    expect(await inbox(alex, 'open')).toEqual([]);
    expect((await inbox(alex, 'handled'))[0]).toMatchObject({ id: item!.id, doneAt: expect.any(String) });
    expect((await inbox(jamie, 'open')).map((notice) => notice.id)).toEqual([item!.id]);
    expect((await jamie.agent.post(`/v1/workspaces/${ws}/inbox/new-columns/done`).send({ all: true }).expect(200)).body).toEqual({ noticeIds: [item!.id] });

    // The same tables again: nothing new. A column that leaves and comes back keeps its rule.
    await test(sourceId);
    worker.tables.set(sourceId, { ...worker.tables.get(sourceId)!, contacts: CONTACTS.filter((name) => name !== 'phone') });
    await test(sourceId);
    worker.tables.set(sourceId, { ...worker.tables.get(sourceId)!, contacts: [...CONTACTS, 'work_email', 'api_key', 'login_count'] });
    await test(sourceId);
    expect(levels(await rules(), 'contacts', 'phone')).toEqual(['hidden', 'hidden', 'phone']);
    // work_email and the others came back with theirs too: still the one item.
    expect((await inbox(alex)).length).toBe(1);
  });

  it('keeps new columns hidden until reviewed when the database says so', async () => {
    const patched = (await alex.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ newColumns: 'hidden' }).expect(200)).body as Json;
    expect(patched).toMatchObject({ newColumns: 'hidden', status: 'ready' });
    await alex.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ newColumns: 'sometimes' }).expect(400);
    await sam.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ newColumns: 'recommended' }).expect(403);

    worker.tables.set(sourceId, { ...worker.tables.get(sourceId)!, accounts: [...START.accounts!, 'ssn', 'notes'] });
    await test(sourceId);
    const view = await rules();
    expect(view).toMatchObject({ newColumns: 'hidden', unset: 2 });
    expect(column(view, 'accounts', 'ssn')).toMatchObject({ set: false, default: 'hidden', audiences: { [support]: 'hidden' } });
    expect(column(view, 'accounts', 'notes')).toMatchObject({ set: false, default: 'hidden' });
    const [item] = await inbox(alex, 'open');
    expect(item).toMatchObject({ policy: 'hidden', counts: { columns: 2, visible: 0, masked: 0, hidden: 2 } });
    expect(item!.columns.map((c: Json) => [c.column, c.level, c.kind])).toEqual([
      ['ssn', 'hidden', 'personal'],
      ['notes', 'hidden', 'plain'],
    ]);

    // Reviewing them: the recommended rules set only those two.
    const applied = (await recommended({}).expect(200)).body as Json;
    expect(applied.counts).toEqual({ columns: 2, visible: 1, masked: 1, hidden: 0 });
    expect(levels(applied.rules, 'accounts', 'ssn')).toEqual(['masked', 'hidden', 'full']);
    expect(levels(applied.rules, 'accounts', 'notes')).toEqual(['visible', 'visible', 'full']);
    expect(levels(applied.rules, 'accounts', 'tax_id')).toEqual(['masked', 'hidden', 'name']);
  });

  it('leaves a database connected before as it was: its rules, and hidden for what has none', async () => {
    // A database connected before 2026-11-28: no policy chosen, so the migration gave it hidden.
    const older = await connect('Ledger', { invoices: ['id', 'email', 'amount_cents', 'internal_notes'] });
    await t.db.query(`UPDATE sources SET new_columns = 'hidden' WHERE id = $1`, [older.id]);
    await test(older.id);
    await alex.agent.patch(`/v1/plugins/databases/${older.id}/rules`).send({ columns: [{ schema: 'public', table: 'invoices', column: 'email', default: 'visible' }] }).expect(200);
    const before = await rules(older.id);
    expect(before).toMatchObject({ newColumns: 'hidden', unset: 3 });

    worker.tables.set(older.id, { invoices: ['id', 'email', 'amount_cents', 'internal_notes', 'billing_phone'] });
    await test(older.id);
    const after = await rules(older.id);
    expect(after.unset).toBe(4);
    expect(column(after, 'invoices', 'email')).toMatchObject({ set: true, default: 'visible', audiences: {}, mask: 'full' });
    for (const name of ['id', 'amount_cents', 'internal_notes', 'billing_phone']) expect(column(after, 'invoices', name)).toMatchObject({ set: false, default: 'hidden' });
    expect((await inbox(alex, 'open')).find((item) => item.database.id === older.id)).toMatchObject({ policy: 'hidden', counts: { columns: 1, hidden: 1 } });

    // New databases follow the recommended rules unless they say otherwise; the column's default says so.
    expect((await connect('Hidden one', {}, { newColumns: 'hidden' })).newColumns).toBe('hidden');
    const [{ column_default: fallback }] = (await t.db.query(`SELECT column_default FROM information_schema.columns WHERE table_name = 'sources' AND column_name = 'new_columns'`)).rows;
    expect(fallback).toMatch(/'recommended'/);

    // Removing a database takes its items with it.
    await alex.agent.delete(`/v1/plugins/databases/${older.id}`).expect(204);
    expect((await inbox(alex)).some((item) => item.database.id === older.id)).toBe(false);
  });

  it('starts a new team audience on the recommended team levels, or the default audience’s', async () => {
    const audiences = (id: string, list: Json[]) => alex.agent.put(`/v1/plugins/databases/${id}/audiences`).send({ audiences: list }).expect(200);
    // On the recommended rules: personal columns masked with their masks, secrets hidden, the rest as the default audience.
    const onRecommended = await connect('Recommended', { contacts: ['id', 'email', 'phone', 'password_hash', 'revenue_cents'] });
    await test(onRecommended.id);
    await recommended({}, onRecommended.id).expect(200);
    await alex.agent.patch(`/v1/plugins/databases/${onRecommended.id}/rules`).send({ columns: [{ schema: 'public', table: 'contacts', column: 'revenue_cents', default: 'hidden' }] }).expect(200);
    const [finance] = (await audiences(onRecommended.id, [{ name: 'Finance', teamIds: [data.id] }])).body as Json[];
    const recommendedView = await rules(onRecommended.id);
    const levelOf = (view: Json, name: string) => column(view, 'contacts', name).audiences[finance!.id];
    expect(['id', 'email', 'phone', 'password_hash', 'revenue_cents'].map((name) => levelOf(recommendedView, name))).toEqual(['visible', 'masked', 'masked', 'hidden', 'hidden']);
    expect(column(recommendedView, 'contacts', 'email').mask).toBe('email');

    // Hidden until reviewed: the default audience's levels, as before.
    const onHidden = await connect('Reviewed by hand', { contacts: ['id', 'email', 'password_hash'] }, { newColumns: 'hidden' });
    await test(onHidden.id);
    await recommended({}, onHidden.id).expect(200);
    const [ops] = (await audiences(onHidden.id, [{ name: 'Ops', teamIds: [data.id] }])).body as Json[];
    const hiddenView = await rules(onHidden.id);
    expect(['id', 'email', 'password_hash'].map((name) => column(hiddenView, 'contacts', name).audiences[ops!.id])).toEqual(['visible', 'hidden', 'hidden']);
    for (const id of [onRecommended.id, onHidden.id]) await alex.agent.delete(`/v1/plugins/databases/${id}`).expect(204);
  });

  it('changes the settings it is sent, and asks for a new test when a connection could answer differently', async () => {
    const made = await connect('Settings', { contacts: ['id', 'email'] });
    const at = `/v1/plugins/databases/${made.id}`;
    const change = async (body: Json) => (await alex.agent.patch(at).send(body).expect(200)).body as Json;
    const refused = async (body: Json) => (await alex.agent.patch(at).send(body).expect(400)).body.error.message as string;
    const audience = { name: 'Support', teamIds: [data.id], dbRole: 'otterflo_support' };
    await alex.agent.put(`${at}/audiences`).send({ audiences: [audience] }).expect(200);
    const place = await team('Finance', 'red', []);
    await test(made.id);

    // A name, a folder and what later columns get: still tested. So is what it has already.
    expect(await change({ name: 'settings' })).toMatchObject({ name: 'settings', status: 'ready' });
    expect(await change({ teamId: place.id })).toMatchObject({ folder: { name: 'Finance' }, status: 'ready' });
    expect(await change({ newColumns: 'hidden' })).toMatchObject({ newColumns: 'hidden', status: 'ready' });
    expect(await change({ connection: { host: 'db.acme.example', port: 5432 }, schemas: ['public'], enforcement: 'checker', defaultDbRole: 'otterflo_default' })).toMatchObject({ status: 'ready' });

    // Part of the connection: the rest of it stays, the password too, and nothing is queried until a test passes.
    expect(await change({ connection: { host: 'replica.acme.example' } })).toMatchObject({
      connection: { host: 'replica.acme.example', port: 5432, database: 'crm', user: 'otterflo_reader', sslMode: 'prefer', hasPassword: true },
      status: 'untested',
      statusMessage: null,
      checkedAt: null,
    });
    await test(made.id);
    expect(await change({ connection: { password: null } })).toMatchObject({ connection: { host: 'replica.acme.example', hasPassword: false }, status: 'untested' });
    await test(made.id);
    expect(await change({ schemas: ['public', 'crm', 'public'] })).toMatchObject({ schemas: ['public', 'crm'], status: 'untested' });
    expect(await refused({ enforcement: 'database' })).toMatch(/reads one schema/);
    expect(await change({ schemas: ['public'], enforcement: 'database' })).toMatchObject({ schemas: ['public'], enforcement: 'database', status: 'untested' });
    expect(await refused({ defaultDbRole: 'otterflo_support' })).toMatch(/is an audience's role already/);
    expect((await rules(made.id)).defaultAudience).toEqual({ dbRole: 'otterflo_default' });
    await change({ defaultDbRole: 'otterflo_everyone' });
    expect((await rules(made.id)).defaultAudience).toEqual({ dbRole: 'otterflo_everyone' });
    expect(await refused({ teamId: '00000000-0000-4000-8000-000000000000' })).toMatch(/not in this workspace/);

    // A runner serves it from now on, then a connection of its own again.
    const runner = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Build box' }).expect(201)).body as Json;
    expect(await refused({ runnerId: '00000000-0000-4000-8000-000000000000' })).toMatch(/no runner/);
    expect(await refused({ runnerId: runner.id, connection: { host: 'db' } })).toMatch(/its settings live on that runner/);
    expect(await change({ runnerId: runner.id })).toMatchObject({ connection: null, runner: { id: runner.id, name: 'Build box' }, status: 'untested' });
    expect(await refused({ connection: { host: 'db' } })).toMatch(/its settings live on that runner/);
    expect(await refused({ runnerId: null })).toMatch(/Give the source a connection/);
    expect(await change({ runnerId: null, connection: { host: 'db.acme.example', database: 'crm', user: 'otterflo_reader', password: 'local-only-password' } })).toMatchObject({
      connection: { host: 'db.acme.example', port: 5432, database: 'crm', user: 'otterflo_reader', sslMode: 'prefer', hasPassword: true },
      runner: null,
    });
    // Its creator and audiences are as they were.
    expect((await alex.agent.get(at).expect(200)).body).toMatchObject({ createdBy: { name: 'Alex Morgan' }, name: 'settings', newColumns: 'hidden' });
    expect((await rules(made.id)).audiences).toMatchObject([audience]);
    await alex.agent.delete(at).expect(204);
  });

  describe('with an API key', () => {
    const REFUSED = { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." };
    let id: string;
    let audience: string;
    let finance: Json;
    let runner: Json;
    let key: string;
    /** A call with an owner's key. Their session's cookie goes along: the key decides. */
    const withKey = (method: 'patch' | 'post' | 'put', path: string, body: Json) => alex.agent[method](`/v1/plugins/databases/${id}${path}`).set('authorization', `Bearer ${key}`).send(body);
    const everything = async () => [await rules(id), { ...(await alex.agent.get(`/v1/plugins/databases/${id}`).expect(200)).body, updatedAt: null }];
    const at = (name: string, rule: Json, table = 'contacts') => ({ schema: 'public', table, column: name, ...rule });
    const seen = async (name: string, table = 'contacts') => {
      const found = column(await rules(id), table, name);
      return [found.audiences[audience], found.default, found.mask];
    };

    beforeAll(async () => {
      finance = await team('Revenue', 'red', []);
      runner = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Office box' }).expect(201)).body;
      key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key;
      id = (await connect('Kept', { contacts: ['id', 'email', 'phone', 'notes', 'password_hash'], orders: ['id', 'card_number', 'amount_cents'] })).id;
      await test(id);
      audience = (await alex.agent.put(`/v1/plugins/databases/${id}/audiences`).send({ audiences: [{ name: 'Support', teamIds: [data.id] }] }).expect(200)).body[0].id;
      await alex.agent
        .patch(`/v1/plugins/databases/${id}/rules`)
        .send({
          columns: [
            at('id', { default: 'visible', audiences: { [audience]: 'visible' } }),
            at('email', { default: 'hidden', audiences: { [audience]: 'masked' }, mask: 'email' }),
            at('phone', { default: 'hidden', audiences: { [audience]: 'hidden' }, mask: 'full' }),
            at('notes', { default: 'visible', audiences: { [audience]: 'visible' } }),
          ],
        })
        .expect(200);
      await alex.agent.patch(`/v1/plugins/databases/${id}`).send({ newColumns: 'hidden', enforcement: 'database' }).expect(200);
    });

    const one = () => ({ id: audience, name: 'Support', teamIds: [data.id] });
    it.each<[string, 'patch' | 'post' | 'put', string, () => Json]>([
      ['a hidden column shown', 'patch', '/rules', () => ({ columns: [at('phone', { default: 'visible' })] })],
      ['a hidden column masked', 'patch', '/rules', () => ({ columns: [at('phone', { audiences: { [audience]: 'masked' } })] })],
      ['a masked column shown', 'patch', '/rules', () => ({ columns: [at('email', { audiences: { [audience]: 'visible' } })] })],
      ['a column with another mask', 'patch', '/rules', () => ({ columns: [at('email', { mask: 'name' })] })],
      ['a mask set aside for later', 'patch', '/rules', () => ({ columns: [at('phone', { mask: 'phone' })] })],
      ['a column with no rule shown', 'patch', '/rules', () => ({ columns: [at('password_hash', { default: 'visible' })] })],
      ['a column with no rule given a mask that is not its own', 'patch', '/rules', () => ({ columns: [at('card_number', { mask: 'name' }, 'orders')] })],
      ['one column hidden and another shown', 'patch', '/rules', () => ({ columns: [at('notes', { default: 'hidden' }), at('email', { default: 'visible' })] })],
      ['a schema shown', 'post', '/rules/bulk', () => ({ schema: 'public', default: 'visible' })],
      ['a table masked, a hidden column in it', 'post', '/rules/bulk', () => ({ schema: 'public', table: 'contacts', audiences: { [audience]: 'masked' } })],
      ['a table with another mask', 'post', '/rules/bulk', () => ({ schema: 'public', table: 'contacts', mask: 'name' })],
      ['a table shown, secrets too', 'post', '/rules/bulk', () => ({ schema: 'public', table: 'contacts', audiences: { [audience]: 'visible' }, includeSecrets: true })],
      ['the recommended rules', 'post', '/rules/recommended', () => ({})],
      ['the recommended rules in place of those it has', 'post', '/rules/recommended', () => ({ schema: 'public', table: 'contacts', replace: true })],
      ['a team more in an audience', 'put', '/audiences', () => ({ audiences: [{ ...one(), teamIds: [data.id, finance.id] }] })],
      ['an audience before the others', 'put', '/audiences', () => ({ audiences: [{ name: 'Everyone', teamIds: [finance.id] }, one()] })],
      ['no audiences', 'put', '/audiences', () => ({ audiences: [] })],
      ['another team folder', 'patch', '', () => ({ teamId: finance.id })],
      ['another server', 'patch', '', () => ({ connection: { host: 'other.acme.example' } })],
      ['another password', 'patch', '', () => ({ connection: { password: 'another-password' } })],
      ['a runner that serves it', 'patch', '', () => ({ runnerId: runner.id })],
      ['another schema', 'patch', '', () => ({ schemas: ['crm'] })],
      ['another role', 'patch', '', () => ({ defaultDbRole: 'otterflo_everyone' })],
      ['no database roles', 'patch', '', () => ({ enforcement: 'checker' })],
      ['new columns shown by their names', 'patch', '', () => ({ newColumns: 'recommended' })],
      ['a new name with new columns shown', 'patch', '', () => ({ name: 'Renamed', newColumns: 'recommended' })],
    ])('refuses %s', async (_what, method, path, body) => {
      const before = await everything();
      const answer = await withKey(method, path, body());
      expect([answer.status, answer.body]).toEqual([403, { error: REFUSED }]);
      expect(await everything()).toEqual(before);
    });

    it("refuses an admin's key as an owner's", async () => {
      const theirs = (await jamie.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key as string;
      const answer = await t.browser().patch(`/v1/plugins/databases/${id}/rules`).set('authorization', `Bearer ${theirs}`).send({ columns: [at('phone', { default: 'visible' })] }).expect(403);
      expect(answer.body).toEqual({ error: REFUSED });
    });

    it('looks without changing anything, renames it, and sends what it has', async () => {
      const before = await everything();
      expect((await withKey('post', '/rules/recommended', { dryRun: true }).expect(200)).body).toMatchObject({ dryRun: true });
      expect((await withKey('post', '/rules/bulk', { schema: 'public', default: 'visible', dryRun: true }).expect(200)).body).toMatchObject({ dryRun: true });
      await withKey('patch', '/rules', { columns: [at('email', { default: 'hidden', audiences: { [audience]: 'masked' }, mask: 'email' }), at('notes', { default: 'visible' })] }).expect(200);
      await withKey('patch', '', {
        teamId: data.id,
        connection: { host: 'db.acme.example', port: 5432, database: 'crm', user: 'otterflo_reader' },
        schemas: ['public'],
        enforcement: 'database',
        defaultDbRole: 'otterflo_default',
        newColumns: 'hidden',
      }).expect(200);
      expect(await everything()).toEqual(before);
      expect((await withKey('patch', '', { name: 'Kept safe' }).expect(200)).body).toMatchObject({ name: 'Kept safe' });
    });

    it('makes it stricter', async () => {
      await withKey('patch', '/rules', { columns: [at('notes', { default: 'hidden', audiences: { [audience]: 'masked' } }), at('email', { mask: 'full' })] }).expect(200);
      expect(await seen('notes')).toEqual(['masked', 'hidden', 'full']);
      expect(await seen('email')).toEqual(['masked', 'hidden', 'full']);
      // A person, signed in, sets it back and takes the strict settings off.
      await alex.agent.patch(`/v1/plugins/databases/${id}/rules`).send({ columns: [at('email', { mask: 'email' })] }).expect(200);
      await alex.agent.patch(`/v1/plugins/databases/${id}`).send({ newColumns: 'recommended', enforcement: 'checker' }).expect(200);
      expect((await withKey('patch', '', { newColumns: 'hidden', enforcement: 'database' }).expect(200)).body).toMatchObject({ newColumns: 'hidden', enforcement: 'database' });

      // Everything at once, columns with no rule among them.
      const hidden = (await withKey('post', '/rules/bulk', { schema: 'public', default: 'hidden', audiences: { [audience]: 'hidden' } }).expect(200)).body as Json;
      expect(hidden).toMatchObject({ dryRun: false, columns: 8, skipped: [] });
      for (const name of ['id', 'email', 'phone', 'notes', 'password_hash']) expect((await seen(name)).slice(0, 2)).toEqual(['hidden', 'hidden']);
      expect(await seen('card_number', 'orders')).toEqual(['hidden', 'hidden', 'card']);
    });
  });

  it('adds the demo database with the dev helper, signed in as an owner', async () => {
    const owner = await t.signUp('Riley Moore');
    await t.createWorkspace(owner.agent, 'Elsewhere');
    const other = await t.createWorkspace(owner.agent, 'Helper');
    worker.tables.set(demo.connection.database, Object.fromEntries(Object.entries(demo.tables as Record<string, Json>).map(([name, columns]) => [name, Object.keys(columns)])));
    // Not execFileSync: the API under test answers from this process.
    const helper = (env: Record<string, string>) =>
      promisify(execFile)('node', [new URL('../../../.docker/demo-db/add-demo-source.mjs', import.meta.url).pathname], {
        encoding: 'utf8',
        env: { ...process.env, OTTERFLO_API_URL: t.url, OTTERFLO_WEB_URL: WEB_ORIGIN, ...env },
        timeout: 20_000,
      });
    const signIn = { OTTERFLO_EMAIL: owner.email, OTTERFLO_PASSWORD: PASSWORD };
    const first = await helper(signIn);
    expect(first.stderr).toBe('');
    expect(first.stdout).toContain('Workspace: Helper');
    const added = async () => {
      const [source, ...rest] = (await owner.agent.get(`/v1/workspaces/${other.id}/plugins/databases`).expect(200)).body as Json[];
      expect(rest).toEqual([]);
      expect(source).toMatchObject({ name: demo.name, folder: { name: demo.folder }, enforcement: 'database', tables: Object.keys(demo.tables).length });
      const view = (await owner.agent.get(`/v1/plugins/databases/${source!.id}/rules`).expect(200)).body as Json;
      const ids = view.audiences.map((audience: Json) => audience.id) as string[];
      const email = column(view, 'contacts', 'email');
      return { id: source!.id as string, unset: view.unset, names: view.audiences.map((audience: Json) => audience.name), email: [email.default, ...ids.map((audience) => email.audiences[audience])] };
    };
    const once = await added();
    expect(once).toMatchObject({ unset: 0, names: ['Support', 'Finance'], email: ['hidden', 'visible', 'masked'] });
    // Run again, in the workspace it is told, it puts the same settings back.
    await owner.agent.put(`/v1/plugins/databases/${once.id}/audiences`).send({ audiences: [] }).expect(200);
    await helper({ ...signIn, OTTERFLO_WORKSPACE: other.slug });
    expect(await added()).toEqual(once);
    // Without an account it says what it needs, and an API key isn't enough.
    await expect(helper({ OTTERFLO_API_KEY: 'ofk_1234' })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Set OTTERFLO_EMAIL and OTTERFLO_PASSWORD') });
  });

  describe('with another save at the same time', () => {
    /** The request has read the database when it reads who is in which team: there it waits. */
    const TEAMS = 'LOCK TABLE team_members IN ACCESS EXCLUSIVE MODE';
    let id: string;
    let audience: Json;
    const hide = (name: string) => (db: { query: (sql: string, values: unknown[]) => Promise<unknown> }) =>
      db.query(`UPDATE sources SET rules = jsonb_set(rules, ARRAY['public', 'contacts', $2], '{"default": "hidden", "audiences": {}, "mask": "full"}') WHERE id = $1`, [id, name]);
    const seen = async (name: string) => {
      const found = column(await rules(id), 'contacts', name);
      return [found.audiences[audience.id], found.default, found.mask];
    };

    beforeAll(async () => {
      id = (await connect('Two saves', { contacts: ['id', 'email', 'phone'] })).id;
      await test(id);
      [audience] = (await alex.agent.put(`/v1/plugins/databases/${id}/audiences`).send({ audiences: [{ name: 'Support', teamIds: [data.id] }] }).expect(200)).body;
      await bulk({ schema: 'public', default: 'visible', audiences: { [audience.id]: 'visible' } }, id).expect(200);
    });

    afterAll(async () => {
      await alex.agent.delete(`/v1/plugins/databases/${id}`).expect(204);
    });

    it('keeps a column hidden that was hidden while the database is renamed', async () => {
      const renamed = await savedMeanwhile(t, TEAMS, hide('email'), () => alex.agent.patch(`/v1/plugins/databases/${id}`).send({ name: 'Two saves, renamed' }).expect(200));
      expect(renamed.body).toMatchObject({ name: 'Two saves, renamed', status: 'ready' });
      expect(await seen('email')).toEqual(['hidden', 'hidden', 'full']);
      expect(await seen('id')).toEqual(['visible', 'visible', 'full']);
    });

    it('keeps a column hidden that was hidden while its audiences are set', async () => {
      const put = await savedMeanwhile(t, TEAMS, hide('phone'), () =>
        alex.agent.put(`/v1/plugins/databases/${id}/audiences`).send({ audiences: [{ id: audience.id, name: 'Success', teamIds: [data.id] }] }).expect(200),
      );
      expect(put.body).toMatchObject([{ id: audience.id, name: 'Success' }]);
      expect(await seen('phone')).toEqual(['hidden', 'hidden', 'full']);
      expect(await seen('id')).toEqual(['visible', 'visible', 'full']);
    });

    it('stays untested when its connection is changed during a test', async () => {
      const during = (change: string, values: unknown[]) =>
        savedMeanwhile(t, `SELECT 1 FROM sources WHERE id = '${id}' FOR UPDATE`, (db) => db.query(`UPDATE sources SET ${change} WHERE id = $1`, [id, ...values]), () => test(id));
      const status = async () => (await alex.agent.get(`/v1/plugins/databases/${id}`).expect(200)).body;

      const other = { host: 'db2.acme.example', port: 5432, database: 'crm', user: 'otterflo_reader', sslMode: 'prefer' };
      const tested = await during(`connection = $2, status = 'untested', last_check = NULL, checked_at = NULL`, [other]);
      // The test passed for the connection it had, which is no longer this database's.
      expect(tested.body).toMatchObject({ check: { status: 'ready' }, source: { status: 'untested', checkedAt: null, connection: other } });
      expect(await status()).toMatchObject({ status: 'untested', statusMessage: null, checkedAt: null });
      const query = await alex.agent.post(`/v1/plugins/databases/${id}/query`).send({ sql: 'SELECT id FROM contacts' });
      expect({ status: query.status, message: query.body.error?.message }).toEqual({ status: 409, message: `Test the connection of ${tested.body.source.name} first.` });

      // What a test has nothing to say about can change meanwhile.
      await during(`name = 'Two saves, tested'`, []);
      expect(await status()).toMatchObject({ name: 'Two saves, tested', status: 'ready' });
    });

    it('keeps the settings that were changed while the database is renamed', async () => {
      const strict = (db: { query: (sql: string, values: unknown[]) => Promise<unknown> }) => db.query(`UPDATE sources SET new_columns = 'hidden', enforcement = 'database' WHERE id = $1`, [id]);
      await savedMeanwhile(t, TEAMS, strict, () => alex.agent.patch(`/v1/plugins/databases/${id}`).send({ name: 'Two saves' }).expect(200));
      expect((await alex.agent.get(`/v1/plugins/databases/${id}`).expect(200)).body).toMatchObject({ name: 'Two saves', newColumns: 'hidden', enforcement: 'database' });
    });
  });
});
