// Live data, export and screenshots of designs (contracts/design.md, "Live data", "Screenshots and
// export"): the demo database (.docker/demo-db) as a source, queried through a real runner source
// worker by people in different audiences; the binding tools over MCP; and exports through a fake
// renderer that checks the API's call tokens. Like test/sources.e2e-spec.ts, it needs the dev
// stack's runner and demo-db, and is skipped, saying why, without them.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript shared with the dev helper.
import { demo, demoRules } from '../../../.docker/demo-db/demo-source.mjs';
import { deriveRendererKey } from '../src/design-export/lib/renderer-auth.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { E2E_REDIS_URL, SERVICE_TOKEN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };

const COMPOSE = ['compose', '-p', 'otterflo', '-f', new URL('../../../.docker/docker-compose.dev.yml', import.meta.url).pathname];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Starts a source worker in the runner container, on this suite's Redis database (as test/sources.e2e-spec.ts does). */
async function startWorker(): Promise<{ child: ChildProcess } | { skip: string }> {
  const demoDb = spawnSync('docker', [...COMPOSE, 'exec', '-T', 'demo-db', 'pg_isready', '-U', 'demo_admin', '-d', 'larkspur'], { encoding: 'utf8' });
  if (demoDb.status !== 0) return { skip: 'demo-db is not running (docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d demo-db)' };
  const db = new URL(E2E_REDIS_URL).pathname.replace(/^\//, '') || '0';
  const child = spawn(
    'docker',
    [...COMPOSE, 'exec', '-T', '-e', `REDIS_URL=redis://redis:6379/${db}`, '-e', `AGENTS_SERVICE_TOKEN=${AGENTS_TOKEN}`, '-e', 'RUNNER_CONSUMER=design-data-e2e', '-e', 'RUST_LOG=warn', 'runner', '/repo/target/debug/otterflo-runner', 'sources', '--until-stdin-closes'],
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

/** A renderer that checks the API's tokens and records each call; it answers a 1×1 PNG per artboard, or a stand-in PDF. */
async function fakeRenderer(): Promise<{ server: Server; url: string; calls: Json[]; headers: string[] }> {
  const key = deriveRendererKey(SERVICE_TOKEN);
  const calls: Json[] = [];
  const headers: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const auth = req.headers.authorization ?? '';
      headers.push(auth);
      const [header, claims, signature] = auth.replace(/^Bearer /, '').split('.');
      const good = !!signature && createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url') === signature;
      if (!good) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'unauthorized', message: 'no' } }));
        return;
      }
      const call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Json;
      calls.push(call);
      if (call.format === 'pdf') {
        res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF-1.7 stand-in');
        return;
      }
      const images = call.artboards.map((a: Json) => ({ id: a.id, width: a.width * call.scale, height: (a.height ?? 100) * call.scale, base64: PNG.toString('base64') }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ images }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, headers };
}

const worker = await startWorker();
if ('skip' in worker) console.warn(`Skipping the design data and export e2e: ${worker.skip}`);
const renderer = 'skip' in worker ? null : await fakeRenderer();
if (renderer) process.env.RENDERER_URL = renderer.url;

