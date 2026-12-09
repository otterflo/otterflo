// Data sources end to end (contracts/data-sources.md): the demo database (.docker/demo-db) as a
// source with database roles and the runner's column check, read by people in different teams and
// by an agent run through the MCP tools. A real runner serves the queries: this suite starts one in
// the dev stack's runner container (`otterflo-runner sources`), on the suites' Redis database.
// It needs the dev stack's runner and demo-db: `docker compose -p otterflo -f
// .docker/docker-compose.dev.yml up -d demo-db`. Without them it is skipped, saying so.
import { type ChildProcess, execFile, spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript shared with the dev helper.
import { demo, demoRules } from '../../../.docker/demo-db/demo-source.mjs';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { E2E_REDIS_URL } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const COMPOSE = ['compose', '-p', 'otterflo', '-f', new URL('../../../.docker/docker-compose.dev.yml', import.meta.url).pathname];

/** Starts a source worker in the runner container, on this suite's Redis database; null when it can't. */
async function startWorker(): Promise<{ child: ChildProcess } | { skip: string }> {
  const demoDb = spawnSync('docker', [...COMPOSE, 'exec', '-T', 'demo-db', 'pg_isready', '-U', 'demo_admin', '-d', 'larkspur'], { encoding: 'utf8' });
  if (demoDb.status !== 0) return { skip: 'demo-db is not running (docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d demo-db)' };
  const db = new URL(E2E_REDIS_URL).pathname.replace(/^\//, '') || '0';
  const child = spawn(
    'docker',
    [
      ...COMPOSE,
      'exec',
      '-T',
      '-e',
      `REDIS_URL=redis://redis:6379/${db}`,
      '-e',
      `AGENTS_SERVICE_TOKEN=${AGENTS_TOKEN}`,
      '-e',
      'RUNNER_CONSUMER=sources-e2e',
      '-e',
      'RUST_LOG=warn',
      'runner',
      '/repo/target/debug/otterflo-runner',
      'sources',
      '--until-stdin-closes',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let output = '';
  const ready = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 60_000);
    child.stdout!.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes('otterflo-sources ready')) {
        clearTimeout(timer);
        resolve(true);
      }
    });
    child.stderr!.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (!ready) {
    child.kill();
    return { skip: `the runner's source worker didn't start in the runner container: ${output.trim().slice(-300)}` };
  }
  return { child };
}

const worker = await startWorker();
if ('skip' in worker) console.warn(`Skipping the data sources e2e: ${worker.skip}`);

