// Office files and PDFs (contracts/documents.md): read_document and convert_document as a person
// over MCP and as a run with its rules (an Ask, approved; Accept edits; a task run's team), new
// versions recorded as "<agent> for <person>", PDFs through a fake renderer that checks the API's
// call tokens (as test/design-data-export.e2e-spec.ts does), and search finding words inside a
// .docx and a .pdf. The parsing runs in real document workers.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { docxFile, minimalPdf, p, xlsxFile } from '../src/documents/lib/__tests__/fixtures.js';
import { deriveRendererKey } from '../src/design-export/lib/renderer-auth.js';
import { allowKeyWrites, eventually, startTestApp, takeBackKeyWrites, type TestApp } from './setup/test-app.js';
import { SERVICE_TOKEN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/** A renderer that checks the API's tokens and records each call; it prints the call's text as a one-page PDF. */
async function fakeRenderer(): Promise<{ server: Server; url: string; calls: Json[] }> {
  const key = deriveRendererKey(SERVICE_TOKEN);
  const calls: Json[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const [header, claims, signature] = (req.headers.authorization ?? '').replace(/^Bearer /, '').split('.');
      if (!signature || createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url') !== signature) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'unauthorized', message: 'no' } }));
        return;
      }
      const call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Json;
      calls.push(call);
      const lines = String(call.artboards[0].html)
        .replace(/<\/(h\d|p|li|tr|div)>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const pdf = Buffer.from(minimalPdf([lines]));
      res.writeHead(200, { 'content-type': 'application/pdf', 'x-otterflo-pages': '1' }).end(pdf);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

const renderer = await fakeRenderer();
process.env.RENDERER_URL = renderer.url;

describe('documents (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  let general: Json;
  let finance: Json;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const upload = async (rootId: string, name: string, content: Uint8Array | string, type: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${storageUrl}/v1/files?parentId=${rootId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': type },
      body: typeof content === 'string' ? content : Buffer.from(content),
    });
    expect(res.status).toBe(201);
  };
  /** An MCP client: an API key on the public /mcp, or a run token on the gateway's path. */
  const connect = async (credential: string, path = '/mcp', name = 'claude-code') => {
    const client = new Client({ name, version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const search = async (person: Person, q: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent(q)}`).expect(200)).body as Json;
  const found = (body: Json) => (body.results as Json[]).map((r) => `${r.kind}:${r.path}`).sort();

  // Runs, played by the test as the runner would.
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const pending = async () => (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  /** A task run in `team`'s folder that has started, with its run token. */
  const startedRun = async (team: Json, body: Json = { agent: 'otterflo' }) => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, title: `Investor update ${randomUUID().slice(0, 6)}` }).expect(201)).body.id as string;
    const created = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send(body).expect(201)).body as Json;
    await emit(created.id, 'run.started', { run: created });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${created.id}`).expect(200)).body.status === 'running' ? true : undefined));
    return { runId: created.id as string, token: (await contextOf(created.id)).mcp.token as string };
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    // Keys follow their person's rules, under which writes ask: allowed here, until the run rules' test.
    await allowKeyWrites(alex.agent, ws);
    await allowKeyWrites(sam.agent, ws);
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;

    await upload(
      finance.rootId,
      'Q4 budget.xlsx',
      xlsxFile([{ name: 'Summary', data: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>120000</v></c></row>' }], ['Month', 'Revenue', 'October']),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await upload(finance.rootId, 'Seed deck.pdf', minimalPdf([['Acme seed deck', 'The quokka market is large'], ['Use of funds']]), 'application/pdf');
    await upload(finance.rootId, 'Board memo.docx', docxFile(p('Board memo', { style: 'Heading1' }) + p('The wombat plan was approved.')), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    await upload(general.rootId, 'Notes.pdf', minimalPdf([['General notes about the narwhal offsite']]), 'application/pdf');
  });
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
  });
  afterAll(async () => {
    await t?.close();
    renderer.server.close();
  });

  it('reads spreadsheets, PDFs and Word files as the key owner, each only where they may', async () => {
    const claude = await connect(alex.key);
    const sheet = await call(claude, 'read_document', { path: '/Finance/Q4 budget.xlsx' });
    expect(json(sheet)).toMatchObject({ path: '/Finance/Q4 budget.xlsx', version: 1, format: 'xlsx', sheets: [{ name: 'Summary', range: 'A1:B2', rows: 2, columns: 2 }], truncated: false });
    expect(sheet.content[1]!.text).toBe('## Sheet: Summary (A1:B2)\n\n|   | A | B |\n|---|---|---|\n| 1 | Month | Revenue |\n| 2 | October | 120000 |');

    const deck = await call(claude, 'read_document', { path: '/Finance/Seed deck.pdf', pages: '2' });
    expect(json(deck)).toMatchObject({ format: 'pdf', pages: 2, shown: 'pages 2' });
    expect(deck.content[1]!.text).toBe('## Page 2\n\nUse of funds');
    const memo = await call(claude, 'read_document', { path: '/Finance/Board memo.docx' });
    expect(memo.content[1]!.text).toBe('# Board memo\n\nThe wombat plan was approved.');
    expect(errorOf(await call(claude, 'read_document', { path: '/Finance/Seed deck.pdf', sheet: 'Q4' }))).toContain('sheet and rows are for spreadsheets');

    // Sam can't open Finance: the file isn't there for him.
    const forSam = await connect(sam.key);
    expect(errorOf(await call(forSam, 'read_document', { path: '/Finance/Seed deck.pdf' }))).toMatch(/Nothing at|access|No file/);
    expect((await call(forSam, 'read_document', { path: '/General/Notes.pdf' })).content[1]!.text).toContain('narwhal offsite');
  });

  it('converts Markdown, CSV and slides as new files, then new versions, saved as "<agent> for <person>"', async () => {
    const claude = await connect(alex.key);
    json(await call(claude, 'write_file', { path: '/Finance/update.md', content: '# Investor update\n\nRevenue grew **40%**. The platypus launch is next.\n\n- Hired Dana Brooks\n' }));
    const first = json(await call(claude, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Investor update.docx' }));
    expect(first).toEqual({ path: '/Finance/Investor update.docx', version: 1, size: expect.any(Number), created: true, from: '/Finance/update.md', format: 'docx' });
    const again = json(await call(claude, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Investor update.docx' }));
    expect(again).toMatchObject({ version: 2, created: false });
    const versions = json(await call(claude, 'list_versions', { path: '/Finance/Investor update.docx' }));
    expect(versions.versions.map((v: Json) => v.by)).toEqual(['Claude Code for Alex Morgan', 'Claude Code for Alex Morgan']);
    const read = await call(claude, 'read_document', { path: '/Finance/Investor update.docx' });
    expect(read.content[1]!.text).toBe('# Investor update\n\nRevenue grew 40%. The platypus launch is next.\n\n- Hired Dana Brooks');
    const files = json(await call(claude, 'list_files', { path: '/Finance' }));
    expect(files.entries.find((entry: Json) => entry.path === '/Finance/Investor update.docx').mediaType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');

    json(await call(claude, 'write_file', { path: '/Finance/cash.csv', content: 'Month,Cash\nOctober,1200000\nNovember,1100000\n' }));
    expect(json(await call(claude, 'convert_document', { path: '/Finance/cash.csv', to: 'xlsx', outputPath: '/Finance/Reports/Cash.xlsx' }))).toMatchObject({ created: true, sheets: 1 });
    expect((await call(claude, 'read_document', { path: '/Finance/Reports/Cash.xlsx' })).content[1]!.text).toContain('| 3 | November | 1100000 |');
    json(await call(claude, 'write_file', { path: '/Finance/deck.md', content: '# Acme seed deck\n\n---\n\n# Traction\n\n- 40% growth\n' }));
    expect(json(await call(claude, 'convert_document', { path: '/Finance/deck.md', to: 'pptx', outputPath: '/Finance/Seed deck v2.pptx' }))).toMatchObject({ slides: 2 });
    expect((await call(claude, 'read_document', { path: '/Finance/Seed deck v2.pptx', pages: '2' })).content[1]!.text).toBe('## Slide 2: Traction\n\n- 40% growth');

    expect(errorOf(await call(claude, 'convert_document', { path: '/Finance/cash.csv', to: 'docx', outputPath: '/Finance/cash.docx' }))).toBe('cash.csv can become .xlsx, not .docx.');
    expect(errorOf(await call(claude, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/update.pdf' }))).toContain('must end in .docx');
    // Sam can't write to Finance.
    const forSam = await connect(sam.key);
    json(await call(forSam, 'write_file', { path: '/General/sam.md', content: '# Hi' }));
    expect(errorOf(await call(forSam, 'convert_document', { path: '/General/sam.md', to: 'docx', outputPath: '/Finance/sam.docx' }))).toMatch(/team folder|access/);
  });

  it('prints PDFs through the renderer, with its own key, as paged documents', async () => {
    const claude = await connect(alex.key);
    json(await call(claude, 'write_file', { path: '/Finance/letter.html', content: '<h1>Letter to investors</h1><p>Thank you for the axolotl round.</p><script>alert(1)</script>' }));
    const before = renderer.calls.length;
    const saved = json(await call(claude, 'convert_document', { path: '/Finance/letter.html', to: 'pdf', outputPath: '/Finance/Letter.pdf', pageSize: 'a4' }));
    expect(saved).toMatchObject({ path: '/Finance/Letter.pdf', created: true, format: 'pdf', pages: 1, from: '/Finance/letter.html' });
    expect(renderer.calls).toHaveLength(before + 1);
    const sent = renderer.calls.at(-1)!;
    expect(sent).toMatchObject({ format: 'pdf', page: { size: 'a4', margin: 72 }, artboards: [{ id: 'document', height: null }] });
    expect(sent.artboards[0].html).toContain('<h1>Letter to investors</h1>');
    expect(sent.artboards[0].html).not.toContain('script');
    expect(sent.css).toContain('[data-name="code-block"]');
    const read = await call(claude, 'read_document', { path: '/Finance/Letter.pdf' });
    expect(read.content[1]!.text).toBe('## Page 1\n\nLetter to investors\nThank you for the axolotl round.');
  });

  it('finds the words inside a .docx and a .pdf, for those who may open them', async () => {
    const finds = (person: Person, q: string, what: string) => eventually(async () => (found(await search(person, q)).includes(what) ? true : undefined), 20_000);
    await finds(alex, 'wombat', 'file:/Finance/Board memo.docx');
    await finds(alex, 'quokka', 'file:/Finance/Seed deck.pdf');
    // The files the tools made are indexed as they are saved.
    await finds(alex, 'platypus', 'file:/Finance/Investor update.docx');
    await finds(alex, 'axolotl', 'file:/Finance/Letter.pdf');
    const hit = (await search(alex, 'quokka')).results.find((r: Json) => r.path === '/Finance/Seed deck.pdf') as Json;
    expect(hit).toMatchObject({ kind: 'file', title: 'Seed deck.pdf', matchedIn: 'content' });
    expect(hit.snippet.some((part: Json) => part.hit && /quokka/i.test(part.text))).toBe(true);
    // Sam can't open Finance; he finds General's PDF.
    expect(found(await search(sam, 'wombat'))).toEqual([]);
    expect(found(await search(sam, 'quokka'))).toEqual([]);
    await finds(sam, 'narwhal', 'file:/General/Notes.pdf');
  });

  it('follows the run rules: reading runs, converting asks in Ask before changes and saves once allowed, Accept edits runs it, and a task run keeps to its team', async () => {
    // Alex's runs follow Alex's rules: back to the default. Converting runs in Auto; in Ask before changes it asks.
    await takeBackKeyWrites(alex.agent, ws);
    const asked = await startedRun(finance, { agent: 'otterflo', mode: 'ask_before_changes' });
    const sandbox = await connect(asked.token, '/internal/mcp', 'otterflo-agent');
    expect(json(await call(sandbox, 'read_document', { path: '/Finance/Q4 budget.xlsx' }))).toMatchObject({ format: 'xlsx' });
    const held = call(sandbox, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Approved update.docx' });
    const card = await eventually(async () => (await pending()).find((c) => c.tool === 'convert_document' && c.runId === asked.runId && c.expiresAt));
    expect(card).toMatchObject({ title: 'Save Approved update.docx', details: expect.stringContaining('wants to save /Finance/Approved update.docx, made from /Finance/update.md.') });
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    expect(json(await held)).toMatchObject({ path: '/Finance/Approved update.docx', created: true });
    const versions = json(await call(sandbox, 'list_versions', { path: '/Finance/Approved update.docx' }));
    expect(versions.versions[0].by).toBe('Otterflo for Alex Morgan');
    // Outside its task's team folder, nothing to read.
    expect(errorOf(await call(sandbox, 'read_document', { path: '/General/Notes.pdf' }))).toMatch(/Nothing at|access|team folder|No file/);
    await alex.agent.post(`/v1/runs/${asked.runId}/stop`).expect(202);

    const edits = await startedRun(finance, { agent: 'otterflo', mode: 'accept_edits' });
    expect((await contextOf(edits.runId)).rules).toMatchObject({ convert_document: 'allowed' });
    const editing = await connect(edits.token, '/internal/mcp', 'otterflo-agent');
    expect(json(await call(editing, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Approved update.docx' }))).toMatchObject({ version: 2, created: false });
    expect((await pending()).filter((c) => c.runId === edits.runId)).toEqual([]);
    // Nor anywhere to save outside it.
    expect(errorOf(await call(editing, 'convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/General/update.docx' }))).toMatch(/team folder|access/);
    await alex.agent.post(`/v1/runs/${edits.runId}/stop`).expect(202);
  }, 60_000);
});
