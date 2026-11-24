// Search (contracts/search.md): files, tasks and chats, each person finding only what they may
// open; a shared chat's hidden parts never matching, in hits, snippets, order or counts; the
// index following storage change events; the MCP tools `search` and `grep_files` with run
// tokens; and the backfill. The test plays the agent runner where it needs one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SearchBackfillService } from '../src/search/services/search-backfill.service.js';
import type { MockStorage } from './mock-storage/mock-storage.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

/**
 * The storage service's `POST /v1/grep`, played by the mock for these tests: the same request and
 * answer, files limited to the token's readable roots. Its limits and regex engine are tested in
 * apps/storage (tests/grep.rs).
 */
function addGrep(storage: MockStorage): void {
  type Node = { id: string; kind: string; rootId: string; versions: Array<{ content: Buffer }> };
  const mock = storage as unknown as {
    route: (method: string, url: URL, req: IncomingMessage, body: Buffer) => Promise<unknown>;
    authenticate: (req: IncomingMessage) => Promise<{ roots: Record<string, string[]> }>;
    node: (access: unknown, id: string, action: string) => Node;
    visible: (access: unknown) => Node[];
    isBelow: (node: Node, folder: Node) => boolean;
    can: (access: unknown, rootId: string, action: string) => boolean;
    view: (node: Node) => { path: string };
  };
  const route = mock.route.bind(storage);
  mock.route = async (method, url, req, body) => {
    if (method !== 'POST' || url.pathname !== '/v1/grep') return route(method, url, req, body);
    const access = await mock.authenticate.call(storage, req);
    const input = JSON.parse(body.toString('utf8') || '{}') as { under?: string; pattern: string; ignoreCase?: boolean; maxMatches?: number };
    const base = input.under ? mock.node.call(storage, access, input.under, 'read') : null;
    const files = mock.visible
      .call(storage, access)
      .filter((node) => node.kind === 'file' && mock.can.call(storage, access, node.rootId, 'read'))
      .filter((node) => !base || node.id === base.id || mock.isBelow.call(storage, node, base));
    const regex = new RegExp(input.pattern, input.ignoreCase ? 'i' : '');
    const matches: Json[] = [];
    for (const node of files) {
      const path = mock.view.call(storage, node).path;
      node.versions.at(-1)!.content.toString('utf8').split('\n').forEach((line, index) => {
        const found = regex.exec(line);
        if (found) matches.push({ nodeId: node.id, path, line: index + 1, column: found.index + 1, text: line });
      });
    }
    const max = input.maxMatches ?? 100;
    return [200, { matches: matches.slice(0, max), filesSearched: files.length, filesSkipped: 0, bytesSearched: 0, truncated: matches.length > max, stoppedBy: matches.length > max ? 'matches' : null }];
  };
}