describe.skipIf('skip' in worker)('data sources (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: manages the source. She made the teams, so she is in them: Support, the first audience. */
  let alex: Person;
  /** Customer data and Customer success: the Support audience. */
  let sam: Person;
  /** Customer data and Finance: the Finance audience. */
  let rowan: Person;
  /** Customer data only: the default audience. */
  let dana: Person;
  /** General only: can't open Customer data. */
  let max: Person;
  let sourceId: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const team = async (name: string, color: string, members: Person[]) => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    for (const member of members) await alex.agent.post(`/v1/workspaces/${ws}/teams/${created.id}/members`).send({ userId: member.userId }).expect(204);
    return created;
  };
  const query = (person: Person, sql: string, maxRows?: number) => person.agent.post(`/v1/plugins/databases/${sourceId}/query`).send({ sql, ...(maxRows ? { maxRows } : {}) });

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Larkspur')).id;
    alex = { ...owner, key: '' };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    rowan = await join(await t.signUp('Rowan Alder'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    max = await join(await t.signUp('Max Wood'), 'member');
    const data = await team(demo.folder, 'indigo', [sam, rowan, dana]);
    const success = await team('Customer success', 'orange', [sam]);
    const finance = await team('Finance', 'red', [rowan]);

    const created = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name: demo.name, kind: 'postgres', teamId: data.id, connection: demo.connection, schemas: demo.schemas })
      .expect(201);
    sourceId = created.body.id;
    expect(created.body).toMatchObject({ status: 'untested', enforcement: 'checker', folder: { name: demo.folder } });
    expect(created.body.connection).toEqual({ ...demo.connection, password: undefined, hasPassword: true });
    expect(JSON.stringify(created.body)).not.toContain(demo.connection.password);
    const audiences = (
      await alex.agent
        .put(`/v1/plugins/databases/${sourceId}/audiences`)
        .send({
          audiences: [
            { name: 'Support', teamIds: [success.id], dbRole: 'otterflo_support' },
            { name: 'Finance', teamIds: [finance.id], dbRole: 'otterflo_finance' },
          ],
        })
        .expect(200)
    ).body as Json[];
    await alex.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ enforcement: demo.enforcement, defaultDbRole: demo.defaultDbRole }).expect(200);
    // The first test reads the tables; the rules can name their columns after it.
    const first = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200)).body as Json;
    expect(first.check.tables).toBe(6);
    expect(first.check.status).toBe('warning');
    const idsByName = Object.fromEntries(audiences.map((audience) => [audience.name, audience.id]));
    await alex.agent.patch(`/v1/plugins/databases/${sourceId}/rules`).send({ columns: demoRules(idsByName) }).expect(200);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
    if ('child' in worker) {
      worker.child.stdin!.end();
      setTimeout(() => worker.child.kill(), 5_000).unref();
    }
  });

  it("passes its connection test as a read-only role with each audience's views", async () => {
    const tested = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200)).body as Json;
    expect(tested.check).toEqual({
      status: 'ready',
      message: 'Connected as otterflo_reader, read-only.',
      problems: [],
      warnings: [],
      serverVersion: expect.stringMatching(/^18\./),
      tables: 6,
    });
    // The setup script for these rules is the one demo-db was made with.
    const script = (await alex.agent.get(`/v1/plugins/databases/${sourceId}/setup-script`).expect(200)).text;
    const committed = readFileSync(new URL('../../../.docker/demo-db/20-otterflo-setup.sql', import.meta.url), 'utf8');
    expect(script.split('\n').slice(2)).toEqual(committed.split('\n').slice(2));
    // A login that can write is allowed, with a warning: every query still runs read-only.
    const writer = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name: 'Writer', kind: 'postgres', teamId: tested.source.teamId, connection: { ...demo.connection, user: 'demo_writer', password: 'local-only-demo-writer' } })
      .expect(201);
    const writes = (await alex.agent.post(`/v1/plugins/databases/${writer.body.id}/test`).expect(200)).body as Json;
    expect(writes.check).toMatchObject({ status: 'warning', message: 'This login can write. Every query still runs read-only.', problems: [] });
    await alex.agent
      .patch(`/v1/plugins/databases/${writer.body.id}/rules`)
      .send({ columns: [{ schema: 'public', table: 'accounts', column: 'id', default: 'visible' }] })
      .expect(200);
    const read = (await alex.agent.post(`/v1/plugins/databases/${writer.body.id}/query`).send({ sql: 'SELECT id FROM accounts ORDER BY id LIMIT 1' }).expect(200)).body as Json;
    expect(read.rows).toEqual([[1]]);
    const write = (await alex.agent.post(`/v1/plugins/databases/${writer.body.id}/query`).send({ sql: 'DELETE FROM accounts' }).expect(400)).body.error as Json;
    expect(write.details).toEqual({ reason: 'check' });
  });

  it('shows two people in different teams the same query, visible to one and masked to the other', async () => {
    const sql = 'SELECT id, first_name, email FROM contacts ORDER BY id LIMIT 2';
    const visible = (await query(sam, sql).expect(200)).body as Json;
    expect(visible.audience).toEqual({ id: expect.any(String), name: 'Support' });
    expect(visible.rows).toEqual([
      [1, 'Ash', 'ash.holloway@quillfeathersystems.example'],
      [2, 'Blair', 'blair.oakhurst@marrowbylogistics.example'],
    ]);
    expect(visible.columns.map((column: Json) => column.masked)).toEqual([false, false, false]);
    const masked = (await query(rowan, sql).expect(200)).body as Json;
    expect(masked.audience.name).toBe('Finance');
    expect(masked.rows).toEqual([
      [1, 'A•••', 'a•••@quillfeathersystems.example'],
      [2, 'B•••', 'b•••@marrowbylogistics.example'],
    ]);
    expect(masked.columns).toEqual([
      { name: 'id', type: 'int4', masked: false },
      { name: 'first_name', type: 'text', masked: true },
      { name: 'email', type: 'text', masked: true },
    ]);
    // The default audience sees visible columns only: first_name and email don't exist for Dana.
    const refused = (await query(dana, sql).expect(400)).body.error as Json;
    expect(refused).toEqual({ code: 'invalid', message: 'Unknown column first_name.', details: { reason: 'check' } });
    expect((await query(dana, 'SELECT id, title FROM contacts ORDER BY id LIMIT 1').expect(200)).body.rows).toEqual([[1, 'Data Analyst']]);
    // Each sees the schema as their audience.
    const schema = (await rowan.agent.get(`/v1/plugins/databases/${sourceId}/schema`).expect(200)).body as Json;
    const contacts = schema.tables.find((table: Json) => table.name === 'contacts');
    expect(contacts.columns.map((column: Json) => `${column.name}:${column.access}`)).toEqual([
      'id:visible',
      'account_id:visible',
      'first_name:masked',
      'last_name:masked',
      'email:masked',
      'title:visible',
      'created_at:visible',
    ]);
  });

  it('refuses queries that would get around the masking, and keeps database errors to their SQLSTATE', async () => {
    for (const sql of [
      "SELECT id FROM contacts WHERE email LIKE 'a%'",
      'SELECT length(email) FROM contacts',
      'SELECT count(DISTINCT email) FROM contacts',
      'SELECT * FROM contacts',
      'SELECT c FROM contacts c',
      'SELECT id FROM public.contacts',
      'SELECT pg_sleep(1)',
      'DELETE FROM contacts',
    ]) {
      const refused = (await query(rowan, sql).expect(400)).body.error as Json;
      expect(refused.details, sql).toEqual({ reason: 'check' });
    }
    const failed = (await query(rowan, 'SELECT name::int FROM accounts').expect(400)).body.error as Json;
    expect(failed).toEqual({
      code: 'invalid',
      message: "A value in the query isn't valid for its type (SQLSTATE 22P02).",
      details: { reason: 'database', sqlstate: '22P02' },
    });
    const capped = (await query(sam, 'SELECT id FROM product_events ORDER BY id', 5).expect(200)).body as Json;
    expect([capped.rowCount, capped.truncated]).toEqual([5, true]);
  });

  it("answers only those who can open the source's folder, and lets only owners and admins manage it", async () => {
    expect((await query(max, 'SELECT id FROM accounts').expect(403)).body.error.message).toBe(
      "You can't open the Customer data folder, so you can't query sources in it.",
    );
    await max.agent.get(`/v1/plugins/databases/${sourceId}`).expect(403);
    expect((await max.agent.get(`/v1/workspaces/${ws}/plugins/databases`).expect(200)).body).toEqual([]);
    const listed = (await sam.agent.get(`/v1/workspaces/${ws}/plugins/databases`).expect(200)).body as Json[];
    expect(listed.map((source) => source.name)).toEqual([demo.name, 'Writer']);
    expect(listed[0].connection).toBeUndefined();
    await sam.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ name: 'Mine now' }).expect(403);
    await sam.agent.get(`/v1/plugins/databases/${sourceId}/rules`).expect(403);
    const outsider = await t.signUp('Peyton Mills');
    await outsider.agent.get(`/v1/plugins/databases/${sourceId}`).expect(404);
  });

  it("serves an agent run through the MCP tools as the run's person, and runs a query, or asks first under an Ask", async () => {
    const chat = (await rowan.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Invoices' }).expect(201)).body as Json;
    const runId = (await rowan.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Who are our contacts?', agent: { id: 'otterflo' } }).expect(201)).body
      .runId as string;
    const run = (await rowan.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', JSON.stringify({ run }));
    await eventually(async () => ((await rowan.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'running' ? true : undefined));
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }),
    );
    clients.push(client);
    const text = (result: unknown) => JSON.parse((result as ToolResult).content[0]!.text) as Json;

    const listed = text(await client.callTool({ name: 'list_sources', arguments: {} }));
    expect(listed.sources).toEqual([
      { id: sourceId, name: demo.name, kind: 'postgres', folder: demo.folder, status: 'ready', tables: 6, audience: 'Finance', url: expect.any(String) },
      expect.objectContaining({ name: 'Writer', status: 'warning' }),
    ]);
    const described = text(await client.callTool({ name: 'describe_source', arguments: { source: demo.name, table: 'contacts' } }));
    expect(described.table.columns.map((column: Json) => column.name)).not.toContain('phone');

    // query_source runs by default (Auto): it only reads, and the masks hold.
    const ran = text(await client.callTool({ name: 'query_source', arguments: { source: demo.name, sql: 'SELECT id, email FROM contacts ORDER BY id LIMIT 1' } }));
    expect(ran.rows).toEqual([[1, 'a•••@quillfeathersystems.example']]);
    // With Rowan's own Ask for it, the card goes to Rowan, the run's person.
    await rowan.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'query_source', rule: 'ask', personal: true }).expect(200);
    const held = client.callTool({ name: 'query_source', arguments: { source: demo.name, sql: 'SELECT id, email FROM contacts ORDER BY id LIMIT 1' } });
    const card = await eventually(async () =>
      ((await rowan.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((approval) => approval.runId === runId),
    );
    expect(card.tool).toBe('query_source');
    await rowan.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    const result = text(await held);
    expect(result.rows).toEqual([[1, 'a•••@quillfeathersystems.example']]);
    expect(result.audience.name).toBe('Finance');
    const refused = (await client.callTool({ name: 'describe_source', arguments: { source: 'Somewhere else' } })) as ToolResult;
    expect(refused).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'No source named Somewhere else here. Use list_sources to see the ones you can query.' }],
    });
    await rowan.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await rowan.agent.delete(`/v1/workspaces/${ws}/tool-rules/query_source?personal=true`).expect(204);
  });

  it('adds the demo source to a workspace with the dev helper', async () => {
    const owner = await t.signUp('Ivy Ivers');
    const other = (await t.createWorkspace(owner.agent, 'Helper')).id;
    const key = (await owner.agent.post(`/v1/workspaces/${other}/api-keys`).send({ name: 'Helper' }).expect(201)).body.key as string;
    // Not spawnSync: the API under test answers from this process.
    const runHelper = () =>
      promisify(execFile)('node', [new URL('../../../.docker/demo-db/add-demo-source.mjs', import.meta.url).pathname], {
        encoding: 'utf8',
        env: { ...process.env, OTTERFLO_API_URL: t.url, OTTERFLO_API_KEY: key },
        timeout: 120_000,
      });
    const first = await runHelper();
    expect(first.stderr).toBe('');
    expect(first.stdout).toContain('Connection test: ready. Connected as otterflo_reader, read-only.');
    // Run again, it puts the same settings back.
    expect((await runHelper()).stdout).toContain('Connection test: ready.');
    const listed = (await owner.agent.get(`/v1/workspaces/${other}/plugins/databases`).expect(200)).body as Json[];
    expect(listed.map((source) => [source.name, source.folder.name, source.enforcement])).toEqual([[demo.name, demo.folder, 'database']]);
  });
});
