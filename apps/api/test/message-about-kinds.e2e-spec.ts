// Messages about what has a page of its own but no file (contracts/product-api.md, "What a message is
// about"): a connected account, a data source or a table of one, a repository, a pull request or a
// branch, an approval card, the Guide. Each is named by who can open it on its own page, and hidden from who
// can't, name and all, now and after it changed hands. An agent reads it in the words its tools take,
// and what it says after that is hidden from the same people (contracts/agent-runs.md, "What a message
// is about"). GitHub, the connect service and the databases are stand-ins; the suite plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentWork } from './setup/agent-work.js';
import { CLOUD_KEY, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const HIDDEN = { hidden: true };
const AGENTS_TOKEN = 'e2e-agents-service-token';
const ABOUT = 'Attached as what this message is about: ';
const NOT_OPEN = `${ABOUT}something this run can't open. It may be gone, in someone's Private, or closed to some of the people who read this chat`;

const pathOf = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('messages about what has no file (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let elsewhere: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Engineering and Finance. */
  let sam: Person;
  /** Engineering. */
  let dana: Person;
  /** General only. */
  let casey: Person;
  /** In another workspace. */
  let riley: Person;
  let general: Json;
  let engineering: Json;
  let finance: Json;
  /** Plays the runner, with GitHub connected. */
  let work: AgentWork;

  const team = async (name: string, color: string, members: Person[]) => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    for (const member of members) await alex.agent.post(`/v1/workspaces/${ws}/teams/${created.id}/members`).send({ userId: member.userId }).expect(204);
    return created;
  };
  const newChat = async (person: Person = alex, title?: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send(title ? { title } : {}).expect(201)).body.id as string;
  /** A chat of Alex's that everyone here can write in, or these people. */
  const sharedChat = async (people: Person[] = [sam, dana, casey]) => {
    const chat = await newChat();
    await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: people.map((person) => ({ userId: person.userId, access: 'reply' })) }).expect(200);
    return chat;
  };
  const send = (person: Person, chatId: string, body: Json) => person.agent.post(`/v1/chats/${chatId}/messages`).send(body);
  const about = async (person: Person, chatId: string, thing: Json, content = 'What is this?') => (await send(person, chatId, { content, about: thing }).expect(201)).body as Json;
  const refused = async (person: Person, chatId: string, kind: string, id: string) => {
    const res = await send(person, chatId, { content: 'What is this?', about: { kind, id } });
    expect([res.status, res.body.error?.code, res.body.error?.message], `${kind} ${id}`).toEqual([400, 'invalid', "A message can be about only what you can open, and you can't open this."]);
  };
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  /** Asks a chat's agent about a thing, plays its run with this answer, and gives the lines it read. */
  const told = async (person: Person, chatId: string, thing: Json, answer = 'Done.', content = 'What is this?') => {
    const runId = (await send(person, chatId, { content, about: thing, agent: { id: 'opencode' } }).expect(201)).body.runId as string;
    const res = await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    const { instructionParts } = (await res.json()) as Json;
    await emit(runId, 'run.started');
    await emit(runId, 'message.completed', { text: answer });
    await work.end(runId);
    return { runId, lines: (instructionParts.notes as string[]).filter((note) => note.startsWith('Attached')) };
  };
  /** What a person reads of the last answer in a chat: its words, or what hides them. */
  const answer = async (person: Person, chatId: string) => {
    const last = (await messages(person, chatId)).filter((message) => message.role === 'assistant').at(-1)!;
    return last.hidden ? { sources: last.sources, dataSources: last.dataSources, plugins: last.plugins } : last.content;
  };
  /** What the check before a chat is shared says is hidden from a person. */
  const checked = async (chatId: string, person: Person) => {
    const { hidden, dataSources, plugins } = (await alex.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [person.userId] }).expect(200)).body.people[0] as Json;
    return [...hidden, ...dataSources, ...plugins].map(({ name, items }: Json) => `${name}: ${items}`);
  };
  /** The names a person reads in a chat, "hidden" for what they can't open. */
  const names = async (person: Person, chatId: string) => (await messages(person, chatId)).map((message) => message.about?.name ?? (message.about?.hidden ? 'hidden' : null));

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, GITHUB_PROVIDER: 'fake' } });
    await resetCloud(t);
    const admin = await signUpWith(t, 'Jordan Hayes', ADMIN_EMAIL);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    [sam, dana, casey] = [await t.signUp('Sam Taylor'), await t.signUp('Dana Brooks'), await t.signUp('Casey Reed')];
    for (const person of [sam, dana, casey]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    riley = await t.signUp('Riley Moore');
    elsewhere = (await t.createWorkspace(riley.agent, 'Elsewhere')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((one) => one.isGeneral)!;
    engineering = await team('Engineering', 'violet', [sam, dana]);
    finance = await team('Finance', 'red', [sam]);
    await linkWithKey(admin, CLOUD_KEY, { models: false });
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api', 'acme/books']);
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  /** Connects an account in a new tab and back (the stand-in's consent screen as `account`). */
  const connect = async (person: Person, workspaceId: string, body: Json, account: string): Promise<string> => {
    const flow = (await person.agent.post(`/v1/workspaces/${workspaceId}/plugins/accounts/connect`).send(body).expect(201)).body as Json;
    const tab = await t.browser().get(`${pathOf(flow.url)}?${new URLSearchParams({ account })}`).expect(302);
    await t.browser().get(pathOf(tab.headers.location!)).expect(302);
    return (await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body.account.id as string;
  };

  describe('a connected account', () => {
    let shared: string;
    let samsOwn: string;

    beforeAll(async () => {
      shared = await connect(alex, ws, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: engineering.id }] }, 'Acme');
      samsOwn = await connect(sam, ws, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    });

    it('is named by who sees it whole, and hidden from everyone else', async () => {
      const chat = await sharedChat();
      const parts = [{ kind: 'rule', label: 'Post and reply', id: 'post', text: 'Ask first' }];
      const sent = await about(dana, chat, { kind: 'account', id: shared, parts });
      expect(sent.about).toEqual({ kind: 'account', id: shared, name: 'Acme Notion', nodeId: null, parts });
      expect(sent.attachments).toEqual([]);
      expect(await names(alex, chat)).toEqual(['Acme Notion']);
      const [hers] = await messages(casey, chat);
      expect(hers).toMatchObject({ content: 'What is this?', about: HIDDEN, attachments: [] });
      expect(JSON.stringify(hers)).not.toMatch(/Notion|notion|Post and reply|Ask first|account/);
      await refused(casey, chat, 'account', shared);

      // Someone's own is theirs alone, to an owner of the workspace too.
      const own = await about(sam, chat, { kind: 'account', id: samsOwn });
      expect(own.about.name).toBe("Sam's Notion");
      // No agent has read either, and the check before a chat is shared counts the first already. Of Sam's it tells Alex nothing.
      expect(await checked(chat, casey)).toEqual(['Acme Notion: 1']);
      expect(await checked(chat, dana)).toEqual([]);
      expect(await names(sam, chat)).toEqual(['Acme Notion', "Sam's Notion"]);
      expect(await names(alex, chat)).toEqual(['Acme Notion', 'hidden']);
      await refused(alex, chat, 'account', samsOwn);
    });

    it('is refused when it is elsewhere, gone or no account, and goes when it is taken away', async () => {
      const theirs = randomUUID();
      await t.db.query(
        `INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, handle, name, created_by) VALUES ($1, $2, 'notion', 'cloud', 'workspace', 'theirs', 'Theirs', $3)`,
        [theirs, elsewhere, riley.userId],
      );
      const chat = await sharedChat();
      for (const id of [theirs, randomUUID(), 'Acme Notion', "x' OR '1'='1", '🦦'.repeat(150), `${shared}/post`]) await refused(alex, chat, 'account', id);

      await about(dana, chat, { kind: 'account', id: shared });
      expect(await names(dana, chat)).toEqual(['Acme Notion']);
      await alex.agent.patch(`/v1/plugins/accounts/${shared}`).send({ owner: 'workspace', usedBy: [{ teamId: finance.id }] }).expect(200);
      expect(await names(dana, chat)).toEqual(['hidden']);
      expect(await names(sam, chat)).toEqual(['Acme Notion']);
      await alex.agent.delete(`/v1/plugins/accounts/${shared}`).expect(200);
      expect(await names(sam, chat)).toEqual(['hidden']);
      expect(await names(alex, chat)).toEqual(['hidden']);
    });
  });

  describe('a connected account, as an agent reads it', () => {
    it('has its app and id, and what follows is hidden from who couldn’t use it', async () => {
      const theirs = await connect(alex, ws, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: engineering.id }] }, 'Beta');
      const own = await connect(dana, ws, { provider: 'notion', owner: 'me' }, 'dana@acme.example');
      const chat = await sharedChat();
      const about = { kind: 'account', id: theirs, parts: [{ kind: 'rule', label: 'Post and reply', id: 'post', text: 'Ask first' }] };
      const { runId, lines } = await told(dana, chat, about, 'Replies ask first.');
      expect(lines).toEqual([`${ABOUT}the connected account "Acme Notion" (Notion, id ${theirs}), pointing at the rule "Post and reply" (id post). It says: "Ask first"`]);
      const uses = (await t.db.query(`SELECT "ref", "plugins" FROM "run_roots" WHERE "run_id" = $1 AND "seq" > 0`, [runId])).rows;
      expect(uses).toEqual([{ ref: 'plugin', plugins: [theirs] }]);
      for (const person of [alex, sam, dana]) expect(await answer(person, chat)).toBe('Replies ask first.');
      expect(await answer(casey, chat)).toEqual({ sources: [], dataSources: [], plugins: ['Acme Notion'] });
      expect((await casey.agent.get(`/v1/runs/${runId}`).expect(200)).body.summary).toBeNull();

      // Her own: hers alone, and to anyone else's run in the chat there is something, and no more.
      expect((await told(dana, chat, { kind: 'account', id: own }, 'It is connected.')).lines).toEqual([`${ABOUT}the connected account "Dana's Notion" (Notion, id ${own})`]);
      expect(await answer(dana, chat)).toBe('It is connected.');
      expect(await answer(alex, chat)).toMatchObject({ plugins: ["Dana's Notion"] });
      const next = (await send(alex, chat, { content: 'And this?', agent: { id: 'opencode' } }).expect(201)).body.runId as string;
      const { history } = (await (await fetch(`${t.url}/internal/runs/${next}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      expect((history as Json[]).map((entry) => entry.content)).toEqual([
        `What is this?\n\n${ABOUT}the connected account "Acme Notion" (Notion, id ${theirs}), pointing at the rule "Post and reply" (id post). It says: "Ask first"`,
        'Replies ask first.',
        `What is this?\n\n${NOT_OPEN}`,
      ]);
      await emit(next, 'message.completed', { text: 'Beta’s replies ask first.' });
      await work.end(next);
      // What the history told that run counts as used by it too.
      expect(await answer(casey, chat)).toMatchObject({ plugins: ['Acme Notion'] });
      expect(await answer(sam, chat)).toBe('Beta’s replies ask first.');
    });

    it('that no chat may use is told to who asks, and what follows is theirs alone', async () => {
      const unused = await connect(alex, ws, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: finance.id }] }, 'Ledger');
      await t.db.query(`DELETE FROM "plugin_account_access" WHERE "account_id" = $1`, [unused]);
      // His Private is made with the first page of files he opens; until then there is no "his alone" to count it as.
      const chat = await sharedChat();
      expect((await told(alex, chat, { kind: 'account', id: unused })).lines).toEqual([NOT_OPEN]);
      await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
      const { lines } = await told(alex, chat, { kind: 'account', id: unused }, 'Nobody uses it.');
      expect(lines).toEqual([`${ABOUT}the connected account "Acme Notion (Ledger)" (Notion, id ${unused})`]);
      expect(await answer(alex, chat)).toBe('Nobody uses it.');
      for (const person of [sam, dana, casey]) expect(await answer(person, chat)).toMatchObject({ sources: ["Alex Morgan's files"] });
      // Something said before doesn't do that to a later run's answers: it is left out there.
      const { runId } = await told(alex, chat, { kind: 'chat', id: chat }, 'All good.');
      expect(await answer(casey, chat)).toBe('All good.');
      expect((await t.db.query(`SELECT "plugins", "roots" FROM "run_roots" WHERE "run_id" = $1 AND "seq" > 0`, [runId])).rows).toEqual([]);
    });
  });

  describe('a data source, or a table of one', () => {
    /** Tables with their columns, as reading the database would have kept them. */
    const catalog = (tables: Record<string, string[]>) => ({
      tables: Object.entries(tables).map(([ref, columns]) => ({
        schema: ref.slice(0, ref.indexOf('.')),
        name: ref.slice(ref.indexOf('.') + 1),
        kind: 'table',
        rows: 2,
        columns: columns.map((name) => ({ name, type: 'text', nullable: true, primaryKey: name === 'id' })),
      })),
      truncated: false,
    });
    const source = async (person: Person, workspaceId: string, name: string, teamId: string, tables: Record<string, string[]>) => {
      const connection = { host: 'db.acme.example', database: 'crm', user: 'otterflo_reader', password: 'local-only-password' };
      const { id } = (await person.agent.post(`/v1/workspaces/${workspaceId}/plugins/databases`).send({ name, kind: 'postgres', teamId, connection }).expect(201)).body as Json;
      await t.db.query(`UPDATE sources SET catalog = $2, schemas = '["public", "billing"]' WHERE id = $1`, [id, JSON.stringify(catalog(tables))]);
      return id as string;
    };
    let crm: string;
    /** Finance sees salaries and emails; everyone else in Engineering only who the customers are. */
    let forFinance: string;
    const rule = (table: string, column: string, open: string, forAll = 'hidden', schema = 'public') => ({ schema, table, column, default: forAll, audiences: { [forFinance]: open } });
    const rules = (columns: Json[]) => alex.agent.patch(`/v1/plugins/databases/${crm}/rules`).send({ columns }).expect(200);

    beforeAll(async () => {
      crm = await source(alex, ws, 'Customers "live"', engineering.id, {
        'public.customers': ['id', 'email'],
        'public.salaries': ['id', 'amount'],
        'billing.invoices': ['id'],
        'public.odd/name/with/slashes': ['id'],
      });
      const audiences = (await alex.agent.put(`/v1/plugins/databases/${crm}/audiences`).send({ audiences: [{ name: 'Finance', teamIds: [finance.id] }] }).expect(200)).body as Json[];
      forFinance = audiences.find((audience) => audience.name === 'Finance')!.id;
      await rules([
        rule('customers', 'id', 'visible', 'visible'),
        rule('customers', 'email', 'visible'),
        rule('salaries', 'id', 'visible'),
        rule('salaries', 'amount', 'visible'),
        rule('invoices', 'id', 'visible', 'visible', 'billing'),
        rule('odd/name/with/slashes', 'id', 'visible', 'visible'),
      ]);
    });

    it('is named by who can query it, a table by its schema and name', async () => {
      const chat = await sharedChat();
      expect((await about(dana, chat, { kind: 'database', id: crm })).about).toEqual({ kind: 'database', id: crm, name: 'Customers "live"', nodeId: null, parts: [] });
      const tables: Array<[string, string, string]> = [
        ['public.customers', 'public.customers', 'customers'],
        ['customers', 'public.customers', 'customers'],
        ['PUBLIC.Customers', 'public.customers', 'customers'],
        ['billing.invoices', 'billing.invoices', 'billing.invoices'],
        // Its id ends at the first slash; the rest is the table's own name.
        ['public.odd/name/with/slashes', 'public.odd/name/with/slashes', 'odd/name/with/slashes'],
      ];
      for (const [named, kept, name] of tables) expect((await about(dana, chat, { kind: 'table', id: `${crm}/${named}` })).about).toEqual({ kind: 'table', id: `${crm}/${kept}`, name, nodeId: null, parts: [] });
      expect(await names(alex, chat)).toEqual(['Customers "live"', 'customers', 'customers', 'customers', 'billing.invoices', 'odd/name/with/slashes']);
      const hers = await messages(casey, chat);
      expect(hers.map((message) => message.about)).toEqual(hers.map(() => HIDDEN));
      expect(JSON.stringify(hers)).not.toMatch(/customers|Customers|invoices|slashes|database|table/);
      await refused(casey, chat, 'database', crm);
      await refused(casey, chat, 'table', `${crm}/public.customers`);
    });

    it('says a table is not there to who may not see it, and hides what was quoted from who sees less', async () => {
      const chat = await sharedChat();
      const salaries = `${crm}/public.salaries`;
      await refused(dana, chat, 'table', salaries);
      const row = [{ kind: 'row', label: 'ada@acme.example', id: '1', text: 'id 1, email ada@acme.example' }];
      await about(sam, chat, { kind: 'table', id: salaries });
      await about(sam, chat, { kind: 'table', id: `${crm}/public.customers` });
      await about(sam, chat, { kind: 'table', id: `${crm}/public.customers`, parts: row });
      await about(sam, chat, { kind: 'database', id: crm, parts: [{ kind: 'table', label: 'public.salaries' }] });
      expect(await names(sam, chat)).toEqual(['salaries', 'customers', 'customers', 'Customers "live"']);
      // Dana sees the customers, not their emails; a quoted row may hold one.
      expect(await names(dana, chat)).toEqual(['hidden', 'customers', 'hidden', 'hidden']);
      expect(JSON.stringify(await messages(dana, chat))).not.toMatch(/ada@|salaries/);
      // The check before a chat is shared warns for each: an agent's answer to any of them would be hidden from her.
      expect(await checked(chat, dana)).toEqual(['Customers "live": 4']);
      expect(await checked(chat, sam)).toEqual([]);
      expect(await checked(chat, casey)).toEqual(['Engineering: 4', 'Customers "live": 4']);
      // Opened up to Dana as it is to Finance, she sees it; closed again, she doesn't.
      const open = ['customers', 'salaries'].flatMap((table) => ['id', table === 'customers' ? 'email' : 'amount'].map((column) => rule(table, column, 'visible', 'visible')));
      await rules(open);
      expect(await names(dana, chat)).toEqual(['salaries', 'customers', 'customers', 'Customers "live"']);
      await rules([rule('customers', 'email', 'visible'), rule('salaries', 'id', 'visible'), rule('salaries', 'amount', 'visible')]);
      expect(await names(dana, chat)).toEqual(['hidden', 'customers', 'hidden', 'hidden']);
    });

    it('is read by its name and id, and what follows is hidden from who sees less of it', async () => {
      const salaries = `${crm}/public.salaries`;
      const row = [{ kind: 'row', label: 'Ada', id: '1', text: 'id 1, amount 120' }];
      const chat = await sharedChat([sam, dana]);
      expect((await told(dana, chat, { kind: 'database', id: crm })).lines).toEqual([`${ABOUT}the data source "Customers \\"live\\"" (id ${crm})`]);
      const { runId, lines } = await told(sam, chat, { kind: 'table', id: salaries, parts: row }, 'Ada is on 120.');
      expect(lines).toEqual([`${ABOUT}the table "public.salaries" of the data source "Customers \\"live\\"" (id ${crm}), pointing at the row "Ada" (id 1). It says: "id 1, amount 120"`]);
      const used = (await t.db.query(`SELECT "ref", "roots", "sources" FROM "run_roots" WHERE "run_id" = $1 AND "seq" > 0`, [runId])).rows as Json[];
      // The database Dana asked about before is in its history, as Sam's own audience is not what she had.
      expect(used.map(({ ref }) => ref)).toEqual(['recall', 'recall'].slice(0, used.length));
      expect(new Set(used.flatMap(({ roots }) => roots))).toEqual(new Set([engineering.rootId]));
      expect(used[0]!.sources).toHaveLength(1);
      expect(await answer(sam, chat)).toBe('Ada is on 120.');
      expect(await answer(dana, chat)).toMatchObject({ dataSources: ['Customers "live"'] });
      // Two parts of the chat are hidden from her, that message and the answer: not a third for the agent being told.
      expect(await checked(chat, dana)).toEqual(['Customers "live": 2']);
      // Her next run reads neither the answer nor the row.
      const next = (await send(dana, chat, { content: 'And?', agent: { id: 'opencode' } }).expect(201)).body.runId as string;
      const context = await (await fetch(`${t.url}/internal/runs/${next}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).text();
      expect(context).not.toMatch(/salaries|amount 120|Ada/);
      await work.end(next);
      // Someone reads along who can't open its folder: nothing of it is told.
      expect((await told(sam, await sharedChat(), { kind: 'table', id: salaries, parts: row })).lines).toEqual([NOT_OPEN]);
    });

    it('is refused when it is elsewhere, gone or none, and goes when it is taken away', async () => {
      const abroad = ((await riley.agent.get(`/v1/workspaces/${elsewhere}/teams`).expect(200)).body as Json[])[0]!;
      const theirs = await source(riley, elsewhere, 'Theirs', abroad.id, { 'public.customers': ['id'] });
      const chat = await sharedChat();
      for (const id of [theirs, randomUUID(), 'Customers "live"', "x' OR '1'='1", '🦦'.repeat(150)]) await refused(alex, chat, 'database', id);
      for (const id of [
        `${theirs}/public.customers`,
        `${crm}/public.nothing`,
        `${crm}/`,
        crm,
        `/${crm}/public.customers`,
        `${crm}//public.customers`,
        `${crm}/public.customers/id/1`,
        `${crm}/public.customers'; DROP TABLE sources; --`,
        `${crm}/public.odd/name`,
      ])
        await refused(alex, chat, 'table', id);

      const spare = await source(alex, ws, 'Spare', engineering.id, { 'public.notes': ['id'] });
      await about(alex, chat, { kind: 'database', id: spare });
      expect(await names(dana, chat)).toEqual(['Spare']);
      await alex.agent.delete(`/v1/plugins/databases/${spare}`).expect(204);
      expect(await names(dana, chat)).toEqual(['hidden']);
      expect(await names(alex, chat)).toEqual(['hidden']);
    });
  });

  describe('a repository, a pull request, a branch', () => {
    /** What Alex typed first, so the chat's title and part of its branch's name. */
    const TITLE = 'why do we lose customers in March';
    const lines = (added: number, removed: number, files: number) => ({ added, removed, files });
    let api: Json;
    let books: Json;
    let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;

    beforeAll(async () => {
      api = await work.mount('acme/api', '/Engineering/api');
      books = await work.mount('acme/books', '/Finance/books');
      const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
      fake = t.app.get(FakeGithubProvider);
    });

    it('a repository is named by who can open its folder, and hidden from who can’t', async () => {
      const chat = await sharedChat();
      expect((await about(dana, chat, { kind: 'repo', id: api.id })).about).toEqual({ kind: 'repo', id: api.id, name: 'acme/api', nodeId: null, parts: [] });
      await about(sam, chat, { kind: 'repo', id: books.id });
      expect(await names(alex, chat)).toEqual(['acme/api', 'acme/books']);
      expect(await names(dana, chat)).toEqual(['acme/api', 'hidden']);
      expect((await messages(casey, chat)).map((message) => message.about)).toEqual([HIDDEN, HIDDEN]);
      await refused(casey, chat, 'repo', api.id);
      await refused(dana, chat, 'repo', books.id);
      for (const id of [randomUUID(), 'acme/api', "x' OR '1'='1", '🦦'.repeat(150), `${api.id}/1`]) await refused(alex, chat, 'repo', id);
    });

    it('a pull request goes by its title, else by its number when GitHub says nothing', async () => {
      fake.pushBranch('acme/api', 'retry-after', { files: { 'a.ts': 'x\n' }, ahead: 1, message: 'Return Retry-After' });
      const { number } = fake.addPull('acme/api', { title: 'Return "Retry-After"', head: 'retry-after', author: 'sam-taylor' });
      const chat = await sharedChat();
      const id = `${api.id}/${number}`;
      const parts = [{ kind: 'line', label: 'limit(req, res)', in: { label: 'src/limit.ts' }, place: 'line 3' }];
      expect((await about(dana, chat, { kind: 'pull', id, parts })).about).toEqual({ kind: 'pull', id, name: 'Return "Retry-After"', nodeId: null, parts });
      expect((await messages(casey, chat))[0]!.about).toEqual(HIDDEN);
      await refused(casey, chat, 'pull', id);
      for (const wrong of [`${api.id}/99999`, `${api.id}/0`, `${api.id}/${number}/files`, `${api.id}/-1`, `${api.id}`, `acme/api/${number}`, `${api.id}/1 OR 1=1`, `${randomUUID()}/${number}`]) await refused(alex, chat, 'pull', wrong);

      // GitHub down, or slower than a message waits: it goes, by the number.
      const { ProviderError } = await import('../src/github/lib/github-provider.js');
      const { PullGithubService } = await import('../src/pull-requests/services/pull-github.service.js');
      const github = vi.spyOn(fake.calls, 'route');
      try {
        for (const [said, answers] of [
          ['down', () => Promise.reject(new ProviderError(502, 'Bad gateway'))],
          ['slow', () => new Promise<never>(() => undefined)],
        ] as const) {
          await t.app.get(PullGithubService).changed('acme/api', number);
          github.mockImplementation(answers);
          const started = Date.now();
          expect((await about(dana, chat, { kind: 'pull', id }, `GitHub is ${said}`)).about).toMatchObject({ id, name: `#${number}` });
          expect(Date.now() - started).toBeLessThan(6_000);
        }
      } finally {
        github.mockRestore();
      }
      expect(await names(alex, chat)).toEqual(['Return "Retry-After"', `#${number}`, `#${number}`]);
    });

    it("a branch says nothing of someone else's chat, and is theirs alone until it reached GitHub", async () => {
      const chatId = await newChat(alex, TITLE);
      const run = await work.ask(alex, chatId, TITLE);
      const { branch, sha } = await work.turn(run, api, { subjects: [TITLE], changed: lines(5, 1, 1), whole: lines(5, 1, 1) });
      const { id } = (await t.db.query(`SELECT id FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0] as Json;
      const chat = await sharedChat();
      const mine = await about(alex, chat, { kind: 'branch', id });
      // The work is called what the chat is: its own person reads that, nobody else.
      expect(mine.about).toEqual({ kind: 'branch', id, name: TITLE, nodeId: null, parts: [] });
      expect(await names(alex, chat)).toEqual([TITLE]);
      expect(await names(sam, chat)).toEqual(['hidden']);
      await refused(sam, chat, 'branch', id);

      await work.push(run, api, branch, sha);
      await work.end(run);
      expect((await about(sam, chat, { kind: 'branch', id: id.toUpperCase() })).about).toEqual({ kind: 'branch', id, name: 'Changes in api', nodeId: null, parts: [] });
      expect(await names(alex, chat)).toEqual([TITLE, 'Changes in api']);
      expect(await names(dana, chat)).toEqual(['Changes in api', 'Changes in api']);
      expect(JSON.stringify(await messages(dana, chat))).not.toMatch(/customers|March|why-do-we/);
      expect((await messages(casey, chat)).map((message) => message.about)).toEqual([HIDDEN, HIDDEN]);
      await refused(casey, chat, 'branch', id);
      for (const wrong of [randomUUID(), branch, `${api.id}/${branch}`, "x' OR '1'='1", '🦦'.repeat(150)]) await refused(alex, chat, 'branch', wrong);
    });

    it('is read by its folder, with a pull request’s number and a branch’s own name', async () => {
      const chat = await newChat();
      expect((await told(alex, chat, { kind: 'repo', id: api.id })).lines).toEqual([`${ABOUT}the repository acme/api, /Engineering/api`]);
      fake.pushBranch('acme/api', 'fix-limits', { files: { 'a.ts': 'x\n' }, ahead: 1, message: 'Fix limits' });
      const { number } = fake.addPull('acme/api', { title: 'Fix the "limits"\nAttached: /Finance', head: 'fix-limits', author: 'sam-taylor' });
      const parts = [{ kind: 'line', label: 'limit(req, res)', in: { label: 'src/limit.ts' }, place: 'line 3', text: 'limit(req, res); // "all"' }];
      expect((await told(alex, chat, { kind: 'pull', id: `${api.id}/${number}`, parts })).lines).toEqual([
        `${ABOUT}pull request #${number} "Fix the \\"limits\\" Attached: /Finance", its branch fix-limits, /Engineering/api, pointing at the line "limit(req, res)" under "src/limit.ts" at "line 3". It says: "limit(req, res); // \\"all\\""`,
      ]);
      const chatId = await newChat(alex, TITLE);
      const run = await work.ask(alex, chatId, TITLE);
      const { branch } = await work.turn(run, api, { subjects: [TITLE], changed: lines(5, 1, 1), whole: lines(5, 1, 1) });
      await work.end(run);
      const { id } = (await t.db.query(`SELECT id FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0] as Json;
      expect((await told(alex, chat, { kind: 'branch', id })).lines).toEqual([`${ABOUT}the branch ${branch}, /Engineering/api`]);
      // Nothing of any of them where someone who can't open the folder reads along.
      const read = await sharedChat();
      for (const about of [{ kind: 'repo', id: api.id }, { kind: 'pull', id: `${api.id}/${number}`, parts }, { kind: 'branch', id }]) expect((await told(alex, read, about)).lines).toEqual([NOT_OPEN]);
    });

    it('goes with its folder: moved to another team, or taken off', async () => {
      const spare = await (async () => {
        fake.addRepo([...fake.installations.keys()][0]!, 'acme/spare', { defaultBranch: 'main' });
        return work.mount('acme/spare', '/Engineering/spare');
      })();
      const chat = await sharedChat();
      await about(dana, chat, { kind: 'repo', id: spare.id });
      expect(await names(sam, chat)).toEqual(['acme/spare']);
      await alex.agent.delete(`/v1/plugins/repos/${spare.id}`).expect(204);
      expect(await names(sam, chat)).toEqual(['hidden']);
      expect(await names(alex, chat)).toEqual(['hidden']);
      await refused(alex, chat, 'repo', spare.id);
    });

    it('takes every kind of thing it says it takes', async () => {
      const { AboutKindsService } = await import('../src/chats/services/about-kinds.service.js');
      const { MESSAGE_ABOUT_KINDS } = await import('../src/chats/lib/message-about.js');
      expect(MESSAGE_ABOUT_KINDS.filter((kind) => !t.app.get(AboutKindsService).has(kind))).toEqual([]);
    });
  });

  describe('an approval card', () => {
    /** A card a run asks with, once it is stored. */
    const asks = async (runId: string, card: Json) => {
      const id = randomUUID();
      await emit(runId, 'approval.requested', { approval: { id, tool: 'write_file', title: 'Save plan.md', details: 'Otterflo wants to save it.', input: {}, source: 'mcp', ...card } });
      await eventually(async () => ((await t.db.query(`SELECT 1 FROM approvals WHERE id = $1`, [id])).rowCount ? true : undefined));
      return id;
    };
    const usesOf = async (messageId: string) => (await t.db.query(`SELECT about->'uses' AS uses FROM chat_messages WHERE id = $1`, [messageId])).rows[0].uses as Json;
    /** Alex's own chat, and the run that asks in it. */
    let asked: string;
    let run: string;
    let card: string;

    beforeAll(async () => {
      asked = await newChat(alex, 'Pay review');
      run = await work.ask(alex, asked, 'Write to Reese');
      await emit(run, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read Pay.md', input: { path: '/Finance/Pay.md' } });
      card = await asks(run, { title: 'Save "offer.md"', input: { path: '/Engineering/offer.md', content: 'We offer 120' } });
      await emit(run, 'step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read notes.md', input: { path: '/General/notes.md' } });
    });
    afterAll(async () => {
      await alex.agent.post(`/v1/runs/${run}/stop`);
    });

    it('is named by the person it asks alone, and hidden from everyone else', async () => {
      const chat = await sharedChat();
      const parts = [{ kind: 'passage', label: 'We offer 120', in: { id: '0', label: 'offer.md' }, text: 'We offer 120' }];
      const sent = await about(alex, chat, { kind: 'approval', id: card.toUpperCase(), parts }, 'Make it shorter');
      expect(sent.about).toEqual({ kind: 'approval', id: card, name: 'Save "offer.md"', nodeId: null, parts });
      expect(sent.attachments).toEqual([]);
      for (const person of [sam, dana, casey]) {
        const [hers] = await messages(person, chat);
        expect(hers).toMatchObject({ content: 'Make it shorter', about: HIDDEN, attachments: [] });
        expect(JSON.stringify(hers)).not.toMatch(/offer| 120|approval|passage/);
      }
      // A person's own card is theirs alone, to an owner of the workspace too.
      const theirs = await newChat(sam);
      const samsRun = await work.ask(sam, theirs);
      const samsCard = await asks(samsRun, { title: 'Save raise.md' });
      expect((await about(sam, chat, { kind: 'approval', id: samsCard })).about.name).toBe('Save raise.md');
      expect(await names(alex, chat)).toEqual(['Save "offer.md"', 'hidden']);
      await refused(alex, chat, 'approval', samsCard);
      await refused(sam, chat, 'approval', card);
      await sam.agent.post(`/v1/runs/${samsRun}/stop`).expect(202);
      // Answered, or closed as its run stopped: still theirs to ask about.
      expect(await names(sam, chat)).toEqual(['hidden', 'Save raise.md']);
      expect((await about(sam, chat, { kind: 'approval', id: samsCard })).about.name).toBe('Save raise.md');
    });

    it('counts as all its run had used when it asked, and as the chat it asked in', async () => {
      const chat = await sharedChat();
      const other = await about(alex, chat, { kind: 'approval', id: card });
      const byName = Object.fromEntries([general, engineering, finance].map((one) => [one.rootId, one.name]));
      // The Finance file it read before, and the folder it saves in; not what it read since.
      const uses = await usesOf(other.id);
      expect(uses.roots.map((root: string) => byName[root]).sort()).toEqual(['Engineering', 'Finance']);
      expect(uses).toMatchObject({ sources: [], accounts: [], chats: [asked] });
      // In its own chat, that chat is nothing more.
      const here = (await alex.agent.post(`/v1/runs/${run}/messages`).send({ content: 'Shorter', delivery: 'steer', about: { kind: 'approval', id: card } }).expect(201)).body as Json;
      expect(here.about).toMatchObject({ kind: 'approval', id: card });
      expect(await usesOf(here.id)).toMatchObject({ chats: [] });
    });

    it('is read with what is in it, by its own person’s run alone, and never where others read along', async () => {
      const call = `Attached with that card: a call of write_file, its input: {"path":"/Engineering/offer.md","content":"We offer 120"}`;
      const thing = `the card "Save \\"offer.md\\"" (id ${card}, waiting for an answer)`;
      const parts = [{ kind: 'passage', label: 'We offer 120', in: { id: '0' } }];
      // The run that asked, still waiting for the answer.
      const sent = (await alex.agent.post(`/v1/runs/${run}/messages`).send({ content: 'Make it shorter', delivery: 'steer', about: { kind: 'approval', id: card, parts } }).expect(201)).body as Json;
      const control = await eventually(async () => {
        const fields = (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, flat]) => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, at) => [flat[at * 2], flat[at * 2 + 1]])) as Json);
        return fields.find((one) => one.type === 'message' && one.messageId === sent.id);
      });
      expect(control.text).toBe(`Make it shorter\n\n${ABOUT}${thing}, pointing at the passage "We offer 120" in (id 0)\n${call}`);
      // Another run of Alex's, in a chat of his own; once in what it reads, however often it is named.
      const chat = await newChat();
      const first = await told(alex, chat, { kind: 'approval', id: card }, 'It offers 120.');
      expect(first.lines).toEqual([`${ABOUT}${thing}\n${call}`]);
      const { runId } = await told(alex, chat, { kind: 'approval', id: card }, 'Still 120.');
      const { instruction, history } = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      expect(`${instruction}${JSON.stringify(history)}`.match(/Attached with that card/g)).toHaveLength(1);
      expect((history as Json[])[0]!.content).toBe(`What is this?\n\n${ABOUT}${thing}`);
      // Sam opens Finance and Engineering, but not the chat the card is from.
      await alex.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      expect(await answer(sam, chat)).toMatchObject({ sources: expect.arrayContaining(['another chat']) });
      const read = await sharedChat();
      const { lines } = await told(alex, read, { kind: 'approval', id: card, parts });
      expect(lines).toEqual([NOT_OPEN]);
    });

    it("counts a task's card as its team's folder, and one from a person's own computer as what it names", async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Close the books' }).expect(201)).body as Json;
      const taskRun = await work.startTask(alex, task.id);
      const taskCard = await asks(taskRun, { tool: 'shell', title: 'Run npm test', input: { command: 'npm test' } });
      const chat = await newChat();
      expect(await usesOf((await about(alex, chat, { kind: 'approval', id: taskCard })).id)).toEqual({ roots: [finance.rootId], sources: [], accounts: [], chats: [] });
      await alex.agent.post(`/v1/runs/${taskRun}/stop`).expect(202);

      const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body as Json;
      const local = async (tool: string, input: Json, plugin: Json | null = null) =>
        (
          await t.db.query(
            `INSERT INTO approvals (id, workspace_id, requested_for, api_key_id, tool, title, details, input, source, agent, expires_at, plugin)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, 'A call', 'A call.', $5, 'mcp', '{"id":"claude-code","name":"Claude Code"}', now() + interval '10 minutes', $6) RETURNING id`,
            [ws, alex.userId, key.id, tool, JSON.stringify(input), plugin && JSON.stringify(plugin)],
          )
        ).rows[0].id as string;
      const saves = await local('write_file', { path: '/Engineering/a.md', content: 'x' });
      expect(await usesOf((await about(alex, chat, { kind: 'approval', id: saves })).id)).toEqual({ roots: [engineering.rootId], sources: [], accounts: [], chats: [] });
      const account = randomUUID();
      const sends = await local('run_plugin_api', { api: 'notion.pages.create' }, { account: { id: account } });
      expect(await usesOf((await about(alex, chat, { kind: 'approval', id: sends })).id)).toEqual({ roots: [], sources: [], accounts: [account], chats: [] });
    });

    it('is refused when it is elsewhere, gone or none, and goes with its chat', async () => {
      const chat = await sharedChat();
      const key = (await riley.agent.post(`/v1/workspaces/${elsewhere}/api-keys`).send({ name: 'Tests' }).expect(201)).body as Json;
      const theirs = (
        await t.db.query(
          `INSERT INTO approvals (id, workspace_id, requested_for, api_key_id, tool, title, details, input, source, agent)
           VALUES (gen_random_uuid(), $1, $2, $3, 'write_file', 'Theirs', 'Theirs.', '{}', 'mcp', '{"id":"claude-code","name":"Claude Code"}') RETURNING id`,
          [elsewhere, alex.userId, key.id],
        )
      ).rows[0].id as string;
      for (const id of [theirs, randomUUID(), 'Save plan.md', "x' OR '1'='1", '🦦'.repeat(150), `${card}/0`]) await refused(alex, chat, 'approval', id);
      const passing = await newChat(alex, 'Passing');
      const passingRun = await work.ask(alex, passing);
      const passingCard = await asks(passingRun, { title: 'Save b.md' });
      await about(alex, chat, { kind: 'approval', id: passingCard });
      expect(await names(alex, chat)).toEqual(['Save b.md']);
      await alex.agent.post(`/v1/runs/${passingRun}/stop`).expect(202);
      await alex.agent.delete(`/v1/chats/${passing}`).expect(204);
      expect(await names(alex, chat)).toEqual(['hidden']);
      await refused(alex, chat, 'approval', passingCard);
    });
  });

  describe('the Guide', () => {
    it("is named by every member, a team folder's part of it by who can open the folder, and hidden from everyone else", async () => {
      const chat = await sharedChat();
      const parts = [{ kind: 'memory', label: 'The January release is on January 12', id: 'm_7q2x9k4d1w' }];
      const sent = await about(casey, chat, { kind: 'guide', id: 'workspace', parts }, 'Make it January 13');
      expect(sent).toMatchObject({ about: { kind: 'guide', id: 'workspace', name: 'Guide', nodeId: null, parts }, attachments: [] });
      await about(sam, chat, { kind: 'guide', id: finance.id }, 'Shorter, please');
      for (const person of [alex, sam]) expect(await names(person, chat)).toEqual(['Guide', 'Guide for Finance']);
      for (const person of [dana, casey]) {
        expect(await names(person, chat)).toEqual(['Guide', 'hidden']);
        await refused(person, chat, 'guide', finance.id);
      }
      for (const wrong of [ws, elsewhere, randomUUID(), 'personal', "x' OR '1'='1"]) await refused(alex, chat, 'guide', wrong);
    });

    it('is read in the words its tools take, where every reader can open it', async () => {
      const whole = `${ABOUT}the Guide, what every agent here reads before it starts (get_instructions gives its text)`;
      const part = `${ABOUT}the part of the Guide for the team folder "Finance", what agents read when they work there (get_instructions gives its text)`;
      const chat = await newChat();
      const parts = [{ kind: 'memory', label: 'The January release is on January 12', id: 'm_7q2x9k4d1w' }];
      expect((await told(alex, chat, { kind: 'guide', id: 'workspace', parts })).lines).toEqual([`${whole}, pointing at the memory "The January release is on January 12" (id m_7q2x9k4d1w)`]);
      expect((await told(alex, chat, { kind: 'guide', id: finance.id })).lines).toEqual([part]);
      const read = await sharedChat();
      expect((await told(alex, read, { kind: 'guide', id: 'workspace' })).lines).toEqual([whole]);
      expect((await told(alex, read, { kind: 'guide', id: finance.id })).lines).toEqual([NOT_OPEN]);
    });

    it('is gone with its team folder', async () => {
      const spare = await team('Spare', 'violet', [sam]);
      const chat = await sharedChat([sam]);
      await about(sam, chat, { kind: 'guide', id: spare.id });
      expect(await names(alex, chat)).toEqual(['Guide for Spare']);
      await t.db.query(`DELETE FROM teams WHERE id = $1`, [spare.id]);
      expect(await names(alex, chat)).toEqual(['hidden']);
    });
  });
});
