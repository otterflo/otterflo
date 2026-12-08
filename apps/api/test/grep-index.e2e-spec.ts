// grep_files with the trigram index (contracts/search.md, "grep_files and the index"): the same
// matches as reading every file, on a workspace of awkward files; each person's folders only,
// in what is read and in what is sent to storage; files saved a moment ago and folders renamed,
// before the index has their events; and the plain search when the index can't help.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SearchBackfillService } from '../src/search/services/search-backfill.service.js';
import type { ChangeEvent, MockStorage } from './mock-storage/mock-storage.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
type Node = { id: string; workspaceId: string; kind: string; name: string; rootId: string; parentId: string | null; versions: Array<{ content: Buffer; mediaType: string | null }> };

const BINARY_TYPES = /^(image\/(?!svg\+xml)|audio\/|video\/|font\/|application\/(zip|gzip|x-gzip|x-tar|x-bzip2|x-xz|x-7z-compressed|vnd\.rar|zstd|pdf|wasm)$)/;
const lossy = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * The storage service's `POST /v1/grep` and `POST /v1/grep/plan`, played by the mock: the text
 * rules, the order (shallowest first, then by name and id), `candidates` and `since` as in
 * contracts/storage-api.yaml. Its plans know plain literals and their alternations only; the real
 * planner is tested in apps/storage (grep_literals.rs, tests/grep.rs).
 */
function addIndexedGrep(storage: MockStorage) {
  const mock = storage as unknown as {
    options: { onEvent?: (event: ChangeEvent) => Promise<void> };
    nodes: Map<string, Node>;
    route: (method: string, url: URL, req: IncomingMessage, body: Buffer) => Promise<unknown>;
    authenticate: (req: IncomingMessage) => Promise<{ workspaceId: string; roots: Record<string, string[]> }>;
    node: (access: unknown, id: string, action: string) => Node;
    visible: (access: unknown) => Node[];
    isBelow: (node: Node, folder: Node) => boolean;
    levelOf: (node: Node) => number;
    can: (access: unknown, rootId: string, action: string) => boolean;
    pathOf: (node: Node) => string;
  };
  const changeSeq = new Map<string, number>();
  const folderMoves: Array<{ workspaceId: string; seq: number }> = [];
  const sent: string[][] = [];
  let held: ChangeEvent[] | null = null;
  const deliver = mock.options.onEvent!;
  mock.options.onEvent = async (event) => {
    changeSeq.set(event.nodeId, event.seq);
    if (event.nodeKind === 'folder' && ['rename', 'move', 'restore'].includes(event.kind)) folderMoves.push({ workspaceId: event.workspaceId, seq: event.seq });
    if (held) held.push(event);
    else await deliver(event);
  };

  const plan = (pattern: string, ignoreCase: boolean) => {
    const alternatives = pattern.split('|');
    if (alternatives.some((a) => !a || /[\\^$.*+?()[\]{}]/.test(a))) return { all: true };
    const place = (c: string) => {
      if (!ignoreCase) return c;
      const set = new Set([c, c.toLowerCase(), c.toUpperCase()].filter((x) => Array.from(x).length === 1));
      if (set.has('s')) set.add('\u017F');
      if (set.has('k')) set.add('\u212A');
      return [...set].join('');
    };
    const lits = alternatives.map((a) => ({ lit: Array.from(a).map(place) }));
    return lits.length === 1 ? lits[0] : { or: lits };
  };

  const ordered = (files: Node[]) =>
    files
      .map((node) => ({ node, level: mock.levelOf.call(storage, node), name: node.name.normalize('NFC').toLowerCase() }))
      .sort((a, b) => a.level - b.level || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.node.id < b.node.id ? -1 : 1))
      .map((item) => item.node);

  const search = (files: Node[], regex: RegExp, max: number) => {
    const matches: Json[] = [];
    let searched = 0;
    let skipped = 0;
    for (const node of files) {
      const latest = node.versions.at(-1)!;
      const content = latest.content;
      if (content.length > 1024 * 1024 || BINARY_TYPES.test((latest.mediaType ?? '').split(';')[0]!.trim()) || content.subarray(0, 8192).includes(0)) {
        skipped++;
        continue;
      }
      searched++;
      const path = mock.pathOf.call(storage, node);
      lossy.decode(content).split('\n').forEach((raw, index) => {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        const found = regex.exec(line);
        if (found) matches.push({ nodeId: node.id, path, line: index + 1, column: Array.from(line.slice(0, found.index)).length + 1, text: line });
      });
      if (matches.length > max) break;
    }
    const truncated = matches.length > max;
    return { matches: matches.slice(0, max), filesSearched: searched, filesSkipped: skipped, bytesSearched: 0, truncated, stoppedBy: truncated ? 'matches' : null };
  };

  const route = mock.route.bind(storage);
  mock.route = async (method, url, req, body) => {
    if (method !== 'POST' || !['/v1/grep', '/v1/grep/plan'].includes(url.pathname)) return route(method, url, req, body);
    const access = await mock.authenticate.call(storage, req);
    const input = JSON.parse(body.toString('utf8') || '{}') as Json;
    if (url.pathname === '/v1/grep/plan') {
      const since = typeof input.since === 'number' ? input.since : null;
      const foldersMoved = since !== null && folderMoves.some((move) => move.workspaceId === access.workspaceId && move.seq > since);
      return [200, { query: plan(input.pattern, input.ignoreCase === true), foldersMoved }];
    }
    const base = input.under ? mock.node.call(storage, access, input.under, 'read') : null;
    const readable = (node: Node) => node.kind === 'file' && mock.can.call(storage, access, node.rootId, 'read');
    const inside = (node: Node) => !base || node.id === base.id || mock.isBelow.call(storage, node, base);
    let files = mock.visible.call(storage, access).filter((node) => readable(node) && inside(node));
    let mode = 'scan';
    if (Array.isArray(input.candidates) && base?.kind !== 'file') {
      sent.push(input.candidates);
      const wanted = new Set<string>(input.candidates);
      if (typeof input.since === 'number') for (const [id, seq] of changeSeq) if (seq > input.since) wanted.add(id);
      files = files.filter((node) => wanted.has(node.id));
      mode = 'candidates';
    }
    const regex = new RegExp(input.pattern, input.ignoreCase ? 'iu' : 'u');
    return [200, { ...search(ordered(files), regex, input.maxMatches ?? 100), mode }];
  };

  return {
    sent,
    hold: () => {
      held = [];
    },
    release: async () => {
      const events = held ?? [];
      held = null;
      for (const event of events) await deliver(event);
    },
  };
}

