// The repos with new work on Files Home (contracts/product-api.md, "Files Home", "Repo changes"):
// one entry per branch that got new work since the person's last visit, in the folders they can
// open. A chat's title and the words that made it stay its person's: someone else's branch goes by
// its pull request or a commit that doesn't hold them, and only once it reached GitHub. The suite
// plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

/** What Alex typed first, so the chat's title, its branch's name and its leftover commits. */
const TITLE = 'why do we lose customers in March';
const SLUG = 'why-do-we-lose-customers-in-march';

describe('Files Home: repos with new work (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  /** Owner: opens every team folder. */
  let alex: Person;
  /** Member of General and Engineering. */
  let sam: Person;
  /** Member of General only. */
  let dana: Person;
  let engineering: Json;
  let finance: Json;
  /** acme/api in Engineering: Dana can't open it. */
  let api: Json;
  /** acme/books in Finance: only Alex can open it. */
  let books: Json;
  /** acme/web in General. */
  let web: Json;

  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const home = async (person: Person, include = 'repos') => (await person.agent.get(`/v1/workspaces/${ws}/files-home?include=${include}`).expect(200)).body as Json;
  const repos = async (person: Person) => (await home(person)).repoChanges as Json[];
  const branchRow = async (chatId: string) => (await t.db.query(`SELECT id, branch, pushed_at FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0] as Json;
  const of = async (person: Person, chatId: string) => {
    const { id } = await branchRow(chatId);
    return (await repos(person)).find((change) => change.id === id);
  };
  const lines = (added: number, removed: number, files: number) => ({ added, removed, files });
  /** One run of a chat with one turn in a repo, pushed or not. */
  const worked = async (chatId: string, mount: Json, subjects: string[], options: { push?: boolean; whole?: ReturnType<typeof lines>; person?: Person } = {}) => {
    const run = await work.ask(options.person ?? alex, chatId, TITLE);
    const { branch, sha } = await work.turn(run, mount, { subjects, changed: lines(5, 1, 1), whole: options.whole ?? lines(5, 1, 1) });
    if (options.push) await work.push(run, mount, branch, sha);
    await work.end(run);
    return { run, branch, sha };
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api', 'acme/books', 'acme/web']);
    api = await work.mount('acme/api', '/Engineering/api');
    books = await work.mount('acme/books', '/Finance/books');
    web = await work.mount('acme/web', '/General/web');
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  it('is in the answer only when it is asked for, and changes nothing else in it', async () => {
    const plain = (await alex.agent.get(`/v1/workspaces/${ws}/files-home`).expect(200)).body as Json;
    expect(plain).not.toHaveProperty('repoChanges');
    expect(await home(alex)).toEqual({ ...plain, repoChanges: [] });
    expect(Object.keys(await home(alex)).at(-1)).toBe('repoChanges');
    expect(await home(alex, 'own,lines')).not.toHaveProperty('repoChanges');
  });

  describe("a chat's branch", () => {
    let chatId: string;
    let branch: string;

    it("shows its own person the work as it is now, and nobody else until it reached GitHub", async () => {
      chatId = await newChat(alex, TITLE);
      const run = await work.ask(alex, chatId, TITLE);
      // A branch with no finished turn on it holds no work yet, not even for its own person.
      await work.branch(run, api);
      expect(await repos(alex)).toEqual([]);
      ({ branch } = await work.turn(run, api, { subjects: ['Count who left', 'Answer Retry-After'], changed: lines(40, 8, 2), whole: lines(40, 8, 2) }));
      await work.end(run);
      expect(branch).toBe(`otterflo/chat-${chatId.slice(0, 8)}-${SLUG}`);
      const row = await branchRow(chatId);
      const turn = (await t.db.query(`SELECT created_at FROM git_turn_changes WHERE chat_id = $1`, [chatId])).rows[0] as Json;
      expect(await repos(alex)).toEqual([
        {
          id: row.id,
          repo: 'acme/api',
          name: 'api',
          path: '/Engineering/api',
          nodeId: expect.any(String),
          mountId: api.id,
          teamId: engineering.id,
          branch,
          title: 'Answer Retry-After',
          agent: { id: 'opencode', name: 'OpenCode' },
          person: { userId: alex.userId, name: 'Alex Morgan' },
          chatId,
          added: 40,
          removed: 8,
          files: 2,
          commits: 2,
          pullRequest: null,
          at: turn.created_at.toISOString(),
        },
      ]);
      expect(Object.keys((await repos(alex))[0]!)).toEqual(['id', 'repo', 'name', 'path', 'nodeId', 'mountId', 'teamId', 'branch', 'title', 'agent', 'person', 'chatId', 'added', 'removed', 'files', 'commits', 'pullRequest', 'at']);
      // Sam opens the repo, not the chat: work that is only in its sandbox is none of Sam's.
      expect(await repos(sam)).toEqual([]);
    });

    it('shows it to who opens the folder once it is pushed, by neither its title nor its name', async () => {
      const run = await work.ask(alex, chatId);
      const { sha } = await work.turn(run, api, { subjects: ['Read the limits'], changed: lines(2, 0, 1), whole: lines(42, 8, 3) });
      await work.push(run, api, branch, sha);
      await work.end(run);
      const [mine, theirs] = [await of(alex, chatId), await of(sam, chatId)];
      expect(mine).toMatchObject({ title: 'Read the limits', chatId, branch, added: 42, removed: 8, files: 3, commits: 3 });
      const pushed = (await t.db.query(`SELECT max(pushed_at) AS at FROM git_turn_changes WHERE chat_id = $1`, [chatId])).rows[0] as Json;
      // When it reached GitHub, not when the chat did it.
      expect(theirs).toEqual({ ...mine, chatId: null, branch: null, at: pushed.at.toISOString() });
      // Dana can't open Engineering: no sign of it, for all of Home.
      const forDana = JSON.stringify(await home(dana, 'own,repos,lines'));
      expect(JSON.parse(forDana).repoChanges).toEqual([]);
      for (const word of ['api', 'Engineering', engineering.id, api.id, 'Read the limits']) expect(forDana).not.toContain(word);
    });

    it("never shows anyone else the chat's title, wherever it went", async () => {
      // What the runner commits of leftover work is called what the chat is.
      await worked(chatId, api, [TITLE], { push: true, whole: lines(43, 8, 3) });
      expect(await of(alex, chatId)).toMatchObject({ title: TITLE, commits: 4 });
      expect(await of(sam, chatId)).toMatchObject({ title: 'Read the limits', commits: 4, added: 43 });
      await worked(chatId, api, [`Undo: ${TITLE}`, "WIP: moved from Alex's MacBook", `Merge branch 'main' into ${branch}`, `chore: ${TITLE.toUpperCase()}`], { push: true, whole: lines(44, 8, 3) });
      expect(await of(sam, chatId)).toMatchObject({ title: 'Read the limits' });

      // Renamed since: what the commits before were called can't be told from the new title.
      await alex.agent.patch(`/v1/chats/${chatId}`).send({ title: 'Churn' }).expect(200);
      expect(await of(sam, chatId)).toMatchObject({ title: 'Changes in api' });
      expect(await of(alex, chatId)).toMatchObject({ title: `chore: ${TITLE.toUpperCase()}` });
      await alex.agent.patch(`/v1/chats/${chatId}`).send({ title: TITLE }).expect(200);

      // Not to someone the chat is shared with either: it is on their own chat list, not in a repo's change.
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
      expect(await of(sam, chatId)).toMatchObject({ title: 'Read the limits', chatId: null, branch: null });
      const text = JSON.stringify(await home(sam, 'own,repos,lines')).toLowerCase();
      for (const word of ['customers', 'churn', SLUG, chatId, chatId.slice(0, 8), 'macbook']) expect(text).not.toContain(word);
      await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    });

    it('goes by its pull request first', async () => {
      const set = (sql: string) => t.db.query(`UPDATE github_task_branches SET ${sql} WHERE chat_id = $1`, [chatId]);
      await set(`pr_number = 212, pr_title = 'Add Retry-After to 429 answers', pr_state = 'open', pr_url = 'https://github.com/acme/api/pull/212'`);
      const pullRequest = { number: 212, title: 'Add Retry-After to 429 answers', state: 'open', draft: false, url: 'https://github.com/acme/api/pull/212' };
      for (const person of [alex, sam]) expect(await of(person, chatId)).toMatchObject({ title: 'Add Retry-After to 429 answers', pullRequest });
      await set(`pr_state = 'merged'`);
      expect((await of(sam, chatId))!.pullRequest).toEqual({ ...pullRequest, state: 'merged' });
    });

    it("counts for others only what is on GitHub, not what the chat did since", async () => {
      const before = await of(sam, chatId);
      await worked(chatId, api, ['Drop the old table'], { whole: lines(99, 60, 7) });
      expect(await of(alex, chatId)).toMatchObject({ added: 99, removed: 60, files: 7, commits: 9 });
      // The branch's count is the unpushed turn's by now, so Sam gets none; the commits and the time stay.
      expect(await of(sam, chatId)).toEqual({ ...before, added: null, removed: null, files: null });
      expect(JSON.stringify(await repos(sam))).not.toMatch(/Drop the old table|:99\b/);
    });

    it('drops out when all of its new work was undone', async () => {
      const undone = await newChat(alex, 'Try a cache');
      const { run } = await worked(undone, api, ['Cache the limits']);
      expect(await of(alex, undone)).toMatchObject({ title: 'Cache the limits', added: 5 });
      const undo = (state: string) =>
        t.db.query(`INSERT INTO git_turn_undos (workspace_id, run_id, turn, mount_id, branch_id, mode, state) SELECT workspace_id, run_id, turn, mount_id, branch_id, 'drop', $2 FROM git_turn_changes WHERE run_id = $1`, [run, state]);
      await undo('failed');
      expect(await of(alex, undone)).toMatchObject({ added: 5 });
      await undo('pending');
      expect(await of(alex, undone)).toBeUndefined();
      // The next turn is new work again.
      await worked(undone, api, ['Cache them for a minute'], { whole: lines(3, 0, 1) });
      expect(await of(alex, undone)).toMatchObject({ title: 'Cache them for a minute', added: 3, commits: 1 });
    });

    it("shows a push from a Mac without numbers, once its run ended: such a run reports no turns", async () => {
      const onMac = await newChat(alex, 'Fix the build');
      const run = await work.ask(alex, onMac, 'Fix the build');
      const name = `otterflo/chat-${onMac.slice(0, 8)}-fix-the-build`;
      await work.push(run, web, name);
      expect(await of(alex, onMac)).toBeUndefined();
      await work.end(run);
      const at = (await branchRow(onMac)).pushed_at.toISOString();
      const change = { repo: 'acme/web', added: null, removed: null, files: null, commits: null, at };
      expect(await of(alex, onMac)).toMatchObject({ ...change, title: 'Fix the build', chatId: onMac, branch: name });
      for (const person of [sam, dana]) expect(await of(person, onMac)).toMatchObject({ ...change, title: 'Changes in web', chatId: null, branch: null });
    });
  });

  describe("a task's branch", () => {
    const task = async (team: Json, title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, title }).expect(201)).body as Json;
    const change = async (person: Person, taskId: string) => {
      const { rows } = await t.db.query(`SELECT id FROM github_task_branches WHERE workspace_id = $1 AND task_id = $2`, [ws, taskId]);
      return (await repos(person)).find((each) => each.id === rows[0].id);
    };

    it("goes by its name for everyone who opens the task, with no chat", async () => {
      const created = await task(engineering, 'Fix the login page');
      const run = await work.startTask(alex, created.id);
      const { branch } = await work.turn(run, api, { subjects: [], changed: lines(7, 2, 1), whole: lines(7, 2, 1) });
      await work.end(run);
      expect(branch).toBe(`otterflo/${created.id}-fix-the-login-page`);
      for (const person of [alex, sam]) {
        expect(await change(person, created.id)).toMatchObject({ title: `${created.id} Fix the login page`, branch, chatId: null, added: 7, removed: 2, files: 1, commits: 0, person: { userId: alex.userId } });
      }

      // The task moved to a folder Sam can't open: what isn't on GitHub is out of Sam's reach, and so is its title.
      await t.db.query(`UPDATE task_index SET root_id = $2 WHERE workspace_id = $1 AND task_id = $3`, [ws, finance.rootId, created.id]);
      await t.db.query(`UPDATE task_ids SET root_id = $2 WHERE workspace_id = $1 AND task_id = $3`, [ws, finance.rootId, created.id]);
      expect(await change(alex, created.id)).toMatchObject({ title: `${created.id} Fix the login page` });
      expect(await change(sam, created.id)).toBeUndefined();
      await t.db.query(`UPDATE github_task_branches SET pushed_at = now() WHERE task_id = $1`, [created.id]);
      await t.db.query(`UPDATE git_turn_changes SET pushed_at = now() WHERE task_id = $1`, [created.id]);
      expect(await change(sam, created.id)).toMatchObject({ title: 'Changes in api', branch: null, chatId: null });
      expect(JSON.stringify(await repos(sam))).not.toMatch(/login/i);
    });

    it('goes with its task', async () => {
      const created = await task(engineering, 'Tidy the styles');
      const run = await work.startTask(alex, created.id);
      await work.turn(run, api, { subjects: ['Sort the colors'], changed: lines(1, 1, 1), whole: lines(1, 1, 1) });
      await work.end(run);
      expect(await change(sam, created.id)).toMatchObject({ title: 'Sort the colors' });
      const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
      expect((await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${created.nodeId}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })).ok).toBe(true);
      await eventually(async () => ((await change(sam, created.id)) === undefined ? true : undefined));
      expect(await change(alex, created.id)).toBeUndefined();
    });
  });

  it('covers what is new since the last visit, newest work first', async () => {
    const all = await repos(alex);
    expect(all.length).toBeGreaterThan(3);
    expect(all.map((change) => change.at)).toEqual(all.map((change) => change.at).sort().reverse());

    // Sam's last visit ended just now: what came before is old news, though a chat works on it later.
    const early = await newChat(alex, 'Two halves');
    await worked(early, api, ['First half']);
    await sam.agent.post(`/v1/workspaces/${ws}/files-home/seen`).expect(200);
    await t.db.query(`UPDATE files_home_visits SET previous_seen_at = last_seen_at, previous_seen_seq = last_seen_seq WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
    const visit = await home(sam);
    expect(visit.since).not.toBeNull();
    expect(visit.repoChanges).toEqual([]);

    // Made before Sam's visit and pushed after it: new to Sam. Alex's own list starts a week back.
    const second = await worked(early, api, ['Second half'], { push: true });
    expect((await repos(sam)).map((change) => change.title)).toEqual(['Second half']);
    expect((await repos(sam))[0]!.at > visit.since).toBe(true);
    expect((await of(alex, early))!.title).toBe('Second half');
    await t.db.query(`UPDATE git_turn_changes SET created_at = created_at - interval '8 days' WHERE chat_id = $1`, [early]);
    expect(await of(alex, early)).toBeUndefined();
    expect((await repos(sam)).map((change) => change.title)).toEqual(['Second half']);
    expect(second.branch).toContain('two-halves');
  });

  it('leaves out deleted chats and removed repos, keeps an archived chat and one of a person who left', async () => {
    const [archived, deleted, left, elsewhere] = [await newChat(alex, 'Archive me'), await newChat(alex, 'Delete me'), await newChat(dana, 'Before I go'), await newChat(alex, 'Close the books')];
    await worked(archived, web, ['Archived work'], { push: true });
    await worked(deleted, web, ['Deleted work'], { push: true });
    await worked(left, web, ['Last work'], { push: true, person: dana });
    await worked(elsewhere, books, ['Post the invoices'], { push: true });
    const titles = async (person: Person) => (await repos(person)).map((change) => change.title as string);
    expect(await titles(sam)).toEqual(['Last work', 'Deleted work', 'Archived work', 'Second half']);

    await alex.agent.put(`/v1/chats/${archived}/archive`).expect(200);
    await alex.agent.delete(`/v1/chats/${deleted}`).expect((res) => expect([200, 204]).toContain(res.status));
    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, dana.userId]);
    expect(await titles(sam)).toEqual(['Last work', 'Archived work', 'Second half']);
    expect((await of(sam, left))!.person).toEqual({ userId: dana.userId, name: 'Dana Brooks' });
    await dana.agent.get(`/v1/workspaces/${ws}/files-home?include=repos`).expect(404);

    expect(await titles(alex)).toContain('Post the invoices');
    await alex.agent.delete(`/v1/plugins/repos/${books.id}`).expect(204);
    await alex.agent.delete(`/v1/plugins/repos/${web.id}`).expect(204);
    expect(await titles(sam)).toEqual(['Second half']);
    for (const gone of ['Post the invoices', 'Last work', 'Archived work']) expect(await titles(alex)).not.toContain(gone);
  });
});