describe('search (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every folder. */
  let priya: Person;
  /** Member of General and Marketing. */
  let sam: Person;
  /** Member of General and Finance. */
  let lena: Person;
  /** Admin: every folder, but no chat is shared with them. */
  let dana: Person;
  let general: Json;
  let finance: Json;
  let marketing: Json;
  let reviewChat: string;
  let financeTask: string;
  let marketingTask: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const tokenOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const upload = async (parentId: string, name: string, content: string | Buffer, type = 'text/markdown') => {
    const res = await fetch(`${storageUrl}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await tokenOf(priya)}`, 'content-type': type },
      body: content,
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const storageCall = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${storageUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${await tokenOf(priya)}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    expect(res.status).toBeLessThan(300);
    return res.status === 204 ? null : ((await res.json()) as Json);
  };
  const search = async (person: Person, q: string, query = '', status = 200) =>
    (await person.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent(q)}${query}`).expect(status)).body as Json;
  const found = (body: Json) => (body.results as Json[]).map((r) => (r.kind === 'chat' ? `chat:${r.title}` : `${r.kind}:${r.path}`)).sort();
  const until = <T>(check: () => Promise<T | undefined>) => eventually(check, 15_000);
  const finds = (person: Person, q: string, what: string) => until(async () => (found(await search(person, q)).includes(what) ? true : undefined));
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string) => (await priya.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const started = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
    return (await contextOf(runId)).mcp.token as string;
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).status === 'finished' ? true : undefined));
  };
  const connect = async (credential: string) => {
    const client = new Client({ name: 'opencode', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  /** The index has applied every change event so far. */
  const quiet = () =>
    until(async () => {
      const groups = (await t.redis.xinfo('GROUPS', 'otterflo:changes')) as unknown[][];
      const group = groups.map((fields) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]]))).find((g) => g.name === 'api-search');
      return group && Number(group.pending) === 0 && Number(group.lag ?? 0) === 0 ? true : undefined;
    });
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };

  beforeAll(async () => {
    t = await startTestApp();
    addGrep(t.storage);
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Priya Shah');
    ws = (await t.createWorkspace(owner.agent, 'Northwind')).id;
    priya = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Okafor'), 'member');
    lena = await join(await t.signUp('Lena Fischer'), 'member');
    dana = await join(await t.signUp('Dana Reyes'), 'admin');
    general = ((await priya.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await priya.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await priya.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await priya.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: lena.userId }).expect(204);
    await priya.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);

    await upload(general.rootId, 'plan.md', '# Spring plan\nThe launch goes out in May.');
    await upload(finance.rootId, 'q4.md', 'Revenue forecast for Q4.\nThe budget is 12k.');
    await upload(marketing.rootId, 'brief.md', 'Campaign brief: keep the budget small.');
    await upload(general.rootId, 'budget-logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'image/png');

    financeTask = (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Close the books', description: 'Reconcile every account.' }).expect(201)).body.id;
    marketingTask = (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Budget review', description: 'Check the forecast.' }).expect(201)).body.id;
    await priya.agent.post(`/v1/tasks/${financeTask}/comments?workspaceId=${ws}`).send({ content: 'The budget was approved by the board.' }).expect(201);

    // A chat shared with Sam, whose agent read a Finance file before it answered: that answer is
    // hidden from Sam, who can't open Finance.
    reviewChat = (await priya.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Q4 review' }).expect(201)).body.id;
    await priya.agent.put(`/v1/chats/${reviewChat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const runId = (await priya.agent.post(`/v1/chats/${reviewChat}/messages`).send({ content: 'What does the budget look like?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await started(runId);
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'Revenue is on track. The acquisition of Zephyr Corp closes in Q4.' });
    await finish(runId);

    // Everything above is in the index.
    await finds(priya, 'zephyr', 'chat:Q4 review');
    await finds(priya, 'approved', `task:/Finance/tasks/${financeTask} Close the books.md`);
    await finds(priya, 'campaign', 'file:/Marketing/brief.md');
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('finds files, tasks and chats, each person only in what they may open', async () => {
    expect(found(await search(priya, 'budget'))).toEqual([
      'chat:Q4 review',
      'file:/Finance/q4.md',
      'file:/General/budget-logo.png',
      'file:/Marketing/brief.md',
      `task:/Finance/tasks/${financeTask} Close the books.md`,
      `task:/Marketing/tasks/${marketingTask} Budget review.md`,
    ]);
    // Sam: General, Marketing, and the chat shared with him (his part of it).
    expect(found(await search(sam, 'budget'))).toEqual([
      'chat:Q4 review',
      'file:/General/budget-logo.png',
      'file:/Marketing/brief.md',
      `task:/Marketing/tasks/${marketingTask} Budget review.md`,
    ]);
    // Lena: General and Finance; the comment finds its task. No chat is shared with her.
    const forLena = await search(lena, 'budget');
    expect(found(forLena)).toEqual(['file:/Finance/q4.md', 'file:/General/budget-logo.png', `task:/Finance/tasks/${financeTask} Close the books.md`]);
    // Dana opens every folder, but chats aren't folders: none is shared with her.
    expect(found(await search(dana, 'budget')).filter((what) => what.startsWith('chat:'))).toEqual([]);

    // Words match as you type them, in any case, with punctuation tying pieces.
    expect(found(await search(lena, 'BUD'))).toEqual(found(forLena));
    expect(found(await search(priya, 'q4.md'))).toEqual(['file:/Finance/q4.md']);
    expect(found(await search(priya, `${financeTask.toLowerCase()}`))).toEqual([`task:/Finance/tasks/${financeTask} Close the books.md`]);
    // Every word must match.
    expect(found(await search(priya, 'budget campaign'))).toEqual(['file:/Marketing/brief.md']);

    // What a result says, and where its hit is.
    const brief = (await search(sam, 'small budget')).results[0] as Json;
    expect(brief).toMatchObject({ kind: 'file', title: 'brief.md', path: '/Marketing/brief.md', teamId: marketing.id, matchedIn: 'content', chatId: null, taskId: null });
    expect(brief.snippet).toEqual([{ text: 'Campaign brief: keep the ' }, { text: 'budget', hit: true }, { text: ' ' }, { text: 'small', hit: true }, { text: '.' }]);
    const comment = (await search(lena, 'approved')).results[0] as Json;
    expect(comment).toMatchObject({ kind: 'task', taskId: financeTask, teamId: finance.id, status: 'todo', matchedIn: 'comment', commentId: expect.any(String) });
    expect((await search(sam, 'approved')).results).toEqual([]);
    const task = (await search(sam, 'review')).results.find((r: Json) => r.kind === 'task') as Json;
    expect(task).toMatchObject({ taskId: marketingTask, title: 'Budget review', matchedIn: 'title' });
    // The binary file is found by its name only.
    expect((await search(priya, 'budget logo')).results[0]).toMatchObject({ title: 'budget-logo.png', matchedIn: 'name' });

    // Kinds and teams.
    expect(found(await search(priya, 'budget', '&kind=task,chat'))).toEqual([
      'chat:Q4 review',
      `task:/Finance/tasks/${financeTask} Close the books.md`,
      `task:/Marketing/tasks/${marketingTask} Budget review.md`,
    ]);
    expect(found(await search(sam, 'budget', `&team=${marketing.id}`))).toEqual(['file:/Marketing/brief.md', `task:/Marketing/tasks/${marketingTask} Budget review.md`]);
    expect((await search(sam, 'budget', `&team=${finance.id}`, 403)).error.code).toBe('forbidden');
    await search(sam, 'budget', '&team=00000000-0000-4000-8000-000000000000', 404);
    await search(sam, '!!!', '', 400);
    await search(sam, 'budget', '&kind=folder', 400);
    await search(sam, 'budget', '&cursor=bogus', 400);

    // Pages: the same results, each once, in order.
    const all = (await search(priya, 'budget')).results as Json[];
    const paged: Json[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = await search(priya, 'budget', `&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(page.results.length).toBeLessThanOrEqual(2);
      paged.push(...page.results);
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(all);

    // Nobody outside the workspace.
    const outsider = await t.signUp('Olga Berg');
    await outsider.agent.get(`/v1/workspaces/${ws}/search?q=budget`).expect(404);
  });

  it("never matches a shared chat's hidden parts: no hit, no snippet, no count", async () => {
    // Priya, who opens Finance, finds the agent's answer.
    const forPriya = (await search(priya, 'acquisition')).results as Json[];
    expect(forPriya).toHaveLength(1);
    expect(forPriya[0]).toMatchObject({ kind: 'chat', chatId: reviewChat, title: 'Q4 review', matchedIn: 'message', messageId: expect.any(String) });
    expect(JSON.stringify(forPriya[0].snippet)).toContain('Zephyr');

    // Sam reads the chat but not that answer: it is not a result, and nothing says it was left out.
    const forSam = await search(sam, 'acquisition zephyr');
    expect(forSam).toEqual({ results: [], nextCursor: null });
    // The chat's title and Sam's own view of it still match, from the parts he sees only.
    const titled = await search(sam, 'q4');
    const chat = (titled.results as Json[]).find((r) => r.kind === 'chat')!;
    expect(chat).toMatchObject({ chatId: reviewChat, matchedIn: 'title', messageId: null });
    expect(JSON.stringify(titled)).not.toMatch(/Zephyr|acquisition|Revenue is on track/);
    // A word in both his part and the hidden part: his message is the hit.
    const both = (await search(sam, 'budget', '&kind=chat')).results as Json[];
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ matchedIn: 'message' });
    expect(JSON.stringify(both)).not.toMatch(/Zephyr|acquisition/);
    // Nothing in an answer counts what was left out.
    expect(Object.keys(forSam).sort()).toEqual(['nextCursor', 'results']);

    // Once Lena, who opens Finance, is in the chat, the answer is hers to find; out again, it isn't.
    await priya.agent.put(`/v1/chats/${reviewChat}/members`).send({ people: [{ userId: lena.userId, access: 'view' }] }).expect(200);
    expect(found(await search(lena, 'acquisition'))).toEqual(['chat:Q4 review']);
    await priya.agent.delete(`/v1/chats/${reviewChat}/members/${lena.userId}`).expect(204);
    expect(found(await search(lena, 'acquisition'))).toEqual([]);
    // Taking Sam out of Marketing applies at once too.
    await priya.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect(found(await search(sam, 'campaign'))).toEqual([]);
    await priya.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
  });

  it('follows storage: renames, folder renames, moves out of a folder and deletes', async () => {
    const drafts = await storageCall('POST', '/v1/nodes', { parentId: general.rootId, name: 'Drafts', kind: 'folder' });
    const note = await upload(drafts!.id, 'note.md', 'A quokka sighting.');
    await finds(priya, 'quokka', 'file:/General/Drafts/note.md');

    await storageCall('PATCH', `/v1/nodes/${note.id}`, { name: 'wildlife.md' });
    await finds(priya, 'wildlife', 'file:/General/Drafts/wildlife.md');
    expect(found(await search(priya, 'quokka'))).toEqual(['file:/General/Drafts/wildlife.md']);

    await storageCall('PATCH', `/v1/nodes/${drafts!.id}`, { name: 'Field notes' });
    await finds(priya, 'quokka', 'file:/General/Field notes/wildlife.md');

    // A changed file is read again.
    await fetch(`${storageUrl}/v1/nodes/${note.id}/content?baseVersion=1`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${await tokenOf(priya)}`, 'content-type': 'text/markdown' },
      body: 'Now a wombat.',
    });
    await finds(priya, 'wombat', 'file:/General/Field notes/wildlife.md');
    expect(found(await search(priya, 'quokka'))).toEqual([]);

    await storageCall('DELETE', `/v1/nodes/${drafts!.id}`);
    await until(async () => (found(await search(priya, 'wombat')).length === 0 ? true : undefined));
  });

  it('gives agents search and grep_files, as the run reaches', async () => {
    // A Marketing task's run: its team's folder only, and no chats.
    const taskRun = (await priya.agent.post(`/v1/tasks/${marketingTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const agent = await connect(await started(taskRun));
    const tools = (await agent.listTools()).tools.map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(['search', 'grep_files']));
    const result = json(await call(agent, 'search', { query: 'budget' }));
    expect(result.results.map((r: Json) => r.path ?? r.kind).sort()).toEqual(['/Marketing/brief.md', `/Marketing/tasks/${marketingTask} Budget review.md`]);
    expect(result.results[0]).toMatchObject({ team: 'Marketing', snippet: expect.any(String) });
    expect(errorOf(await call(agent, 'search', { query: 'budget', team: 'Finance' }))).toMatch(/Marketing team only/);
    expect(json(await call(agent, 'search', { query: 'zephyr', kind: ['chat'] })).results).toEqual([]);
    // grep_files reads through the run's storage token: Marketing's folder alone.
    const grep = json(await call(agent, 'grep_files', { pattern: 'budget|forecast', ignoreCase: true }));
    expect([...new Set(grep.matches.map((m: Json) => m.path))]).toEqual(['/Marketing/brief.md', `/Marketing/tasks/${marketingTask} Budget review.md`]);
    expect(t.storage.seenAccess.filter((access) => access.author.agent?.id === 'otterflo').at(-1)!.roots).toEqual({
      [marketing.rootId]: ['list', 'read', 'write'],
    });
    expect(errorOf(await call(agent, 'grep_files', { pattern: 'Revenue', path: '/Finance' }))).toMatch(/^Nothing at \/Finance/);
    await finish(taskRun);

    // Sam's chat run: what Sam finds, but chats only this one.
    const own = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Budget questions' }).expect(201)).body.id as string;
    const chatRun = (await sam.agent.post(`/v1/chats/${own}/messages`).send({ content: 'Where is the budget brief?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const helper = await connect(await started(chatRun));
    const seen = json(await call(helper, 'search', { query: 'budget' }));
    const chats = seen.results.filter((r: Json) => r.kind === 'chat');
    expect(chats.map((r: Json) => r.chatId)).toEqual([own]);
    expect(seen.results.map((r: Json) => r.path).filter(Boolean).sort()).toEqual([
      '/General/budget-logo.png',
      '/Marketing/brief.md',
      `/Marketing/tasks/${marketingTask} Budget review.md`,
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/Q4 review|Zephyr/);
    const grepAll = json(await call(helper, 'grep_files', { pattern: 'Revenue' }));
    expect(grepAll.matches).toEqual([]);
    await finish(chatRun);

    // A person's own MCP client finds what they find, chats included.
    const client = await connect(priya.key);
    const zephyr = json(await call(client, 'search', { query: 'zephyr' })).results as Json[];
    expect(zephyr).toEqual([expect.objectContaining({ kind: 'chat', title: 'Q4 review', chatId: reviewChat, matchedIn: 'message' })]);
    expect(zephyr[0]!.snippet).toContain('Zephyr');
    expect(json(await call(client, 'grep_files', { pattern: 'Revenue', path: '/Finance' })).matches).toEqual([
      { path: '/Finance/q4.md', line: 1, column: 1, text: 'Revenue forecast for Q4.' },
    ]);
  });

  it('backfills a workspace, and does it again without changing anything', async () => {
    const backfill = t.app.get(SearchBackfillService);
    // The task run's end moves its task to In review: let that, and every change event, land first.
    await until(async () => ((await priya.agent.get(`/v1/tasks/${marketingTask}?workspaceId=${ws}`).expect(200)).body.status === 'in_review' ? true : undefined));
    await quiet();
    const rows = async () =>
      (await t.db.query(`SELECT kind, source_id, part, title, path, body FROM search_documents WHERE workspace_id = $1 ORDER BY kind, source_id, part`, [ws])).rows;
    const before = await rows();
    expect(before.length).toBeGreaterThan(0);

    // An index that lost everything is rebuilt as it was.
    await t.db.query(`DELETE FROM search_documents WHERE workspace_id = $1`, [ws]);
    expect(found(await search(priya, 'budget'))).toEqual([]);
    const first = await backfill.backfill(ws);
    expect(first).toMatchObject({ failed: 0, chats: expect.any(Number), messages: expect.any(Number), comments: 1 });
    expect(await rows()).toEqual(before);
    expect(found(await search(sam, 'budget'))).toContain('file:/Marketing/brief.md');

    // Again: nothing changes, nothing is read twice that didn't change.
    const second = await backfill.backfill(ws);
    expect(second).toMatchObject({ failed: 0, removed: 0, messages: 0, comments: 0 });
    expect(await rows()).toEqual(before);

    // A row for a file that is gone goes; one written by a change event while the backfill ran stays.
    const ghost = async (path: string, indexedAt: string) => {
      const id = randomUUID();
      await t.db.query(
        `INSERT INTO search_documents (workspace_id, kind, source_id, part, node_id, root_id, title, path, body, tsv, updated_at, indexed_at)
         VALUES ($1, 'file', $2::text, 0, $2::uuid, $3, 'ghost.md', $4, 'ghost', to_tsvector('simple', 'ghost'), now(), now() + $5::interval)`,
        [ws, id, finance.rootId, path, indexedAt],
      );
      return id;
    };
    await ghost('/Finance/gone.md', '-1 hour');
    const meanwhile = await ghost('/Finance/meanwhile.md', '1 hour');
    expect(found(await search(priya, 'ghost'))).toEqual(['file:/Finance/gone.md', 'file:/Finance/meanwhile.md']);
    expect((await backfill.backfill(ws))!.removed).toBe(1);
    expect(found(await search(priya, 'ghost'))).toEqual(['file:/Finance/meanwhile.md']);
    await t.db.query(`DELETE FROM search_documents WHERE node_id = $1`, [meanwhile]);
    expect(await t.db.query(`SELECT index_version, lease_until FROM search_state WHERE workspace_id = $1`, [ws]).then((r) => r.rows[0])).toEqual({
      index_version: 1,
      lease_until: null,
    });

    // The reindex endpoint: owners and admins.
    await sam.agent.post(`/v1/workspaces/${ws}/search/reindex`).expect(403);
    expect((await priya.agent.post(`/v1/workspaces/${ws}/search/reindex`).expect(202)).body).toEqual({ status: 'started' });
    await until(async () => ((await t.db.query(`SELECT lease_until FROM search_state WHERE workspace_id = $1`, [ws])).rows[0].lease_until === null ? true : undefined));
    expect(await rows()).toEqual(before);
  });
});