describe('grep_files with the index (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  let grep: ReturnType<typeof addIndexedGrep>;
  let alex: Person;
  /** General and Marketing. */
  let sam: Person;
  /** General and Finance. */
  let reese: Person;
  let general: Json;
  let finance: Json;
  let marketing: Json;
  let deep: Json;
  const ids = new Map<string, string>();
  const clients = new Map<string, Client>();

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
    const node = ((await res.json()) as Json).node as Json;
    ids.set(node.path, node.id);
    return node;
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
  const connect = async (person: Person) => {
    const known = clients.get(person.key);
    if (known) return known;
    const client = new Client({ name: 'tests', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${person.key}` } } }));
    clients.set(person.key, client);
    return client;
  };
  const grepFiles = async (person: Person, args: Json): Promise<Json> => {
    const result = (await (await connect(person)).callTool({ name: 'grep_files', arguments: args })) as ToolResult;
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  /** Reading every file, as grep_files did before the index: straight from storage, no candidates. */
  const readEverything = async (person: Person, args: Json): Promise<Json> => {
    let under: string | undefined;
    if (args.path) under = ((await (await fetch(`${storageUrl}/v1/resolve?path=${encodeURIComponent(args.path)}`, { headers: { authorization: `Bearer ${await tokenOf(person)}` } })).json()) as Json).id;
    const res = await fetch(`${storageUrl}/v1/grep`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await tokenOf(person)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...(under ? { under } : {}), pattern: args.pattern, ignoreCase: args.ignoreCase ?? false, maxMatches: args.maxMatches ?? 50 }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Json;
  };
  const shown = (matches: Json[]) => matches.map(({ path, line, column, text }) => ({ path, line, column, text }));
  /** The index has applied every change event so far. */
  const quiet = () =>
    eventually(async () => {
      const groups = (await t.redis.xinfo('GROUPS', 'otterflo:changes')) as unknown[][];
      const group = groups.map((fields) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]]))).find((g) => g.name === 'api-search');
      return group && Number(group.pending) === 0 && Number(group.lag ?? 0) === 0 ? true : undefined;
    }, 15_000);
  const stateOf = async (path: string) =>
    (await t.db.query(`SELECT grep_state, grep_before, grep_after, part FROM search_documents WHERE node_id = $1 ORDER BY part`, [ids.get(path)])).rows as Json[];

  beforeAll(async () => {
    t = await startTestApp();
    grep = addIndexedGrep(t.storage);
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Riley Hayes'), 'member');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: reese.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);

    // A mixed workspace: text the index holds as it is, and text it can't.
    await upload(general.rootId, 'notes.md', '# Budget review\nThe budget is due.\nNo money talk here.\n');
    await upload(general.rootId, 'crlf.txt', 'line one\r\nthe Budget line\r\n');
    await upload(general.rootId, 'bom.txt', '\uFEFFbudget at the very start\n', 'text/plain');
    await upload(general.rootId, 'nfd.md', 'Cafe\u0301 menu\nbudget for coffee\n');
    await upload(general.rootId, 'unicode.md', 'naïve 中文字 Straße σς\n\u017Ftrange bud\u017Fet\n');
    // NFC turns the Kelvin sign into K: the index can't vouch for this one.
    await upload(general.rootId, 'kelvin.md', 'the \u212Aelvin sign\n');
    await upload(general.rootId, 'late-nul.txt', `${'x'.repeat(9000)}\u0000\nbudget after a NUL\n`, 'text/plain');
    await upload(general.rootId, 'invalid.txt', Buffer.concat([Buffer.from('budget '), Buffer.from([0xff, 0xfe]), Buffer.from(' review\n')]), 'text/plain');
    await upload(general.rootId, 'blob.bin', Buffer.from('budget\u0000\u0001'), 'application/octet-stream');
    await upload(general.rootId, 'budget.png', Buffer.from('budget budget'), 'image/png');
    // Longer than a part (16,384 characters): a phrase across a cut at a space (after "alpha "),
    // and a word across the next cut, forced where no space is near (at 16,377 + 16,384).
    const head = `${'x'.repeat(16_370)} alpha beta${'z'.repeat(2_000)}\n`;
    await upload(general.rootId, 'seams.md', `${head}${'q'.repeat(32_758 - head.length)}NEEDLEX${'q'.repeat(400)}\nend\n`);
    deep = (await storageCall('POST', '/v1/nodes', { parentId: general.rootId, name: 'deep', kind: 'folder' }))!;
    await upload(deep.id, 'inner.md', 'deepword and budget, deep down\n');
    await upload(finance.rootId, 'secret.md', 'The budget for Finance only.\n');
    await upload(marketing.rootId, 'brief.md', 'Campaign brief: keep the budget small.\n');
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Budget sign-off', description: 'Check the totals.\n\n' }).expect(201)).body;
    const taskNode = ((await (await fetch(`${storageUrl}/v1/tree`, { headers: { authorization: `Bearer ${await tokenOf(alex)}` } })).json()) as Json).nodes.find(
      (node: Json) => node.kind === 'file' && node.path.includes(`/Tasks/${task.id}`),
    );
    ids.set('task', taskNode.id);

    await quiet();
    const backfill = await t.app.get(SearchBackfillService).backfill(ws);
    expect(backfill?.failed).toBe(0);
    await quiet();
  });
  afterAll(async () => {
    for (const client of clients.values()) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('keeps for each file whether its text is what grep reads', async () => {
    const state = async (path: string) => (await stateOf(path)).map((row) => row.grep_state);
    expect(await state('/General/notes.md')).toEqual(['exact']);
    expect(await state('/General/crlf.txt')).toEqual(['exact']);
    expect(await stateOf('/General/bom.txt')).toMatchObject([{ grep_state: 'exact', grep_before: '\uFEFF' }]);
    // Cleaned (NFC, NUL) or not decodable: grep reads them. Binary: never.
    expect(await state('/General/nfd.md')).toEqual(['check']);
    expect(await state('/General/late-nul.txt')).toEqual(['check']);
    expect(await state('/General/invalid.txt')).toEqual(['check']);
    expect(await state('/General/kelvin.md')).toEqual(['check']);
    expect(await state('/General/unicode.md')).toEqual(['exact']);
    expect(await state('/General/blob.bin')).toEqual(['skip']);
    expect(await state('/General/budget.png')).toEqual(['skip']);
    // Parts after the first carry the end of the part before.
    const seams = await stateOf('/General/seams.md');
    expect(seams.length).toBeGreaterThan(1);
    expect(seams.every((row) => row.grep_state === 'exact')).toBe(true);
    expect(Array.from(seams[1]!.grep_before as string)).toHaveLength(255);
    // A task file's front matter stays beside its description.
    const [taskRow] = (await t.db.query(`SELECT grep_state, grep_before, body FROM search_documents WHERE node_id = $1`, [ids.get('task')])).rows as Json[];
    expect(taskRow).toMatchObject({ grep_state: 'exact', body: 'Check the totals.' });
    expect(taskRow!.grep_before).toMatch(/^---\n[\s\S]*title: Budget sign-off[\s\S]*---\n/);
    // The watermark followed every event.
    const [state0] = (await t.db.query(`SELECT grep_seq FROM search_state WHERE workspace_id = $1`, [ws])).rows as Json[];
    expect(Number(state0!.grep_seq)).toBe(t.storage.workspaces.get(ws)!.seq);
  });

  it('finds exactly what reading every file finds', async () => {
    const cases: Array<[Json, string]> = [
      [{ pattern: 'budget' }, 'used'],
      [{ pattern: 'budget', ignoreCase: true }, 'used'],
      [{ pattern: 'Budget|review' }, 'used'],
      [{ pattern: 'alpha beta' }, 'used'],
      [{ pattern: 'NEEDLEX' }, 'used'],
      [{ pattern: 'title: Budget' }, 'used'],
      [{ pattern: 'naïve' }, 'used'],
      [{ pattern: '中文字' }, 'used'],
      [{ pattern: 'strasse|straße', ignoreCase: true }, 'used'],
      [{ pattern: 'kelvin', ignoreCase: true }, 'used'],
      [{ pattern: 'strange budset', ignoreCase: true }, 'used'],
      [{ pattern: 'Cafe\u0301' }, 'used'],
      [{ pattern: 'review', path: '/General' }, 'used'],
      [{ pattern: 'budget', path: '/General/deep' }, 'used'],
      [{ pattern: 'nothing like this' }, 'used'],
      [{ pattern: 'q4' }, 'no-literal'],
      [{ pattern: '.*' }, 'no-literal'],
      [{ pattern: '^the' }, 'no-literal'],
    ];
    for (const [args, index] of cases) {
      const narrowed = await grepFiles(alex, { ...args, maxMatches: 200 });
      const everything = await readEverything(alex, { ...args, maxMatches: 200 });
      expect(narrowed.matches, JSON.stringify(args)).toEqual(shown(everything.matches));
      expect(narrowed.index, JSON.stringify(args)).toBe(index);
    }
    // Each kind of file the index can't vouch for is found.
    const found = async (args: Json) => [...new Set((await grepFiles(alex, args)).matches.map((m: Json) => m.path))].sort();
    expect(await found({ pattern: 'budget' })).toEqual(
      ['/Finance/secret.md', '/General/bom.txt', '/General/deep/inner.md', '/General/invalid.txt', '/General/late-nul.txt', '/General/nfd.md', '/General/notes.md', '/Marketing/brief.md'].sort(),
    );
    expect(await found({ pattern: 'Cafe\u0301' })).toEqual(['/General/nfd.md']);
    expect(await found({ pattern: 'alpha beta|NEEDLEX' })).toEqual(['/General/seams.md']);
    expect(await found({ pattern: 'kelvin', ignoreCase: true })).toEqual(['/General/kelvin.md']);
    expect(await found({ pattern: 'strange budset', ignoreCase: true })).toEqual(['/General/unicode.md']);
    // A selective pattern reads the file that holds it and the four the index can't vouch for;
    // reading everything reads them all.
    const needle = await grepFiles(alex, { pattern: 'NEEDLEX' });
    expect(needle.filesSearched + needle.filesSkipped).toBe(5);
    expect((await readEverything(alex, { pattern: 'NEEDLEX' })).filesSearched).toBeGreaterThan(10);

    // Truncated the same way: the first matches in the same order.
    const two = await grepFiles(alex, { pattern: 'budget', ignoreCase: true, maxMatches: 2 });
    const twoEverything = await readEverything(alex, { pattern: 'budget', ignoreCase: true, maxMatches: 2 });
    expect(two.matches).toEqual(shown(twoEverything.matches));
    expect([two.truncated, two.stoppedBy]).toEqual([true, 'matches']);
  });

  it("keeps to each person's folders, in what is sent as well as what is found", async () => {
    const paths = async (person: Person, args: Json): Promise<string[]> => [...new Set<string>((await grepFiles(person, args)).matches.map((m: Json) => m.path as string))];
    grep.sent.length = 0;
    const forSam = await paths(sam, { pattern: 'budget' });
    expect(forSam).toContain('/Marketing/brief.md');
    expect(forSam.some((path) => path.startsWith('/Finance/'))).toBe(false);
    expect(grep.sent.flat()).not.toContain(ids.get('/Finance/secret.md'));
    const forReese = await paths(reese, { pattern: 'budget' });
    expect(forReese).toContain('/Finance/secret.md');
    expect(forReese.some((path) => path.startsWith('/Marketing/'))).toBe(false);
    // The same as reading every file each of them can read.
    for (const person of [sam, reese]) {
      expect((await grepFiles(person, { pattern: 'budget|Budget' })).matches).toEqual(shown((await readEverything(person, { pattern: 'budget|Budget' })).matches));
    }
  });

  it('finds a file saved a moment ago, and below a folder renamed a moment ago', async () => {
    grep.hold();
    try {
      const fresh = await upload(general.rootId, 'fresh.md', 'zanzibar quokka sighting\n');
      await storageCall('PATCH', `/v1/nodes/${deep.id}`, { name: 'renamed' });
      // The index hasn't seen either change.
      expect((await t.db.query(`SELECT 1 FROM search_documents WHERE node_id = $1`, [fresh.id])).rows).toEqual([]);
      const found = await grepFiles(alex, { pattern: 'zanzibar quokka' });
      expect(found).toMatchObject({ index: 'used', matches: [{ path: '/General/fresh.md', line: 1, text: 'zanzibar quokka sighting' }] });
      const below = await grepFiles(alex, { pattern: 'deepword', path: '/General/renamed' });
      expect(below).toMatchObject({ index: 'used', matches: [{ path: '/General/renamed/inner.md' }] });
    } finally {
      await grep.release();
    }
    await quiet();
    expect(await stateOf('/General/fresh.md')).toMatchObject([{ grep_state: 'exact' }]);
    expect((await grepFiles(alex, { pattern: 'deepword', path: '/General/renamed' })).matches).toHaveLength(1);
  });

  it("searches every file in order when the index isn't ready", async () => {
    const [{ index_version: version }] = (await t.db.query(`SELECT index_version FROM search_state WHERE workspace_id = $1`, [ws])).rows as Json[];
    await t.db.query(`UPDATE search_state SET index_version = 0 WHERE workspace_id = $1`, [ws]);
    try {
      const plain = await grepFiles(alex, { pattern: 'budget' });
      expect(plain.index).toBe('not-ready');
      expect(plain.matches).toEqual(shown((await readEverything(alex, { pattern: 'budget' })).matches));
    } finally {
      await t.db.query(`UPDATE search_state SET index_version = $2 WHERE workspace_id = $1`, [ws, version]);
    }
    // One file is read as it is.
    expect((await grepFiles(alex, { pattern: 'budget', path: '/General/notes.md' })).index).toBe('file');
  });
});
