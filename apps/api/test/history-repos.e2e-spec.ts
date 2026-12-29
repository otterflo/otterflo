// What agents changed in repos, in History (contracts/product-api.md, "History", "Repos"): an entry
// for each turn, in the folders the reader can open. A turn of a conversation they can read is there
// from when it ended; of any other, once GitHub has it, and by nothing that tells whose chat it was
// or what it is called. The suite plays the runner.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentWork, type Counts, type Json, type Person } from './setup/agent-work.js';
import { FileWork } from './setup/file-work.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

/** What Alex typed first, so the chat's title, its branch's name and its leftover commits. */
const TITLE = 'why do we lose customers in March';
const OPENCODE = { id: 'opencode', name: 'OpenCode' };

describe('History: what agents changed in repos (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  let files: FileWork;
  /** Owner: opens every team folder. */
  let alex: Person;
  /** Member of General and Engineering. */
  let sam: Person;
  /** Member of General only. */
  let dana: Person;
  let general: Json;
  let engineering: Json;
  let finance: Json;
  /** acme/api in Engineering: Dana can't open it. */
  let api: Json;
  /** acme/books in Finance: only Alex can open it. */
  let books: Json;

  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const history = async (person: Person, query = '') => {
    await files.settled();
    return (await person.agent.get(`/v1/workspaces/${ws}/history?${query}`).expect(200)).body as Json;
  };
  const turns = async (person: Person, query = 'limit=100') => (await history(person, query)).repoChanges as Json[];
  const lines = (added: number, removed: number, count: number): Counts => ({ added, removed, files: count });
  /** One run of a chat with a turn in a repo, pushed or not: its run, and the turn's row. */
  const worked = async (person: Person, chatId: string, mount: Json, subjects: string[], options: { push?: boolean; changed?: Counts } = {}) => {
    const run = await work.ask(person, chatId, TITLE);
    const changed = options.changed ?? lines(5, 1, 1);
    const { branch, sha } = await work.turn(run, mount, { subjects, changed, whole: lines(900, 900, 90) });
    if (options.push) await work.push(run, mount, branch, sha);
    await work.end(run);
    const row = (await t.db.query(`SELECT id, branch_id, created_at, pushed_at FROM git_turn_changes WHERE run_id = $1`, [run])).rows[0] as Json;
    return { run, branch, id: row.id as string, branchId: row.branch_id as string, at: row.created_at.toISOString() as string, pushedAt: row.pushed_at?.toISOString() as string | undefined };
  };
  const undo = (turn: { id: string }, state: string) =>
    t.db.query(
      `INSERT INTO git_turn_undos (workspace_id, run_id, turn, mount_id, branch_id, mode, state) SELECT workspace_id, run_id, turn, mount_id, branch_id, 'drop', $2 FROM git_turn_changes WHERE id = $1`,
      [turn.id, state],
    );
  /** The words that are in a text. */
  const among = (words: readonly string[], text: string) => words.filter((word) => text.includes(word));
  /** The whole of what History says to a person, over every page of every question. */
  const everythingFor = async (person: Person) => {
    const texts: string[] = [];
    for (const question of ['', 'who=agents', 'who=people', 'teamId=private', ...[general, engineering, finance].map((team) => `teamId=${team.id}`)]) {
      let before = '';
      do {
        const res = await person.agent.get(`/v1/workspaces/${ws}/history?limit=2&${question}${before && `&before=${encodeURIComponent(before)}`}`);
        expect([200, 404], res.text).toContain(res.status);
        const { nextCursor, ...answer } = res.body as Json;
        texts.push(JSON.stringify(answer));
        before = nextCursor ?? '';
      } while (before);
    }
    return texts.join('\n');
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    files = new FileWork(t, ws);
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api', 'acme/books', 'acme/tools']);
    api = await work.mount('acme/api', '/Engineering/api');
    books = await work.mount('acme/books', '/Finance/books');
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  describe("a chat's turns", () => {
    let chatId: string;
    let first: Awaited<ReturnType<typeof worked>>;
    let second: Awaited<ReturnType<typeof worked>>;

    it('are each an entry with its own numbers, for the person whose chat it is', async () => {
      chatId = await newChat(alex, TITLE);
      first = await worked(alex, chatId, api, ['Count who left', 'Answer Retry-After'], { changed: lines(40, 8, 2) });
      second = await worked(alex, chatId, api, ['Read the limits'], { changed: lines(2, 0, 1) });
      const [newest, oldest] = await turns(alex);
      expect(newest).toEqual({
        id: second.id,
        branchId: second.branchId,
        runId: second.run,
        turn: 1,
        mountId: api.id,
        repo: 'acme/api',
        name: 'api',
        path: '/Engineering/api',
        teamId: engineering.id,
        nodeId: expect.any(String),
        branch: second.branch,
        title: 'Read the limits',
        agent: OPENCODE,
        person: { userId: alex.userId, name: 'Alex Morgan' },
        routine: null,
        chatId,
        added: 2,
        removed: 0,
        files: 1,
        commits: 1,
        pushed: false,
        undo: null,
        pullRequest: null,
        at: second.at,
      });
      expect(oldest).toEqual({ ...newest, id: first.id, runId: first.run, title: 'Answer Retry-After', added: 40, removed: 8, files: 2, commits: 2, at: first.at });
      expect(first.branchId).toBe(second.branchId);
      // The runs they name come newest first, so the same question gets the same answer.
      expect((await history(alex, 'limit=100')).runs).toEqual(
        [second.run, first.run].map((id) => ({ id, kind: 'chat', status: 'finished', agent: OPENCODE, person: { userId: alex.userId, name: 'Alex Morgan' }, chatId, taskId: null, routine: null, finishedAt: expect.any(String) })),
      );
      // Sam opens the repo, not the chat: work that is only in its sandbox is none of Sam's.
      for (const person of [sam, dana]) expect(await turns(person)).toEqual([]);
    });

    it('are for whoever opens the folder once GitHub has them, from then, and never tell whose chat it was', async () => {
      // A push takes the turns before it along.
      const third = await worked(alex, chatId, api, [TITLE], { push: true, changed: lines(1, 1, 1) });
      const fourth = await worked(alex, chatId, api, ['Not pushed yet'], { changed: lines(77, 0, 7) });
      const mine = await turns(alex);
      expect(mine.map((turn) => [turn.id, turn.title, turn.pushed])).toEqual([
        [fourth.id, 'Not pushed yet', false],
        [third.id, TITLE, true],
        [second.id, 'Read the limits', true],
        [first.id, 'Answer Retry-After', true],
      ]);
      const theirs = await turns(sam);
      expect(new Set(theirs.map((turn) => turn.id))).toEqual(new Set([first.id, second.id, third.id]));
      // What the chat is called is what its leftover commit is called, so neither is told. Nor is how far its run had come.
      const other = (turn: Json, title: string) => ({ ...turn, title, branch: null, chatId: null, runId: null, turn: null, at: third.pushedAt });
      const theirsOf = (id: string) => theirs.find((turn) => turn.id === id);
      expect([theirsOf(third.id), theirsOf(second.id), theirsOf(first.id)]).toEqual([other(mine[1]!, 'Changes in api'), other(mine[2]!, 'Read the limits'), other(mine[3]!, 'Answer Retry-After')]);
      expect((await history(sam, 'limit=100')).runs).toEqual([]);

      const text = (await everythingFor(sam)).toLowerCase();
      expect(among(['customers', 'why-do-we', chatId, first.run, second.run, third.run, fourth.run, fourth.id, 'not pushed yet', ':77'], text)).toEqual([]);
      expect(among(['acme/api', 'Engineering', api.id, engineering.id, third.id, third.branchId, 'Read the limits', 'OpenCode'], await everythingFor(dana))).toEqual([]);
    });

    it('open to someone the chat is shared with, without its title', async () => {
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      const shared = await turns(sam);
      expect(shared.map((turn) => turn.id)).toEqual((await turns(alex)).map((turn) => turn.id));
      for (const turn of shared) expect(turn).toMatchObject({ runId: expect.any(String), chatId: null, branch: null });
      const answer = await history(sam, 'limit=100');
      // Each once and newest first, as their turns are.
      expect(answer.runs.map((run: Json) => run.id)).toEqual(shared.map((turn) => turn.runId));
      expect(answer.runs.length).toBeGreaterThan(3);
      for (const run of answer.runs) expect(run).toMatchObject({ chatId: null, taskId: null });
      expect(among(['customers', 'why-do-we'], (await everythingFor(sam)).toLowerCase())).toEqual([]);
      await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
      expect((await turns(sam)).map((turn) => turn.title)).not.toContain('Not pushed yet');
    });

    it('go by their pull request', async () => {
      await t.db.query(
        `UPDATE github_task_branches SET pr_number = 212, pr_title = 'Add Retry-After to 429 answers', pr_state = 'open', pr_url = 'https://github.com/acme/api/pull/212' WHERE id = $1`,
        [first.branchId],
      );
      const pullRequest = { number: 212, title: 'Add Retry-After to 429 answers', state: 'open', draft: false, url: 'https://github.com/acme/api/pull/212' };
      for (const person of [alex, sam]) for (const turn of await turns(person)) expect(turn).toMatchObject({ title: 'Add Retry-After to 429 answers', pullRequest });
    });

    it('are gone with the chat', async () => {
      await alex.agent.delete(`/v1/chats/${chatId}`).expect((res) => expect([200, 204]).toContain(res.status));
      for (const person of [alex, sam]) expect(await turns(person)).toEqual([]);
    });
  });

  it('says where an undo stands: on its way or stuck to who reads the conversation, done to everyone', async () => {
    const chatId = await newChat(alex, 'Try a cache');
    const state = async (person: Person, id: string) => (await turns(person)).find((turn) => turn.id === id)?.undo;
    const turn = await worked(alex, chatId, api, ['Cache the limits'], { push: true });
    expect([await state(alex, turn.id), await state(sam, turn.id)]).toEqual([null, null]);
    for (const [now, mine, theirs] of [['failed', 'failed', null], ['pending', 'pending', null]] as const) {
      await undo(turn, now);
      expect([now, await state(alex, turn.id), await state(sam, turn.id)]).toEqual([now, mine, theirs]);
    }
    for (const [now, mine, theirs] of [['conflict', 'conflict', null], ['moot', 'done', 'done'], ['done', 'done', 'done']] as const) {
      await t.db.query(`UPDATE git_turn_undos SET state = $2 WHERE run_id = $1 AND state <> 'failed'`, [turn.run, now]);
      expect([now, await state(alex, turn.id), await state(sam, turn.id)]).toEqual([now, mine, theirs]);
    }
    // Undone or not, it happened: the turn stays.
    expect((await turns(alex)).map((each) => each.id)).toContain(turn.id);
  });

  it('has a push nobody reported a turn for, without numbers: a run on a computer of someone’s own', async () => {
    const onMac = await newChat(alex, 'Fix the build');
    const run = await work.ask(alex, onMac, 'Fix the build');
    const branch = `otterflo/chat-${onMac.slice(0, 8)}-fix-the-build`;
    await work.push(run, api, branch);
    // While the run works its turn may still come.
    expect((await turns(alex)).some((turn) => turn.runId === run)).toBe(false);
    await work.end(run);
    const row = (await t.db.query(`SELECT id, pushed_at FROM github_task_branches WHERE chat_id = $1`, [onMac])).rows[0] as Json;
    const none = { turn: null, added: null, removed: null, files: null, commits: null, pushed: true, undo: null, at: row.pushed_at.toISOString() };
    expect((await turns(alex)).find((turn) => turn.id === row.id)).toMatchObject({ ...none, branchId: row.id, runId: run, title: 'Fix the build', chatId: onMac, branch });
    expect((await turns(sam)).find((turn) => turn.id === row.id)).toMatchObject({ ...none, runId: null, title: 'Changes in api', chatId: null, branch: null });
    expect(among(['build'], (await everythingFor(sam)).toLowerCase())).toEqual([]);
    expect(among([row.id], await everythingFor(dana))).toEqual([]);
    // Work that comes after it doesn't take it out of History.
    const next = await worked(alex, onMac, api, ['Pin the compiler']);
    expect((await turns(alex)).filter((turn) => turn.branchId === row.id).map((turn) => turn.id)).toEqual([next.id, row.id]);
    expect((await turns(sam)).filter((turn) => turn.branchId === row.id).map((turn) => turn.id)).toEqual([row.id]);
  });

  it("has a task's turns for everyone who opens the task, and by GitHub alone once they can't", async () => {
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Fix the login page' }).expect(201)).body as Json;
    const run = await work.startTask(alex, task.id);
    const { branch } = await work.turn(run, api, { subjects: [], changed: lines(7, 2, 1), whole: lines(7, 2, 1) });
    await work.turn(run, api, { turn: 2, subjects: ['Keep the session'], changed: lines(3, 0, 1), whole: lines(10, 2, 1) });
    await work.end(run);
    const ofTask = async (person: Person) => (await turns(person)).filter((turn) => turn.runId === run || /login|session/i.test(JSON.stringify(turn)));
    for (const person of [alex, sam]) {
      expect(await ofTask(person)).toMatchObject([
        { turn: 2, title: 'Keep the session', branch, chatId: null, added: 3 },
        { turn: 1, title: `${task.id} Fix the login page`, branch, chatId: null, added: 7, commits: 0 },
      ]);
    }
    // Which task it was for is its person's to open from here, as on Files Home.
    expect((await history(alex, 'limit=100')).runs.find((each: Json) => each.id === run)).toMatchObject({ kind: 'task', taskId: task.id });
    expect((await history(sam, 'limit=100')).runs.find((each: Json) => each.id === run)).toMatchObject({ kind: 'task', taskId: null });

    // The task is in a folder Sam can't open now: what isn't on GitHub is out of Sam's reach, and so is its title.
    for (const table of ['task_index', 'task_ids']) await t.db.query(`UPDATE ${table} SET root_id = $2 WHERE workspace_id = $1 AND task_id = $3`, [ws, finance.rootId, task.id]);
    expect(await ofTask(alex)).toHaveLength(2);
    expect(await ofTask(sam)).toEqual([]);
    await t.db.query(`UPDATE git_turn_changes SET pushed_at = now() WHERE run_id = $1`, [run]);
    const others = (await turns(sam)).filter((turn) => [3, 7].includes(turn.added));
    expect(others).toHaveLength(2);
    for (const turn of others) expect(turn).toMatchObject({ title: 'Changes in api', branch: null, runId: null, turn: null, chatId: null });
    expect(JSON.stringify(await turns(sam))).not.toMatch(/login|session/i);
  });

  it('is one history with files: page after page, each thing once, newest first', async () => {
    const chatId = await newChat(sam, 'Rate limits');
    const did: string[] = [];
    for (let n = 0; n < 4; n += 1) {
      did.unshift((await files.file(sam, engineering.rootId, `step ${n}.md`)).id as string);
      did.unshift((await worked(sam, chatId, api, [`Step ${n}`])).id);
    }
    for (const limit of [1, 3, 100]) {
      const seen: Json[] = [];
      let before = '';
      do {
        const page = await history(sam, `limit=${limit}&teamId=${engineering.id}${before && `&before=${encodeURIComponent(before)}`}`);
        const items = [...page.changes, ...page.repoChanges] as Json[];
        expect(items.length).toBeLessThanOrEqual(limit);
        // Nothing on this page is newer than anything on the page before.
        if (seen.length && items.length) expect(Math.max(...items.map((item) => Date.parse(item.at)))).toBeLessThanOrEqual(Math.min(...seen.map((item) => Date.parse(item.at))));
        seen.push(...items);
        before = page.nextCursor ?? '';
      } while (before);
      expect(new Set(seen.map((item) => item.id)).size).toBe(seen.length);
      const mine = seen.map((item) => (item.nodeKind ? item.nodeId : item.id)).filter((id) => did.includes(id));
      expect(new Set(mine)).toEqual(new Set(did));
      if (limit === 1) expect(mine).toEqual(did);
    }
  });

  it('loses none of several turns in one millisecond', async () => {
    const chatId = await newChat(sam, 'Rate limits');
    const three: string[] = [];
    for (let n = 0; n < 3; n += 1) three.push((await worked(sam, chatId, api, [`Close ${n}`], { push: true })).id);
    // A Date holds milliseconds, and the database a thousand times more.
    await t.db.query(
      `UPDATE git_turn_changes g SET created_at = x.at, pushed_at = x.at
       FROM (SELECT id, date_trunc('milliseconds', now()) + make_interval(secs => n * 0.0001) AS at FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, n)) x WHERE g.id = x.id`,
      [three],
    );
    // To Sam they are by when they ended, to Alex by when GitHub had them.
    for (const person of [sam, alex]) {
      const seen: string[] = [];
      let before = '';
      do {
        const page = await history(person, `limit=1&who=agents${before && `&before=${encodeURIComponent(before)}`}`);
        seen.push(...page.repoChanges.map((turn: Json) => turn.id));
        before = page.nextCursor ?? '';
      } while (before);
      expect(seen.filter((id) => three.includes(id))).toEqual([...three].reverse());
    }
  });

  it('has what just happened though the clocks of the server and the database don’t agree', async () => {
    const chatId = await newChat(sam, 'Rate limits');
    for (const ahead of [5, -5]) {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ahead * 60_000 });
      try {
        const turn = await worked(sam, chatId, api, ['Read the clock'], { push: true });
        // The database says when a turn ended, the server when GitHub had it.
        for (const person of [sam, alex]) expect((await turns(person)).map((each) => each.id), `${ahead} minutes`).toContain(turn.id);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('goes through more turns and pushes than it reads at once, and misses none', async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: sam.userId }).expect(204);
    const [byTurn, byPush] = [await newChat(sam, 'By turn'), await newChat(sam, 'By push')];
    const turn = await worked(sam, byTurn, books, ['Post the invoices'], { push: true });
    const push = await work.ask(sam, byPush, 'By push');
    await work.push(push, books, `otterflo/chat-${byPush.slice(0, 8)}-by-push`);
    await work.end(push);
    // Both of them 250 times over, minutes apart: 210 pushes with a turn, then both kinds in turns, then those without.
    await t.db.query(
      `CREATE TABLE copies AS SELECT n + (place - 1) * 210 AS ago, x.of, gen_random_uuid() AS chat, gen_random_uuid() AS run, gen_random_uuid() AS branch
       FROM generate_series(1, 250) n, unnest($1::uuid[]) WITH ORDINALITY AS x(of, place)`,
      [[byTurn, byPush]],
    );
    const copy = (table: string, chat: string, patch: string) =>
      t.db.query(`INSERT INTO ${table} SELECT made.* FROM ${table} x JOIN copies c ON c.of = x.${chat} CROSS JOIN LATERAL jsonb_populate_record(NULL::${table}, to_jsonb(x) || jsonb_build_object(${patch})) AS made`);
    const [at, branch] = [`now() - make_interval(mins => c.ago::int)`, `'otterflo/chat-' || left(c.chat::text, 8)`];
    await copy('chats', 'id', `'id', c.chat`);
    await copy('runs', 'chat_id', `'id', c.run, 'chat_id', c.chat, 'message_id', NULL`);
    await copy('github_task_branches', 'chat_id', `'id', c.branch, 'chat_id', c.chat, 'branch', ${branch}, 'last_run_id', c.run, 'pushed_at', ${at}`);
    await copy('git_turn_changes', 'chat_id', `'id', gen_random_uuid(), 'chat_id', c.chat, 'branch', ${branch}, 'run_id', c.run, 'branch_id', c.branch, 'created_at', ${at}, 'pushed_at', ${at}`);
    const { rows } = await t.db.query(
      `SELECT id FROM git_turn_changes WHERE mount_id = $1 UNION ALL SELECT id FROM github_task_branches b WHERE mount_id = $1 AND NOT EXISTS (SELECT 1 FROM git_turn_changes g WHERE g.branch_id = b.id)`,
      [books.id],
    );
    const inBooks = rows.map((row) => row.id as string);
    expect(inBooks).toHaveLength(502);
    expect(inBooks).toContain(turn.id);

    // To Alex they are somebody else's, so by when GitHub had them; to Sam, whose chats they are, by when they ended.
    for (const person of [alex, sam]) {
      const seen: Json[] = [];
      let before = '';
      do {
        const page = await history(person, `teamId=${finance.id}${before && `&before=${encodeURIComponent(before)}`}`);
        seen.push(...page.repoChanges);
        before = page.nextCursor ?? '';
      } while (before);
      expect(seen).toHaveLength(502);
      expect(new Set(seen.map((each) => each.id))).toEqual(new Set(inBooks));
      expect(seen.map((each) => each.at)).toEqual(seen.map((each) => each.at).sort().reverse());
    }
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${sam.userId}`).expect(204);
    await t.db.query(`DELETE FROM chats WHERE id IN (SELECT chat FROM copies UNION SELECT of FROM copies)`);
    await t.db.query(`DROP TABLE copies`);
  });

  it('is agents’ work, in team folders: there with who=agents and its team, never in a folder’s own history', async () => {
    const chatId = await newChat(alex, 'Close the books');
    const run = await work.ask(alex, chatId, 'Close the books');
    const { branch, sha } = await work.turn(run, books, { subjects: ['Post the invoices'], changed: lines(4, 0, 1), whole: lines(4, 0, 1) });
    await work.push(run, books, branch, sha);
    await work.end(run);
    const titles = async (person: Person, query: string) => (await turns(person, `limit=100&${query}`)).map((turn) => turn.title);
    expect(await titles(alex, `teamId=${finance.id}`)).toEqual(['Post the invoices']);
    expect(await titles(alex, `teamId=${engineering.id}`)).toEqual((await titles(alex, '')).filter((title) => title !== 'Post the invoices'));
    expect(await titles(alex, 'who=agents')).toEqual(await titles(alex, ''));
    for (const none of ['who=people', 'teamId=private', `folderId=${finance.rootId}`, `teamId=${general.id}`]) expect(await titles(alex, none), none).toEqual([]);
    for (const person of [sam, dana]) expect(among(['invoices', 'books'], (await everythingFor(person)).toLowerCase())).toEqual([]);

    // Nor is one in a hidden folder there for anyone, as no file in it is.
    const tools = await work.mount('acme/tools', '/Engineering/.tools/build');
    const hidden = await worked(alex, chatId, tools, ['Speed up the build'], { push: true });
    for (const person of [alex, sam]) expect(among(['acme/tools', '.tools', hidden.id, 'Speed up'], await everythingFor(person))).toEqual([]);

    // A key answers as its person does.
    const { key } = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body as Json;
    const res = await fetch(`${t.url}/v1/workspaces/${ws}/history?limit=100&teamId=${finance.id}`, { headers: { authorization: `Bearer ${key}` } });
    expect(((await res.json()) as Json).repoChanges).toEqual(await turns(alex, `limit=100&teamId=${finance.id}`));

    // The repo is gone from Otterflo, and what was done in it with it.
    await alex.agent.delete(`/v1/plugins/repos/${books.id}`).expect(204);
    expect(await titles(alex, `teamId=${finance.id}`)).toEqual([]);
  });
});
