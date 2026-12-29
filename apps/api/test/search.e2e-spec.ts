// Search (contracts/search.md): files, tasks and chats, each person finding only what they may
// open; a shared chat's hidden parts never matching, in hits, snippets, order or counts; the
// index following storage change events; the MCP tools `search` and `grep_files` with run
// tokens; and the backfill. The test plays the agent runner where it needs one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INDEX_VERSION, SearchBackfillService } from '../src/search/services/search-backfill.service.js';
import { SearchFilesService } from '../src/search/services/search-files.service.js';
import type { ChangeEvent, MockStorage } from './mock-storage/mock-storage.js';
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
  let alex: Person;
  /** Member of General and Marketing. */
  let sam: Person;
  /** Member of General and Finance. */
  let reese: Person;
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
      headers: { authorization: `Bearer ${await tokenOf(alex)}`, 'content-type': type },
      body: content,
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const storageCall = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${storageUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${await tokenOf(alex)}`, 'content-type': 'application/json' },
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
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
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
  /** Moves a file or folder into another share root, as Alex would in Files. */
  const moveInto = async (nodeId: string, parentId: string) => {
    const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId, parentId }).expect(201)).body as Json;
    await storageCall('PATCH', `/v1/nodes/${nodeId}`, { parentId, moveTicket: ticket });
  };
  const privateOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
  /** The changes `work` makes, kept from the index. */
  const changesOf = async (work: () => Promise<void>): Promise<ChangeEvent[]> => {
    const { options } = t.storage as unknown as { options: { onEvent: (event: ChangeEvent) => Promise<void> } };
    const send = options.onEvent;
    const changes: ChangeEvent[] = [];
    options.onEvent = async (event) => void changes.push(event);
    try {
      await work();
    } finally {
      options.onEvent = send;
    }
    return changes;
  };
  /** Does `work` while the index is behind: it hears of the changes once all of them are made. */
  const behind = async (work: () => Promise<void>) => {
    const changes = await changesOf(work);
    for (const event of changes) await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
    await quiet();
  };
  /** Storage's next answer to a request like this is the one of that moment, and arrives once `work` is done. */
  const meanwhile = (query: string, work: () => Promise<void>) => {
    const mock = t.storage as unknown as { route: (method: string, url: URL, ...rest: unknown[]) => Promise<unknown> };
    const route = mock.route;
    mock.route = async (method, url, ...rest) => {
      const answer = await route.call(t.storage, method, url, ...rest);
      if (`${url.pathname}${url.search}` === query) {
        mock.route = route;
        await work();
      }
      return answer;
    };
  };

  beforeAll(async () => {
    t = await startTestApp();
    addGrep(t.storage);
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: reese.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);

    await upload(general.rootId, 'plan.md', '# Spring plan\nThe launch goes out in May.');
    await upload(finance.rootId, 'q4.md', 'Revenue forecast for Q4.\nThe budget is 12k.');
    await upload(marketing.rootId, 'brief.md', 'Campaign brief: keep the budget small.');
    await upload(general.rootId, 'budget-logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'image/png');

    financeTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Close the books', description: 'Reconcile every account.' }).expect(201)).body.id;
    marketingTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Budget review', description: 'Check the forecast.' }).expect(201)).body.id;
    await alex.agent.post(`/v1/tasks/${financeTask}/comments?workspaceId=${ws}`).send({ content: 'The budget was approved by the board.' }).expect(201);

    // A chat shared with Sam, whose agent read a Finance file before it answered: that answer is
    // hidden from Sam, who can't open Finance.
    reviewChat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Q4 review' }).expect(201)).body.id;
    await alex.agent.put(`/v1/chats/${reviewChat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const runId = (await alex.agent.post(`/v1/chats/${reviewChat}/messages`).send({ content: 'What does the budget look like?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await started(runId);
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'Revenue is on track. The acquisition of Zephyr Corp closes in Q4.' });
    await finish(runId);

    // Everything above is in the index.
    await finds(alex, 'zephyr', 'chat:Q4 review');
    await finds(alex, 'approved', `task:/Finance/Tasks/${financeTask} Close the books.md`);
    await finds(alex, 'campaign', 'file:/Marketing/brief.md');
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('finds files, tasks and chats, each person only in what they may open', async () => {
    expect(found(await search(alex, 'budget'))).toEqual([
      'chat:Q4 review',
      'file:/Finance/q4.md',
      'file:/General/budget-logo.png',
      'file:/Marketing/brief.md',
      `task:/Finance/Tasks/${financeTask} Close the books.md`,
      `task:/Marketing/Tasks/${marketingTask} Budget review.md`,
    ]);
    // Sam: General, Marketing, and the chat shared with him (his part of it).
    expect(found(await search(sam, 'budget'))).toEqual([
      'chat:Q4 review',
      'file:/General/budget-logo.png',
      'file:/Marketing/brief.md',
      `task:/Marketing/Tasks/${marketingTask} Budget review.md`,
    ]);
    // Reese: General and Finance; the comment finds its task. No chat is shared with her.
    const forReese = await search(reese, 'budget');
    expect(found(forReese)).toEqual(['file:/Finance/q4.md', 'file:/General/budget-logo.png', `task:/Finance/Tasks/${financeTask} Close the books.md`]);
    // Dana opens every folder, but chats aren't folders: none is shared with her.
    expect(found(await search(dana, 'budget')).filter((what) => what.startsWith('chat:'))).toEqual([]);

    // Words match as you type them, in any case, with punctuation tying pieces.
    expect(found(await search(reese, 'BUD'))).toEqual(found(forReese));
    expect(found(await search(alex, 'q4.md'))).toEqual(['file:/Finance/q4.md']);
    expect(found(await search(alex, `${financeTask.toLowerCase()}`))).toEqual([`task:/Finance/Tasks/${financeTask} Close the books.md`]);
    // Every word must match.
    expect(found(await search(alex, 'budget campaign'))).toEqual(['file:/Marketing/brief.md']);

    // What a result says, and where its hit is.
    const brief = (await search(sam, 'small budget')).results[0] as Json;
    expect(brief).toMatchObject({ kind: 'file', title: 'brief.md', path: '/Marketing/brief.md', teamId: marketing.id, matchedIn: 'content', chatId: null, taskId: null });
    expect(brief.snippet).toEqual([{ text: 'Campaign brief: keep the ' }, { text: 'budget', hit: true }, { text: ' ' }, { text: 'small', hit: true }, { text: '.' }]);
    const comment = (await search(reese, 'approved')).results[0] as Json;
    expect(comment).toMatchObject({ kind: 'task', taskId: financeTask, teamId: finance.id, status: 'todo', matchedIn: 'comment', commentId: expect.any(String) });
    expect((await search(sam, 'approved')).results).toEqual([]);
    const task = (await search(sam, 'review')).results.find((r: Json) => r.kind === 'task') as Json;
    expect(task).toMatchObject({ taskId: marketingTask, title: 'Budget review', matchedIn: 'title' });
    // The binary file is found by its name only.
    expect((await search(alex, 'budget logo')).results[0]).toMatchObject({ title: 'budget-logo.png', matchedIn: 'name' });

    // Kinds and teams.
    expect(found(await search(alex, 'budget', '&kind=task,chat'))).toEqual([
      'chat:Q4 review',
      `task:/Finance/Tasks/${financeTask} Close the books.md`,
      `task:/Marketing/Tasks/${marketingTask} Budget review.md`,
    ]);
    expect(found(await search(sam, 'budget', `&team=${marketing.id}`))).toEqual(['file:/Marketing/brief.md', `task:/Marketing/Tasks/${marketingTask} Budget review.md`]);
    expect((await search(sam, 'budget', `&team=${finance.id}`, 403)).error.code).toBe('forbidden');
    await search(sam, 'budget', '&team=00000000-0000-4000-8000-000000000000', 404);
    await search(sam, '!!!', '', 400);
    await search(sam, 'budget', '&kind=folder', 400);
    await search(sam, 'budget', '&cursor=bogus', 400);

    // Pages: the same results, each once, in order.
    const all = (await search(alex, 'budget')).results as Json[];
    const paged: Json[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = await search(alex, 'budget', `&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(page.results.length).toBeLessThanOrEqual(2);
      paged.push(...page.results);
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(all);

    // Nobody outside the workspace.
    const outsider = await t.signUp('Peyton Mills');
    await outsider.agent.get(`/v1/workspaces/${ws}/search?q=budget`).expect(404);
  });

  it("never matches a shared chat's hidden parts: no hit, no snippet, no count", async () => {
    // Alex, who opens Finance, finds the agent's answer.
    const forAlex = (await search(alex, 'acquisition')).results as Json[];
    expect(forAlex).toHaveLength(1);
    expect(forAlex[0]).toMatchObject({ kind: 'chat', chatId: reviewChat, title: 'Q4 review', matchedIn: 'message', messageId: expect.any(String) });
    expect(JSON.stringify(forAlex[0].snippet)).toContain('Zephyr');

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

    // Once Reese is in the chat, the answer is hers to find only if she opens every folder the run
    // used: Finance, read by its step, and Marketing, which its workspace map showed when the chat
    // was shared with Sam (contracts/chat-sharing.md, "The workspace map"). Out again, it isn't.
    await alex.agent.put(`/v1/chats/${reviewChat}/members`).send({ people: [{ userId: reese.userId, access: 'view' }] }).expect(200);
    expect(found(await search(reese, 'acquisition'))).toEqual([]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: reese.userId }).expect(204);
    expect(found(await search(reese, 'acquisition'))).toEqual(['chat:Q4 review']);
    await alex.agent.delete(`/v1/chats/${reviewChat}/members/${reese.userId}`).expect(204);
    expect(found(await search(reese, 'acquisition'))).toEqual([]);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${reese.userId}`).expect(204);
    // Taking Sam out of Marketing applies at once too.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect(found(await search(sam, 'campaign'))).toEqual([]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
  });

  // Security review 2026-12-08: opening every team folder never opens someone's Private, in search
  // as in the chat (sharing/lib/hidden-parts.ts), or an admin would find what a teammate's agent
  // read in their Private, or in an item shared with them.
  it("never shows owners and admins an answer that drew on someone else's Private", async () => {
    const samsRoot = (await sam.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Raises' }).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'What did I plan for March?', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body
      .runId as string;
    await emit(runId, 'run.started', {});
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read raises.md', input: { path: '/Private/raises.md' } });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'Your plan gives Quillon a raise in March.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    // Sam, whose Private it is, finds the answer.
    await finds(sam, 'quillon', 'chat:Raises');
    const stored = (await t.db.query(`SELECT source_roots FROM chat_messages WHERE chat_id = $1 AND role = 'assistant'`, [chat])).rows[0] as Json;
    expect(stored.source_roots).toContain(samsRoot);
    // Sam shares the chat with Dana, an admin: she opens every team folder, but not Sam's Private.
    await sam.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: dana.userId, access: 'view' }] }).expect(200);
    expect(found(await search(dana, 'quillon'))).toEqual([]);
    expect(JSON.stringify(await search(dana, 'raise', '&kind=chat'))).not.toMatch(/Quillon/);
    // Sam's question in the chat is still hers to find.
    expect(found(await search(dana, 'march'))).toEqual(['chat:Raises']);
  });

  it('follows storage: renames, folder renames, moves out of a folder and deletes', async () => {
    const drafts = await storageCall('POST', '/v1/nodes', { parentId: general.rootId, name: 'Drafts', kind: 'folder' });
    const note = await upload(drafts!.id, 'note.md', 'A quokka sighting.');
    await finds(alex, 'quokka', 'file:/General/Drafts/note.md');

    await storageCall('PATCH', `/v1/nodes/${note.id}`, { name: 'wildlife.md' });
    await finds(alex, 'wildlife', 'file:/General/Drafts/wildlife.md');
    expect(found(await search(alex, 'quokka'))).toEqual(['file:/General/Drafts/wildlife.md']);

    await storageCall('PATCH', `/v1/nodes/${drafts!.id}`, { name: 'Field notes' });
    await finds(alex, 'quokka', 'file:/General/Field notes/wildlife.md');

    // A changed file is read again.
    await fetch(`${storageUrl}/v1/nodes/${note.id}/content?baseVersion=1`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${await tokenOf(alex)}`, 'content-type': 'text/markdown' },
      body: 'Now a wombat.',
    });
    await finds(alex, 'wombat', 'file:/General/Field notes/wildlife.md');
    expect(found(await search(alex, 'quokka'))).toEqual([]);

    await storageCall('DELETE', `/v1/nodes/${drafts!.id}`);
    await until(async () => (found(await search(alex, 'wombat')).length === 0 ? true : undefined));
  });

  it("forgets a folder that goes into someone's Private, with everything in it, until it comes back", async () => {
    const folder = (await storageCall('POST', '/v1/nodes', { parentId: marketing.rootId, name: 'Raises', kind: 'folder' }))!;
    const inner = (await storageCall('POST', '/v1/nodes', { parentId: folder.id, name: 'March', kind: 'folder' }))!;
    const list = await upload(folder.id, 'Marmoset raises.md', 'Who gets a raise.');
    await upload(inner.id, 'Letters.md', 'Dear marmoset, here is your raise.');
    await upload(marketing.rootId, 'Marmoset party.md', 'Cake for everyone.');
    const all = ['file:/Marketing/Marmoset party.md', 'file:/Marketing/Raises/Marmoset raises.md', 'file:/Marketing/Raises/March/Letters.md'];
    await until(async () => (found(await search(sam, 'marmoset')).length === 3 ? true : undefined));
    expect(found(await search(sam, 'marmoset'))).toEqual([...all].sort());
    await t.db.query(`CREATE TABLE before_the_move AS SELECT * FROM search_documents WHERE node_id = $1`, [list.id]);

    const { myFilesRootId } = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
    const moveTo = async (parentId: string) => {
      const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: folder.id, parentId }).expect(201)).body as Json;
      await storageCall('PATCH', `/v1/nodes/${folder.id}`, { parentId, moveTicket: ticket });
      await quiet();
    };
    await moveTo(myFilesRootId);
    // Neither by its name nor by a word in it, for whoever opens the team folder. What stayed there is still found.
    for (const person of [sam, dana, alex]) expect(found(await search(person, 'marmoset'))).toEqual(['file:/Marketing/Marmoset party.md']);

    // What an older version left behind goes with the next start.
    await t.db.query(`INSERT INTO search_documents SELECT * FROM before_the_move`);
    await t.db.query(`DROP TABLE before_the_move`);
    expect(found(await search(sam, 'marmoset'))).toContain('file:/Marketing/Raises/Marmoset raises.md');
    await t.db.query(`UPDATE search_state SET index_version = 4 WHERE workspace_id = $1`, [ws]);
    await t.app.get(SearchBackfillService).backfillPending();
    expect(found(await search(sam, 'marmoset'))).toEqual(['file:/Marketing/Marmoset party.md']);

    await moveTo(marketing.rootId);
    expect(found(await search(sam, 'marmoset'))).toEqual([...all].sort());
    await storageCall('DELETE', `/v1/nodes/${folder.id}`);
    await quiet();
  });

  it('forgets a folder that had gone on from the next team folder before the index read of it', async () => {
    const made = async (name: string) => {
      const folder = (await storageCall('POST', '/v1/nodes', { parentId: marketing.rootId, name, kind: 'folder' }))!;
      await upload(folder.id, `${name}.md`, 'Dear capybara, here is your bonus.');
      return folder.id as string;
    };
    const [intoPrivate, deleted, toGeneral] = [await made('Bonuses'), await made('Offers'), await made('Thanks')];
    await quiet();
    expect(found(await search(sam, 'capybara'))).toHaveLength(3);
    const mine = await privateOf(alex);
    await behind(async () => {
      for (const id of [intoPrivate, deleted, toGeneral]) await moveInto(id, finance.rootId);
      await moveInto(intoPrivate, mine);
      await storageCall('DELETE', `/v1/nodes/${deleted}`);
      await moveInto(toGeneral, general.rootId);
    });
    // In the team folder it left, in the one it passed through, and for those who see every one.
    for (const person of [sam, reese, dana, alex]) expect(found(await search(person, 'capybara'))).toEqual(['file:/General/Thanks/Thanks.md']);
    await storageCall('DELETE', `/v1/nodes/${toGeneral}`);
    await quiet();
  });

  it('keeps a folder that comes back while the index looks at what left', async () => {
    const files = t.app.get(SearchFilesService);
    const mine = await privateOf(alex);
    const folder = (await storageCall('POST', '/v1/nodes', { parentId: marketing.rootId, name: 'Awards', kind: 'folder' }))!;
    await upload(folder.id, 'Winners.md', 'The numbat wins.');
    await upload(folder.id, 'numbat.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'image/png');
    const all = ['file:/Marketing/Awards/Winners.md', 'file:/Marketing/Awards/numbat.png'];
    await quiet();
    expect(found(await search(sam, 'numbat'))).toEqual(all);
    // Back again, as another API instance applies it.
    const comesBack = async () => {
      const [back] = await changesOf(() => moveInto(folder.id, marketing.rootId));
      await files.applyEvent(back!);
    };

    // While its move into Private is applied.
    const [away] = await changesOf(() => moveInto(folder.id, mine));
    meanwhile(`/v1/tree?under=${marketing.rootId}`, comesBack);
    await files.applyEvent(away!);
    expect.soft(found(await search(sam, 'numbat'))).toEqual(all);

    // While a start reads the workspace, with the rows an older version had left of it.
    await t.app.get(SearchBackfillService).backfill(ws);
    await changesOf(() => moveInto(folder.id, mine));
    meanwhile('/v1/tree', comesBack);
    await t.app.get(SearchBackfillService).backfill(ws);
    expect.soft(found(await search(sam, 'numbat'))).toEqual(all);
    await storageCall('DELETE', `/v1/nodes/${folder.id}`);
    await quiet();
  });

  it('leaves a folder where it went while a start reads the workspace', async () => {
    const files = t.app.get(SearchFilesService);
    const mine = await privateOf(alex);
    const made = async (name: string) => {
      const folder = (await storageCall('POST', '/v1/nodes', { parentId: marketing.rootId, name, kind: 'folder' }))!;
      await upload(folder.id, 'Speech.md', 'Thank you, okapi.');
      await upload(folder.id, 'okapi.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'image/png');
      return folder.id as string;
    };
    const [intoPrivate, toFinance, renamed] = [await made('Leavers'), await made('Prizes'), await made('Speeches')];
    await quiet();
    expect(found(await search(sam, 'okapi'))).toHaveLength(6);
    // The start has its list of the workspace; then the folders move, and the index hears of it.
    meanwhile('/v1/tree', async () => {
      const changes = await changesOf(async () => {
        await moveInto(intoPrivate, mine);
        await moveInto(toFinance, finance.rootId);
        await storageCall('PATCH', `/v1/nodes/${renamed}`, { name: 'Talks' });
      });
      for (const event of changes) await files.applyEvent(event);
    });
    await t.app.get(SearchBackfillService).backfill(ws);
    expect.soft(found(await search(sam, 'okapi'))).toEqual(['file:/Marketing/Talks/Speech.md', 'file:/Marketing/Talks/okapi.png']);
    expect.soft(found(await search(reese, 'okapi'))).toEqual(['file:/Finance/Prizes/Speech.md', 'file:/Finance/Prizes/okapi.png']);
    for (const id of [toFinance, renamed]) await storageCall('DELETE', `/v1/nodes/${id}`);
    await quiet();
  });

  it('gives agents search and grep_files, as the run reaches', async () => {
    // A Marketing task's run: its team's folder only, and no chats.
    const taskRun = (await alex.agent.post(`/v1/tasks/${marketingTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const agent = await connect(await started(taskRun));
    const tools = (await agent.listTools()).tools.map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(['search', 'grep_files']));
    const result = json(await call(agent, 'search', { query: 'budget' }));
    expect(result.results.map((r: Json) => r.path ?? r.kind).sort()).toEqual([`/Marketing/Tasks/${marketingTask} Budget review.md`, '/Marketing/brief.md']);
    expect(result.results[0]).toMatchObject({ team: 'Marketing', snippet: expect.any(String) });
    expect(errorOf(await call(agent, 'search', { query: 'budget', team: 'Finance' }))).toMatch(/Marketing team only/);
    expect(json(await call(agent, 'search', { query: 'zephyr', kind: ['chat'] })).results).toEqual([]);
    // grep_files reads through the run's storage token: Marketing's folder alone.
    const grep = json(await call(agent, 'grep_files', { pattern: 'budget|forecast', ignoreCase: true }));
    expect([...new Set(grep.matches.map((m: Json) => m.path))]).toEqual(['/Marketing/brief.md', `/Marketing/Tasks/${marketingTask} Budget review.md`]);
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
      `/Marketing/Tasks/${marketingTask} Budget review.md`,
      '/Marketing/brief.md',
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/Q4 review|Zephyr/);
    const grepAll = json(await call(helper, 'grep_files', { pattern: 'Revenue' }));
    expect(grepAll.matches).toEqual([]);
    await finish(chatRun);

    // A person's own MCP client finds what they find, chats included.
    const client = await connect(alex.key);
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
    await until(async () => ((await alex.agent.get(`/v1/tasks/${marketingTask}?workspaceId=${ws}`).expect(200)).body.status === 'in_review' ? true : undefined));
    await quiet();
    const rows = async () =>
      (await t.db.query(`SELECT kind, source_id, part, title, path, body FROM search_documents WHERE workspace_id = $1 ORDER BY kind, source_id, part`, [ws])).rows;
    const before = await rows();
    expect(before.length).toBeGreaterThan(0);

    // An index that lost everything is rebuilt as it was.
    await t.db.query(`DELETE FROM search_documents WHERE workspace_id = $1`, [ws]);
    expect(found(await search(alex, 'budget'))).toEqual([]);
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
    expect(found(await search(alex, 'ghost'))).toEqual(['file:/Finance/gone.md', 'file:/Finance/meanwhile.md']);
    expect((await backfill.backfill(ws))!.removed).toBe(1);
    expect(found(await search(alex, 'ghost'))).toEqual(['file:/Finance/meanwhile.md']);
    await t.db.query(`DELETE FROM search_documents WHERE node_id = $1`, [meanwhile]);
    expect(await t.db.query(`SELECT index_version, lease_until FROM search_state WHERE workspace_id = $1`, [ws]).then((r) => r.rows[0])).toEqual({
      index_version: INDEX_VERSION,
      lease_until: null,
    });

    // The reindex endpoint: owners and admins.
    await sam.agent.post(`/v1/workspaces/${ws}/search/reindex`).expect(403);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/search/reindex`).expect(202)).body).toEqual({ status: 'started' });
    await until(async () => ((await t.db.query(`SELECT lease_until FROM search_state WHERE workspace_id = $1`, [ws])).rows[0].lease_until === null ? true : undefined));
    expect(await rows()).toEqual(before);
  });
});