describe.skipIf('skip' in worker)('design live data and export (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner. She made the teams, so she is in them: Support, the first audience. */
  let alex: Person;
  /** Customer data and Customer success: Support. */
  let sam: Person;
  /** Customer data and Finance: Finance. */
  let rowan: Person;
  /** Customer data only: the default audience. */
  let dana: Person;
  /** General only: can't open Customer data. */
  let max: Person;
  let sourceId: string;
  let designId: string;
  let designPath: string;
  let board: string;
  let chartOid: string;
  let emailsOid: string;
  let revenue: string;
  let emails: string;
  const broken = 'zz0001';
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
  const mcp = async (person: Person) => {
    const client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${person.key}` } } }));
    clients.push(client);
    return client;
  };
  const call = async (person: Person, name: string, args: Json) => (await mcp(person)).callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text!);
  };
  const data = (person: Person, body: Json = {}) => person.agent.post(`/v1/workspaces/${ws}/designs/${designId}/data`).send(body);
  const byId = (body: Json) => Object.fromEntries((body.results as Json[]).map((result) => [result.id, result]));
  const exportAs = (person: Person, body: Json) =>
    person.agent
      .post(`/v1/workspaces/${ws}/designs/${designId}/export`)
      .send(body)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const stored = (path: string) => {
    for (const node of t.storage.nodes.values()) {
      if (!node.deleted && t.storage.pathOf(node) === path) return node.versions.at(-1)?.content.toString('utf8') ?? null;
    }
    return null;
  };
  /** An artboard's file in the design, by its id: design.json's `files` names it (contracts/design.md, "Marked by design.json"). */
  const artboardFile = (id: string) => `${designPath}/artboards/${(JSON.parse(stored(`${designPath}/design.json`)!) as Json).files[id]}`;

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Larkspur')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    rowan = await join(await t.signUp('Rowan Alder'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    max = await join(await t.signUp('Max Wood'), 'member');
    const customerData = await team(demo.folder, 'indigo', [sam, rowan, dana]);
    const success = await team('Customer success', 'orange', [sam]);
    const finance = await team('Finance', 'red', [rowan]);

    sourceId = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/plugins/databases`)
        .send({ name: demo.name, kind: 'postgres', teamId: customerData.id, connection: demo.connection, schemas: demo.schemas })
        .expect(201)
    ).body.id;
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
    await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200);
    await alex.agent.patch(`/v1/plugins/databases/${sourceId}/rules`).send({ columns: demoRules(Object.fromEntries(audiences.map((a) => [a.name, a.id]))) }).expect(200);
    expect((await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200)).body.check.status).toBe('ready');

    // A design in the Customer data folder, with an artboard of two frames to bind.
    const made = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: `/${demo.folder}`, name: 'Q4 one-pager', template: 'one-pager' }).expect(201)).body as Json;
    designId = made.nodeId;
    designPath = made.path;
    const created = json(
      await call(alex, 'design_create_artboard', {
        path: designPath,
        name: 'Live numbers',
        width: 1200,
        height: 800,
        html:
          '<div data-name="Revenue chart" style="height: 240px;"></div>' +
          '<div data-name="Emails" style="height: 200px;"></div>',
      }),
    );
    board = created.artboard.id;
    const text = (await call(alex, 'design_get_html', { path: designPath, artboard: board })).content[1]!.text!;
    chartOid = /data-oid="([a-z0-9]{6})" data-name="Revenue chart"/.exec(text)![1]!;
    emailsOid = /data-oid="([a-z0-9]{6})" data-name="Emails"/.exec(text)![1]!;
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
    renderer?.server.close();
    if ('child' in worker) {
      worker.child.stdin!.end();
      setTimeout(() => worker.child.kill(), 5_000).unref();
    }
  });

  describe('design_bind_data and design_unbind', () => {
    it('checks the query as the person, and answers column names and a row count only', async () => {
      const bound = json(
        await call(rowan, 'design_bind_data', {
          path: designPath,
          artboard: board,
          oid: chartOid,
          source: demo.name,
          sql: 'select status, sum(amount_cents) / 100 as total from invoices group by status order by status',
          shape: 'bars',
          fields: { label: 'status', value: 'total' },
          format: { style: 'currency', currency: 'usd', compact: true },
          title: 'Invoices by status',
        }),
      );
      expect(bound).toMatchObject({ binding: expect.stringMatching(/^[a-z0-9]{6}$/), columns: ['status', 'total'], rows: expect.any(Number) });
      expect(Object.keys(bound).sort()).toEqual(['binding', 'columns', 'next', 'rows']);
      revenue = bound.binding;

      // Written into the manifest and onto the element.
      const manifest = JSON.parse(stored(`${designPath}/design.json`)!) as Json;
      expect(manifest.bindings[revenue]).toEqual({
        source: sourceId,
        sql: expect.stringContaining('sum(amount_cents)'),
        shape: 'bars',
        fields: { label: 'status', value: 'total' },
        format: { style: 'currency', currency: 'USD', compact: true },
        refresh: 'hourly',
        title: 'Invoices by status',
      });
      expect(stored(artboardFile(board))).toContain(`data-oid="${chartOid}" data-name="Revenue chart" data-bind="${revenue}"`);

      const masked = json(
        await call(alex, 'design_bind_data', {
          path: designPath,
          artboard: board,
          oid: emailsOid,
          source: sourceId,
          sql: 'select number, billing_email from invoices order by number limit 3',
          shape: 'table',
          fields: { label: 'number', value: 'billing_email' },
        }),
      );
      expect(masked.columns).toEqual(['number', 'billing_email']);
      // Never a value, masked or not.
      expect(JSON.stringify(masked)).not.toMatch(/@|•/);
      emails = masked.binding;
    });

    it("refuses a query the person can't run, and fields the query doesn't return", async () => {
      // Dana is in the default audience: amount_cents is hidden from her.
      const hidden = await call(dana, 'design_bind_data', {
        path: designPath,
        artboard: board,
        oid: chartOid,
        source: demo.name,
        sql: 'select status, sum(amount_cents) as total from invoices group by status',
        shape: 'bars',
        fields: { label: 'status', value: 'total' },
      });
      expect(hidden.isError).toBe(true);
      expect(hidden.content[0]!.text).toContain('Unknown column amount_cents');
      const wrongField = await call(rowan, 'design_bind_data', { path: designPath, artboard: board, oid: chartOid, source: demo.name, sql: 'select status from invoices', shape: 'value', fields: { value: 'total' } });
      expect(wrongField.content[0]!.text).toContain('returns no column total');
      // Max can't see the folder the source is in.
      const noSource = await call(max, 'design_bind_data', { path: designPath, artboard: board, oid: chartOid, source: demo.name, sql: 'select 1 as n', shape: 'value', fields: { value: 'n' } });
      expect(noSource.isError).toBe(true);
      // The element's binding stayed as it was.
      expect(stored(artboardFile(board))).toContain(`data-bind="${revenue}"`);
      // A binding the designer can fix: added by hand, as a sync client could.
      const manifest = JSON.parse(stored(`${designPath}/design.json`)!) as Json;
      manifest.bindings[broken] = { source: sourceId, sql: 'select nothing from invoices', shape: 'value', fields: { value: 'nothing' }, refresh: 'manual' };
      json(await call(alex, 'write_file', { path: `${designPath}/design.json`, content: JSON.stringify(manifest, null, 2) }));
    });
  });

  describe('POST /designs/:nodeId/data', () => {
    it('answers each person as their audience sees it', async () => {
      const asRowan = byId((await data(rowan).expect(200)).body);
      expect(asRowan[revenue]).toMatchObject({ status: 'ok', columns: [{ name: 'status', access: 'visible' }, { name: 'total', access: 'visible' }] });
      expect(asRowan[revenue].rows.length).toBeGreaterThan(0);
      expect(asRowan[revenue].rows[0]).toEqual({ status: expect.any(String), total: expect.anything() });
      expect(asRowan[emails].status).toBe('ok');
      expect(asRowan[emails].rows[0].billing_email).toMatch(/^[^•]+@/);
      expect(asRowan[broken]).toMatchObject({ status: 'error', error: 'Unknown column nothing.', rows: [] });

      const asSam = byId((await data(sam).expect(200)).body);
      expect(asSam[revenue]).toMatchObject({ status: 'hidden', rows: [], columns: [] });
      expect(asSam[emails]).toMatchObject({ status: 'masked', columns: [{ name: 'number', access: 'visible' }, { name: 'billing_email', access: 'masked' }] });
      expect(asSam[emails].rows[0].billing_email).toMatch(/•/);
      expect(asSam[emails].rows.map((row: Json) => row.number)).toEqual(asRowan[emails].rows.map((row: Json) => row.number));

      const asDana = byId((await data(dana).expect(200)).body);
      expect(asDana[revenue].status).toBe('hidden');
      expect(asDana[emails].status).toBe('hidden');

      // Max can't open the folder the design is in.
      await data(max).expect(404);
    });

    it('lists the audiences, with member counts and how each sees the columns', async () => {
      const body = (await data(rowan, { bindings: [revenue] }).expect(200)).body as Json;
      expect(body.results).toHaveLength(1);
      expect(body.audiences).toEqual([
        {
          binding: revenue,
          source: { id: sourceId, name: demo.name },
          audiences: [
            expect.objectContaining({ name: 'Support', members: 2, access: 'hidden', yours: false }),
            expect.objectContaining({ name: 'Finance', members: 1, access: 'visible', yours: true }),
            expect.objectContaining({ id: null, name: 'Default', members: 1, access: 'hidden', yours: false }),
          ],
        },
      ]);
      const finance = body.audiences[0].audiences[1] as Json;
      expect(finance.columns).toEqual(expect.arrayContaining([{ table: 'invoices', name: 'amount_cents', access: 'visible' }]));
      // Dana is in the default audience.
      expect((await data(dana, { bindings: [revenue] }).expect(200)).body.audiences[0].audiences[2].yours).toBe(true);
    });

    it('keeps results until the binding refreshes, and refreshes at most once a minute', async () => {
      const first = byId((await data(rowan, { bindings: [revenue] }).expect(200)).body)[revenue];
      const again = byId((await data(rowan, { bindings: [revenue] }).expect(200)).body)[revenue];
      expect(again.refreshedAt).toBe(first.refreshedAt);
      const refreshed = byId((await data(rowan, { bindings: [revenue], refresh: true }).expect(200)).body)[revenue];
      expect(Date.parse(refreshed.refreshedAt)).toBeGreaterThan(Date.parse(first.refreshedAt));
      const tooSoon = byId((await data(rowan, { bindings: [revenue], refresh: true }).expect(200)).body)[revenue];
      expect(tooSoon.refreshedAt).toBe(refreshed.refreshedAt);
      // Another audience has a cache of its own: Sam's answer never comes from Rowan's.
      expect(byId((await data(sam, { bindings: [revenue] }).expect(200)).body)[revenue].status).toBe('hidden');
      // Nothing in Redis holds the rows in the clear.
      const keys = await t.redis.keys(`otterflo:design-data:${sourceId}:*`);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(await t.redis.get(key)).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    });

    it('lets owners and admins preview as someone, never seeing more than they can themselves', async () => {
      const rank: Record<string, number> = { ok: 0, masked: 1, hidden: 2, error: 3 };
      const own = byId((await data(alex).expect(200)).body);
      expect(own[revenue].status).toBe('hidden');
      expect(own[emails].status).toBe('masked');

      // Rowan sees amounts and emails; Alex sees neither amounts nor emails unmasked: the preview keeps Alex's limits.
      const asRowan = (await data(alex, { viewAs: rowan.userId }).expect(200)).body as Json;
      const previewed = byId(asRowan);
      expect(previewed[revenue].status).toBe('hidden');
      expect(previewed[emails].status).toBe('masked');
      expect(previewed[emails].rows[0].billing_email).toMatch(/•/);
      expect(asRowan.audiences.find((a: Json) => a.binding === emails).audiences.find((a: Json) => a.previewing).name).toBe('Finance');

      // Dana sees fewer columns than Alex: the preview is Dana's.
      const asDana = byId((await data(alex, { viewAs: dana.userId }).expect(200)).body);
      expect(asDana[emails].status).toBe('hidden');
      for (const id of [revenue, emails]) {
        expect(rank[previewed[id].status]!).toBeGreaterThanOrEqual(rank[own[id].status]!);
        expect(rank[asDana[id].status]!).toBeGreaterThanOrEqual(rank[own[id].status]!);
      }

      await data(sam, { viewAs: rowan.userId }).expect(403);
      await data(rowan, { viewAs: sam.userId }).expect(403);
      await data(alex, { viewAs: 'nobody-here' }).expect(404);
    });
  });

  describe('POST /designs/:nodeId/export', () => {
    it('draws live values as the caller sees them, through the renderer', async () => {
      const before = renderer!.calls.length;
      const res = await exportAs(rowan, { artboards: [board], format: 'png', scale: 2 }).expect(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['content-disposition']).toContain('filename="Live numbers@2x.png"');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual(PNG);
      const rowanCall = renderer!.calls[before]!;
      expect(rowanCall).toMatchObject({ format: 'png', scale: 2, artboards: [{ id: board, width: 1200, height: 800 }] });
      expect(rowanCall.artboards[0].html).toMatch(/\$\d/);
      expect(rowanCall.artboards[0].html).not.toContain('Hidden for you');

      await exportAs(sam, { artboards: [board], format: 'png' }).expect(200);
      const samCall = renderer!.calls.at(-1)!;
      expect(samCall.artboards[0].html).toContain('Hidden for you');
      expect(samCall.artboards[0].html).not.toMatch(/\$\d/);
      expect(samCall.artboards[0].html).toContain('•');
      // Every call carried a signed token, never the service token.
      expect(renderer!.headers.every((header) => header.startsWith('Bearer ') && !header.includes(SERVICE_TOKEN))).toBe(true);
    });

    it('zips several images, and makes PDFs and slides', async () => {
      const zipped = await exportAs(rowan, { format: 'png' }).expect(200);
      expect(zipped.headers['content-type']).toBe('application/zip');
      expect(zipped.headers['content-disposition']).toContain('Q4 one-pager.zip');
      const names = Object.keys(unzipSync(new Uint8Array(zipped.body)));
      expect(names).toContain('Live numbers.png');
      expect(names.length).toBeGreaterThan(1);

      const pdf = await exportAs(rowan, { format: 'pdf' }).expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(renderer!.calls.at(-1)!.format).toBe('pdf');

      const slides = await exportAs(rowan, { format: 'slides', scale: 2 }).expect(200);
      expect(slides.headers['content-disposition']).toContain('Q4 one-pager.pptx');
      const files = Object.keys(unzipSync(new Uint8Array(slides.body)));
      expect(files.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(names.length);
    });

    it('writes SVG without the renderer', async () => {
      const before = renderer!.calls.length;
      const svg = await exportAs(rowan, { artboards: [board], format: 'svg' }).expect(200);
      expect(renderer!.calls.length).toBe(before);
      expect(svg.headers['content-type']).toBe('image/svg+xml');
      const text = svg.body.toString('utf8');
      expect(text).toContain('<foreignObject');
      expect(text).toMatch(/\$\d/);
    });

    it('saves as the caller, naming files after the artboard and taking " 2" when a name is in use', async () => {
      json(await call(rowan, 'write_file', { path: `/${demo.folder}/exports/readme.md`, content: 'Exports land here.' }));
      const saved = (await rowan.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ artboards: [board], format: 'png', scale: 2, saveTo: `/${demo.folder}/exports` }).expect(201)).body;
      expect(saved.files).toEqual([{ path: `/${demo.folder}/exports/Live numbers@2x.png`, nodeId: expect.any(String) }]);
      const again = (await rowan.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ artboards: [board], format: 'png', scale: 2, saveTo: `/${demo.folder}/exports` }).expect(201)).body;
      expect(again.files[0].path).toBe(`/${demo.folder}/exports/Live numbers 2@2x.png`);
      // A folder Sam can't see, and the inside of a design.
      await sam.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ format: 'svg', saveTo: '/Finance' }).expect(404);
      await rowan.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ format: 'svg', saveTo: designPath }).expect(400);
    });

    it("refuses those who can't see the design, and exports past the limits", async () => {
      await exportAs(max, { format: 'png' }).expect(404);
      await rowan.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ format: 'gif' }).expect(400);
      await rowan.agent
        .post(`/v1/workspaces/${ws}/designs/${designId}/export`)
        .send({ format: 'png', artboards: Array.from({ length: 51 }, (_, i) => `a${String(i).padStart(7, '0')}`) })
        .expect(400);
      await rowan.agent.post(`/v1/workspaces/${ws}/designs/${designId}/export`).send({ format: 'png', artboards: ['zzzzzzzz'] }).expect(404);
    });
  });

  describe('design_screenshot', () => {
    it('answers a PNG, drawing bound elements as placeholders', async () => {
      const shot = await call(rowan, 'design_screenshot', { path: designPath, artboard: board, scale: 2 });
      expect(shot.isError, shot.content[0]?.text).toBeFalsy();
      expect(shot.content[0]).toEqual({ type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' });
      expect(JSON.parse(shot.content[1]!.text!)).toMatchObject({ artboard: board, name: 'Live numbers', width: 2400, height: 1600 });
      const sent = renderer!.calls.at(-1)!;
      expect(sent).toMatchObject({ format: 'png', scale: 2, maxSide: 2048 });
      expect(sent.artboards[0].html).toContain('Live data');
      // Placeholders only: no amounts, no emails (the dots are the placeholder's own).
      expect(sent.artboards[0].html).not.toMatch(/\$\d|@/);
      expect(sent.artboards[0].html).not.toContain('Hidden for you');

      const element = await call(rowan, 'design_screenshot', { path: designPath, artboard: 'Live numbers', oid: chartOid });
      expect(element.isError).toBeFalsy();
      expect(renderer!.calls.at(-1)!.artboards[0].oid).toBe(chartOid);
      const missing = await call(rowan, 'design_screenshot', { path: designPath, artboard: board, oid: 'zzzzzz' });
      expect(missing.content[0]!.text).toContain('No element zzzzzz');
    });
  });

  describe('design_unbind', () => {
    it('takes the binding off the element, and out of the design once nothing uses it', async () => {
      expect(json(await call(rowan, 'design_unbind', { path: designPath, artboard: board, oid: chartOid }))).toEqual({ unbound: true, binding: revenue });
      expect(stored(artboardFile(board))).not.toContain(`data-bind="${revenue}"`);
      const manifest = JSON.parse(stored(`${designPath}/design.json`)!) as Json;
      expect(manifest.bindings[revenue]).toBeUndefined();
      expect(manifest.bindings[emails]).toBeDefined();
      expect(json(await call(rowan, 'design_unbind', { path: designPath, artboard: board, oid: chartOid }))).toMatchObject({ unbound: false });
    });
  });
});
