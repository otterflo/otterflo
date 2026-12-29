// The changes across a workspace's repos (contracts/github.md, "Changes across repos"): what is open
// and what was merged in the folders a person can open, GitHub's pull requests and the work of
// Otterflo's chats and tasks in one list. Someone else's chat gives neither its title, its branch's
// name nor what it hasn't pushed, and a folder someone can't open gives nothing at all. GitHub is
// the fake provider; the suite plays the runner and sends GitHub's webhooks.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/github/lib/github-provider.js';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import type { FakeGithubProvider } from '../src/github/services/fake-github.provider.js';
import type { OpenPullsService } from '../src/pull-requests/services/open-pulls.service.js';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const WEBHOOK_SECRET = 'e2e-code-changes-webhook-secret';
/** What Alex typed first, so the chat's title and its branch's name. */
const TITLE = 'why do we lose customers in March';
const SLUG = 'why-do-we-lose-customers-in-march';

describe('Changes across repos (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  let fake: FakeGithubProvider;
  let openPulls: OpenPullsService;
  /** Owner: opens every team folder. */
  let alex: Person;
  /** Member of General and Engineering. */
  let sam: Person;
  /** Member of General only. */
  let dana: Person;
  /** Not in the workspace. */
  let casey: Person;
  let engineering: Json;
  let finance: Json;
  /** acme/api in Engineering: Dana can't open it. */
  let api: Json;
  /** acme/books in Finance: only Alex can open it. */
  let books: Json;
  /** acme/web in General. */
  let web: Json;
  let deliveries = 0;

  const changes = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/code-changes${query}`).expect(200)).body as Json;
  const refused = async (person: Person, query: string, status: number) => (await person.agent.get(`/v1/workspaces/${ws}/code-changes${query}`).expect(status)).body.error as Json;
  /** The one with this id, else undefined. */
  const of = async (person: Person, id: string, query = '?limit=50') => ((await changes(person, query)).items as Json[]).find((change) => change.id === id);
  /** Every page of a list, `limit` at a time. */
  const walk = async (person: Person, state: 'open' | 'merged', limit = 2) => {
    const items: Json[] = [];
    let counts: Json = {};
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: Json = await changes(person, `?state=${state}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(page.items.length).toBeLessThanOrEqual(limit);
      items.push(...page.items);
      ({ counts, nextCursor: cursor } = page as { counts: Json; nextCursor: string | null });
    }
    return { items, counts };
  };

  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body as Json;
  const branchRow = async (chatId: string) => (await t.db.query(`SELECT * FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0] as Json;
  /** One turn of a run in a repo, on GitHub too with `push`. */
  const turn = async (run: string, mount: Json, subjects: string[], push = false) => {
    const lines = { added: 5, removed: 1, files: 1 };
    const { branch, sha } = await work.turn(run, mount, { subjects, changed: lines, whole: lines });
    if (push) {
      fake.pushBranch(mount.repo, branch);
      await work.push(run, mount, branch, sha);
    }
    await work.end(run);
    return branch;
  };
  const worked = async (chatId: string, mount: Json, subjects: string[], options: { push?: boolean; person?: Person } = {}) =>
    turn(await work.ask(options.person ?? alex, chatId, TITLE), mount, subjects, options.push);
  /** The chat's Open pull request; answers its number. */
  const openChatPull = async (person: Person, chatId: string, mount: Json) => (await person.agent.post(`/v1/chats/${chatId}/pull-requests`).send({ mountId: mount.id }).expect(201)).body.number as number;
  /** What someone sees of acme/api's pull request once GitHub was asked about it, and said its size. */
  const sized = async (person: Person, number: number, size: { additions: number; deletions: number; changedFiles: number }) => {
    fake.sizes.set(`acme/api#${number}`, size);
    await t.db.query(`UPDATE github_task_branches SET merge_state_at = NULL WHERE pr_number = $1`, [number]);
    return eventually(async () => {
      const change = await of(person, `${api.id}:${number}`);
      return change!.changes ? change : undefined;
    });
  };
  /** A pull request someone opened on GitHub, which nobody told Otterflo of. */
  const onGithub = (repo: string, head: string, options: { title: string; author: string; draft?: boolean; headRepo?: string }) => {
    fake.pushBranch(repo, head);
    return fake.addPull(repo, { head, ...options });
  };
  const webhook = async (event: string, payload: Json, repo = 'acme/api') => {
    const [installation] = [...fake.installations.keys()];
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(installation) }, repository: { full_name: repo }, ...payload }));
    const answer = await t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `code-changes-${(deliveries += 1)}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'))
      .expect(200);
    return answer.body.status as string;
  };
  /** GitHub's word on a pull request, as its webhook has it. */
  const pullEvent = (action: string, number: number) => {
    const pull = fake.pulls.find((each) => each.number === number)!;
    const { title, state, draft, merged, headRef, headSha, baseRef } = pull;
    const head = { ref: headRef, sha: headSha, repo: { full_name: pull.headRepo ?? pull.repo } };
    return webhook('pull_request', { action, pull_request: { number, html_url: pull.url, title, state, draft, merged, merged_at: pull.mergedAt, head, base: { ref: baseRef, sha: 'c'.repeat(40) } } }, pull.repo);
  };
  const merge = async (number: number, at = new Date()) => {
    Object.assign(fake.pulls.find((pull) => pull.number === number)!, { state: 'closed', merged: true, mergedAt: at.toISOString() });
    expect(await pullEvent('closed', number)).toBe('handled');
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    casey = await t.signUp('Casey Reed');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const { MergeStatesService } = await import('../src/github/services/merge-states.service.js');
    const { OpenPullsService } = await import('../src/pull-requests/services/open-pulls.service.js');
    fake = t.app.get(FakeGithubProvider);
    openPulls = t.app.get(OpenPullsService);
    // Whether they merge is ready-to-merge's to test: here GitHub never says it in time.
    Object.assign(t.app.get(MergeStatesService), { delays: [], checksStartMs: 600_000 });
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api', 'acme/books', 'acme/web', 'acme/old']);
    api = await work.mount('acme/api', '/Engineering/api');
    books = await work.mount('acme/books', '/Finance/books');
    web = await work.mount('acme/web', '/General/web');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const repo of ['acme/api', 'acme/books', 'acme/web']) openPulls.changed(repo);
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  it('counts the repos of the folders someone opens, and says nothing of another', async () => {
    const nothing = (mounts: Json[]) => ({ items: [], counts: { open: 0, openCapped: false, merged: 0, byMount: Object.fromEntries(mounts.map((mount) => [mount.id, 0])) }, nextCursor: null, unread: [] });
    expect(await changes(alex)).toEqual(nothing([api, books, web]));
    expect(await changes(sam)).toEqual(nothing([api, web]));
    expect(await changes(dana)).toEqual(nothing([web]));
    expect(await changes(dana, '?state=merged')).toEqual(nothing([web]));
    await casey.agent.get(`/v1/workspaces/${ws}/code-changes`).expect(404);
    await t.browser().get(`/v1/workspaces/${ws}/code-changes`).expect(401);
  });

  it("refuses what it doesn't know, and a repo they can't open as if there were none", async () => {
    expect(await refused(sam, `?mountId=${books.id}`, 404)).toMatchObject({ code: 'not_found', message: 'Repo not found.' });
    expect(await refused(sam, `?mountId=${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`, 404)).toMatchObject({ message: 'Repo not found.' });
    expect((await changes(sam, `?mountId=${api.id.toUpperCase()}`)).counts.byMount).toEqual({ [api.id]: 0 });
    for (const query of ['?mountId=api', '?state=closed', '?limit=0', '?limit=51', '?limit=x', '?cursor=nope']) await refused(sam, query, 400);
    const cursor = (...place: string[]) => Buffer.from(JSON.stringify(place)).toString('base64url');
    const now = new Date().toISOString();
    for (const query of [
      `?cursor=${cursor('merged', now, books.id)}`,
      // Made up, though they look like one.
      `?state=merged&cursor=${cursor('merged', now, `${api.id}:5`)}`,
      `?state=merged&cursor=${cursor('merged', '2026-02-31T10:00:00Z', api.id)}`,
      `?state=merged&cursor=${cursor('merged', '0000-01-01T10:00:00Z', api.id)}`,
    ]) {
      expect((await refused(sam, query, 400)).message).toBe('That cursor is not one this list gave.');
    }
  });

  describe("people's own pull requests", () => {
    it('are there for whoever opens the repo, by their title and author', async () => {
      await t.db.query(`INSERT INTO github_person_links (user_id, provider, github_user_id, login, name, status) VALUES ($1, 'fake', '502', 'SamTaylor', 'Sam Taylor', 'active')`, [sam.userId]);
      const theirs = onGithub('acme/api', 'fix-login', { title: 'Keep people signed in', author: 'samtaylor' });
      const outside = onGithub('acme/api', 'docs-typo', { title: 'Fix a typo', author: 'drew-ellis', headRepo: 'drew-ellis/api', draft: true });
      const packages = onGithub('acme/api', 'packages', { title: 'Update packages', author: 'packages[bot]' });
      const listed = {
        id: `${api.id}:${theirs.number}`,
        mountId: api.id,
        repo: 'acme/api',
        name: 'api',
        teamId: engineering.id,
        nodeId: expect.any(String),
        number: theirs.number,
        url: theirs.url,
        title: 'Keep people signed in',
        state: 'open',
        draft: false,
        branch: 'fix-login',
        ready: null,
        by: { agent: null, person: { userId: sam.userId, name: 'Sam Taylor' } },
        chatId: null,
        taskId: null,
        changes: null,
        at: theirs.updatedAt,
      };
      for (const person of [alex, sam]) {
        const answer = await changes(person);
        expect(answer.items.find((change: Json) => change.number === theirs.number)).toEqual(listed);
        expect(answer.items.find((change: Json) => change.number === outside.number)).toMatchObject({ draft: true, branch: 'docs-typo', by: { agent: null, person: { userId: null, name: 'drew-ellis' } } });
        expect(answer.items.find((change: Json) => change.number === packages.number)).toMatchObject({ by: { agent: null, person: { userId: null, name: 'packages[bot]' } } });
        expect(answer.counts).toMatchObject({ open: 3, byMount: { [api.id]: 3, [web.id]: 0 } });
      }
      const forDana = JSON.stringify(await changes(dana));
      expect(JSON.parse(forDana)).toMatchObject({ items: [], counts: { open: 0, byMount: { [web.id]: 0 } } });
      for (const word of [api.id, 'acme/api', 'signed in', engineering.id]) expect(forDana).not.toContain(word);
    });

    it('come and go with GitHub: what a webhook tells is there at the next look', async () => {
      await changes(sam);
      const late = onGithub('acme/api', 'late', { title: 'Late idea', author: 'drew-ellis' });
      const id = `${api.id}:${late.number}`;
      // Nobody told Otterflo: the list is GitHub's from less than 15 seconds ago.
      expect(await of(sam, id)).toBeUndefined();
      await pullEvent('opened', late.number);
      expect(await of(sam, id)).toMatchObject({ title: 'Late idea' });
      late.title = 'Later idea';
      await pullEvent('edited', late.number);
      expect(await of(sam, id)).toMatchObject({ title: 'Later idea' });
      late.state = 'closed';
      await pullEvent('closed', late.number);
      expect(await of(sam, id)).toBeUndefined();
      // Closed or merged, a person's own isn't among the changes made in Otterflo.
      expect((await changes(sam, '?state=merged')).items).toEqual([]);
    });
  });

  describe("a chat's branch", () => {
    let chatId: string;
    let branch: string;
    let number: number;
    /** What nobody but the chat's people may read. */
    const secret = () => ['customers', SLUG, chatId, chatId.replaceAll('-', ''), chatId.slice(0, 8), 'Count who left'];

    it("is for the chat's people until it has a pull request, pushed or not", async () => {
      const before = await changes(sam);
      chatId = await newChat(alex, TITLE);
      branch = await worked(chatId, api, ['Count who left']);
      expect(branch).toContain(SLUG);
      const row = await branchRow(chatId);
      expect(await of(alex, row.id)).toEqual({
        id: row.id,
        mountId: api.id,
        repo: 'acme/api',
        name: 'api',
        teamId: engineering.id,
        nodeId: expect.any(String),
        number: null,
        url: null,
        title: 'Count who left',
        state: 'open',
        draft: false,
        branch,
        ready: null,
        by: { agent: { id: 'opencode', name: 'OpenCode' }, person: { userId: alex.userId, name: 'Alex Morgan' } },
        chatId,
        taskId: null,
        changes: { files: 1, added: 5, removed: 1 },
        at: expect.any(String),
      });
      expect((await changes(alex)).counts.byMount[api.id]).toBe(before.counts.byMount[api.id] + 1);
      // Not a sign of it for Sam, who opens the repo: not in the list, not in a count.
      expect(await changes(sam)).toEqual(before);
      await worked(chatId, api, ['Read the limits'], { push: true });
      expect(await of(alex, row.id)).toMatchObject({ title: 'Read the limits' });
      expect(await changes(sam)).toEqual(before);
    });

    it('is everyone’s who opens the repo with its pull request, by neither its title nor its name', async () => {
      number = await openChatPull(alex, chatId, api);
      const id = `${api.id}:${number}`;
      const [mine, theirs] = [await of(alex, id), await of(sam, id)];
      expect(mine).toMatchObject({ number, title: 'Read the limits', branch, chatId, ready: null, changes: { files: 1, added: 5, removed: 1 } });
      expect(theirs).toEqual({ ...mine, branch: null, chatId: null, changes: null, at: expect.any(String) });
      // One change, not two: the branch and its pull request are the same.
      expect((await walk(alex, 'open')).items.filter((change) => change.branch === branch)).toHaveLength(1);
      // Its size is what GitHub says of it.
      const known = await sized(sam, number, { additions: 9, deletions: 4, changedFiles: 2 });
      expect(known).toEqual({ ...theirs, changes: { files: 2, added: 9, removed: 4 } });
      expect((await of(alex, id))!.changes).toEqual(mine!.changes);
      // Work on it since that isn't on GitHub counts for its people alone, and nobody else sees a sign of it.
      await worked(chatId, api, ['Drop the old table']);
      const later = await of(alex, id);
      expect(Date.parse(later!.at)).toBeGreaterThan(Date.parse(mine!.at));
      expect(await of(sam, id)).toEqual(known);
      const text = JSON.stringify([await walk(sam, 'open'), await changes(sam, `?mountId=${api.id}`)]);
      for (const word of [...secret(), 'Drop the old table']) expect(text).not.toContain(word);
    });

    it('is still theirs once the chat is shared, now with the way to it', async () => {
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      expect(await of(sam, `${api.id}:${number}`)).toMatchObject({ title: 'Read the limits', chatId, branch: null });
      // Without a pull request yet, in a repo both open.
      await worked(chatId, web, ['Show the limits']);
      const row = (await t.db.query(`SELECT id FROM github_task_branches WHERE chat_id = $1 AND mount_id = $2`, [chatId, web.id])).rows[0] as Json;
      expect(await of(sam, row.id)).toMatchObject({ number: null, title: 'Show the limits', chatId, branch: null });
      await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
      expect(await of(sam, row.id)).toBeUndefined();
      expect(await of(sam, `${api.id}:${number}`)).toMatchObject({ chatId: null });
      expect(await of(alex, row.id)).toMatchObject({ title: 'Show the limits' });
    });

    it('goes with its chat, and its pull request stays without a sign of it', async () => {
      await alex.agent.delete(`/v1/chats/${chatId}`).expect((res) => expect([200, 204]).toContain(res.status));
      for (const person of [alex, sam]) {
        const { items } = await walk(person, 'open');
        expect(items.filter((change) => change.mountId === web.id)).toEqual([]);
        expect(items.find((change) => change.number === number)).toMatchObject({
          title: 'Read the limits',
          chatId: null,
          branch: null,
          changes: { files: 2, added: 9, removed: 4 },
          by: { agent: null, person: { userId: alex.userId, name: 'Alex Morgan' } },
        });
        for (const word of secret()) expect(JSON.stringify(items)).not.toContain(word);
      }
    });
  });

  describe("another pull request of a branch named as a chat's", () => {
    let chatId: string;
    let branch: string;
    let number: number;
    const row = () => branchRow(chatId);
    beforeAll(async () => {
      chatId = await newChat(alex, TITLE);
      branch = await worked(chatId, api, ['Hold the door'], { push: true });
      number = await openChatPull(alex, chatId, api);
      await pullEvent('opened', number);
    });

    it("isn't the chat's when it is a fork's, whatever GitHub tells of it", async () => {
      // The fork has the branch: nothing moves in this repo.
      const theirs = fake.addPull('acme/api', { head: branch, title: 'Let me in', author: 'drew-ellis', headRepo: 'drew-ellis/api' });
      for (const action of ['opened', 'synchronize', 'edited']) await pullEvent(action, theirs.number);
      expect(await row()).toMatchObject({ pr_number: number, pr_state: 'open', pr_title: 'Hold the door' });
      expect(await of(alex, `${api.id}:${number}`)).toMatchObject({ title: 'Hold the door', chatId, branch });
      expect(await of(alex, `${api.id}:${theirs.number}`)).toMatchObject({ title: 'Let me in', chatId: null, branch: null, ready: null, by: { agent: null, person: { userId: null, name: 'drew-ellis' } } });
      theirs.state = 'closed';
      await pullEvent('closed', theirs.number);
      expect(await row()).toMatchObject({ pr_number: number, pr_state: 'open' });
    });

    const mergedOne = async (person: Person) => {
      const { items, counts } = await changes(person, '?state=merged&limit=50');
      return { merged: counts.merged as number, change: (items as Json[]).find((change) => change.number === number) };
    };

    it('stays merged when its branch is deleted and someone edits it after', async () => {
      await sized(sam, number, { additions: 7, deletions: 2, changedFiles: 1 });
      await merge(number);
      const { merged, change } = await mergedOne(sam);
      expect(change).toMatchObject({ title: 'Hold the door', changes: { files: 1, added: 7, removed: 2 } });
      expect((await mergedOne(alex)).change).toMatchObject({ changes: { files: 1, added: 5, removed: 1 } });
      const { head_sha: head } = await row();
      await webhook('push', { ref: `refs/heads/${branch}`, after: '0'.repeat(40), deleted: true });
      expect(await mergedOne(sam)).toEqual({ merged, change });
      fake.pulls.find((pull) => pull.number === number)!.title = 'Hold the door open';
      await pullEvent('edited', number);
      expect(await row()).toMatchObject({ pr_number: number, pr_state: 'merged', pr_title: 'Hold the door open', head_sha: head });
      expect(await mergedOne(sam)).toEqual({ merged, change: { ...change, title: 'Hold the door open' } });
      // Sent before it was merged, and late.
      const pull = fake.pulls.find((each) => each.number === number)!;
      const now = { ...pull };
      Object.assign(pull, { state: 'open', merged: false, mergedAt: null, title: 'Hold the door' });
      for (const action of ['edited', 'synchronize']) await pullEvent(action, number);
      Object.assign(pull, now);
      expect(await mergedOne(sam)).toEqual({ merged, change: { ...change, title: 'Hold the door open' } });
    });

    it("is open again for the chat's people with work done since it was merged, pushed or not", async () => {
      const { id, pushed_sha: sha } = await row();
      const { merged, open } = (await changes(alex)).counts;
      expect(await of(alex, id)).toBeUndefined();
      // Merged while a run went on: its end says nothing that wasn't on GitHub.
      const [last] = (await t.db.query(`SELECT run_id, created_at FROM git_turn_changes WHERE branch_id = $1`, [id])).rows as [Json];
      await t.db.query(`UPDATE git_turn_changes SET created_at = now(), end_sha = $2 WHERE run_id = $1`, [last.run_id, sha]);
      expect(await of(alex, id)).toBeUndefined();
      // A run on a Mac reports no turns, and may tell only at its end of the push that was merged.
      await t.db.query(`UPDATE git_turn_changes SET created_at = $2, end_sha = $3 WHERE run_id = $1`, [last.run_id, last.created_at, 'e'.repeat(40)]);
      await t.db.query(`UPDATE github_task_branches SET merge_state_sha = pushed_sha WHERE id = $1`, [id]);
      const onMac = await work.ask(alex, chatId, TITLE);
      await work.push(onMac, api, branch, sha);
      await work.end(onMac);
      expect(await of(alex, id)).toBeUndefined();
      for (const push of [false, true]) {
        const subject = push ? 'Close it behind you' : 'Knock first';
        await worked(chatId, api, [subject], { push });
        expect(await of(alex, id)).toMatchObject({ number: null, url: null, title: subject, chatId, branch, ready: null, state: 'open' });
        expect(await of(sam, id)).toBeUndefined();
        expect((await changes(alex)).counts).toMatchObject({ merged, open: open + 1 });
      }
      // What was merged is there as well, without the size of what came after.
      expect((await mergedOne(alex)).change).toMatchObject({ title: 'Hold the door open', changes: null });
    });

    it('takes the place of the one before, and nothing GitHub tells of that one changes it', async () => {
      const next = await openChatPull(alex, chatId, api);
      await pullEvent('opened', next);
      // GitHub's word that the one before was merged can come after this one was opened.
      for (const action of ['edited', 'closed']) await pullEvent(action, number);
      expect(await row()).toMatchObject({ pr_number: next, pr_state: 'open', watch: true });
      expect(await of(alex, `${api.id}:${next}`)).toMatchObject({ chatId });
    });
  });

  describe("a task's branch", () => {
    it('is for whoever can open the task, and without it only what GitHub has', async () => {
      const task = await newTask('Fix the login page');
      const branch = await turn(await work.startTask(alex, task.id), api, []);
      const row = (await t.db.query(`SELECT id FROM github_task_branches WHERE task_id = $1`, [task.id])).rows[0] as Json;
      for (const person of [alex, sam]) expect(await of(person, row.id)).toMatchObject({ number: null, title: `${task.id} Fix the login page`, branch, taskId: task.id, chatId: null });

      // The task moved to a folder Sam can't open.
      const move = async (rootId: string) => {
        await t.db.query(`UPDATE task_index SET root_id = $2 WHERE workspace_id = $1 AND task_id = $3`, [ws, rootId, task.id]);
        await t.db.query(`UPDATE task_ids SET root_id = $2 WHERE workspace_id = $1 AND task_id = $3`, [ws, rootId, task.id]);
      };
      const before = (await changes(sam)).counts;
      await move(finance.rootId);
      expect(await of(sam, row.id)).toBeUndefined();
      expect((await changes(sam)).counts).toMatchObject({ open: before.open - 1, byMount: { [api.id]: before.byMount[api.id] - 1 } });
      const pull = onGithub('acme/api', branch, { title: 'Sign in again', author: 'otterflo-fake[bot]' });
      await pullEvent('opened', pull.number);
      const id = `${api.id}:${pull.number}`;
      expect(await of(alex, id)).toMatchObject({ title: 'Sign in again', branch, taskId: task.id });
      expect(await of(sam, id)).toMatchObject({ title: 'Sign in again', branch: null, taskId: null, changes: null });
      expect(JSON.stringify(await walk(sam, 'open'))).not.toMatch(new RegExp(`${task.id}|login-page`, 'i'));
      await move(engineering.rootId);
      expect(await of(sam, id)).toMatchObject({ branch, taskId: task.id });
    });
  });

  describe('pages and counts', () => {
    it('go through what is open once, newest first, also with changes of the same moment', async () => {
      const at = new Date(Date.now() - 60 * 60_000).toISOString();
      for (let n = 1; n <= 5; n += 1) Object.assign(onGithub('acme/web', `idea-${n}`, { title: `Idea ${n}`, author: 'drew-ellis' }), { updatedAt: at });
      openPulls.changed('acme/web');
      const own = await newChat(dana, 'Tidy the colors');
      await worked(own, web, ['Sort the colors'], { person: dana });
      for (const person of [alex, sam, dana]) {
        for (const limit of [1, 2, 50]) {
          const { items, counts } = await walk(person, 'open', limit);
          expect(new Set(items.map((change) => change.id)).size).toBe(items.length);
          expect(items.length).toBe(counts.open);
          expect(items.map((change) => change.at)).toEqual(items.map((change) => change.at).sort().reverse());
          for (const [mountId, count] of Object.entries(counts.byMount)) expect(items.filter((change) => change.mountId === mountId)).toHaveLength(count as number);
        }
      }
      expect((await changes(dana)).counts).toEqual({ open: 6, openCapped: false, merged: 0, byMount: { [web.id]: 6 } });
      // Dana's own branch, which Alex, an owner, can't read either.
      expect((await changes(alex)).counts.byMount[web.id]).toBe(5);
    });

    it('are of one repo alone when one is asked for', async () => {
      const all = await walk(sam, 'open');
      const one = await changes(sam, `?mountId=${web.id}&limit=50`);
      expect(one.items).toEqual(all.items.filter((change) => change.mountId === web.id));
      expect(one.counts).toEqual({ open: 5, openCapped: false, merged: 0, byMount: { [web.id]: 5 } });
    });

    it('have what was merged, made in Otterflo, in the folders they open', async () => {
      const at = new Date(Date.now() - 30 * 60_000);
      const merged: number[] = [];
      for (const [index, mount] of [api, api, api, web, books].entries()) {
        const chatId = await newChat(alex, TITLE);
        await worked(chatId, mount, [`Step ${index + 1}`], { push: true });
        merged.push(await openChatPull(alex, chatId, mount));
      }
      const before = (await changes(sam)).counts;
      // Three of the same second.
      for (const number of merged.slice(0, 3)) await merge(number, at);
      for (const number of merged.slice(3)) await merge(number);
      const { items, counts } = await walk(sam, 'merged', 1);
      expect(items.map((change) => change.title).slice(0, 1)).toEqual(['Step 4']);
      expect(items.map((change) => change.title).slice(1).sort()).toEqual(['Step 1', 'Step 2', 'Step 3']);
      expect(items[1]).toMatchObject({ id: `${api.id}:${items[1]!.number}`, state: 'merged', ready: null, draft: false, branch: null, chatId: null, at: at.toISOString(), by: { agent: { id: 'opencode' }, person: { name: 'Alex Morgan' } } });
      expect(counts).toMatchObject({ merged: 4, open: before.open - 4, byMount: { [api.id]: before.byMount[api.id] - 3, [web.id]: before.byMount[web.id] - 1 } });
      expect(JSON.stringify(items)).not.toContain('customers');
      expect((await walk(alex, 'merged')).items.map((change) => change.title)).toEqual(['Step 5', ...items.map((change) => change.title)]);
      expect(await changes(dana, '?state=merged')).toMatchObject({ items: [{ title: 'Step 4' }], counts: { merged: 1 } });
      expect((await changes(sam, `?state=merged&mountId=${web.id}`)).counts).toMatchObject({ merged: 1, byMount: { [web.id]: 5 } });
      // A cursor of one list starts no other.
      const { nextCursor } = await changes(sam, '?state=merged&limit=1');
      await refused(sam, `?state=open&cursor=${encodeURIComponent(nextCursor)}`, 400);
    });

    it("have one that is merged here at once, and GitHub's word on it moves its task to Done", async () => {
      const task = await newTask('Close the gap');
      await turn(await work.startTask(alex, task.id), api, ['Close the gap'], true);
      const row = async () => (await t.db.query(`SELECT pr_number, pr_state, head_sha FROM github_task_branches WHERE task_id = $1`, [task.id])).rows[0] as Json;
      // Its run's end opens one.
      const number = await eventually(async () => ((await row()).pr_number as number | null) ?? undefined);
      const page = `/v1/plugins/repos/${api.id}/pull-requests/${number}`;
      const { headSha } = (await alex.agent.get(page).expect(200)).body as Json;
      const before = (await changes(sam)).counts;
      await alex.agent.post(`${page}/merge`).send({ method: 'squash', sha: headSha }).expect(200);
      const merged = await changes(sam, '?state=merged&limit=1');
      expect(merged).toMatchObject({ items: [{ number, state: 'merged', taskId: task.id }], counts: { open: before.open - 1, merged: before.merged + 1 } });
      expect(await row()).toMatchObject({ pr_state: 'merged', head_sha: headSha });
      await pullEvent('closed', number);
      expect(await changes(sam, '?state=merged&limit=1')).toMatchObject({ items: [{ number }], counts: merged.counts });
      expect((await alex.agent.get(`/v1/tasks/${task.id}?workspaceId=${ws}`).expect(200)).body.status).toBe('done');
    });
  });

  describe('a repo GitHub is no help with', () => {
    let own: string;
    beforeAll(async () => {
      const chatId = await newChat(sam, 'Rate limits');
      await worked(chatId, api, ['Limit by address'], { person: sam });
      own = (await branchRow(chatId)).id as string;
    });
    /** GitHub answers this for a repo's list. */
    const answering = (repo: string, error: ProviderError) => {
      const real = fake.listPulls.bind(fake);
      openPulls.changed(repo);
      return vi.spyOn(fake, 'listPulls').mockImplementation(async (link, name, ...rest) => {
        if (name === repo) throw error;
        return real(link, name, ...rest);
      });
    };

    it('is named, keeps Otterflo’s own changes, and holds up no other', async () => {
      // Never read before by this name: there is no list from before.
      const old = await work.mount('acme/old', '/Engineering/old');
      answering('acme/old', new ProviderError(502, 'Bad gateway'));
      const { items, counts, unread } = await changes(sam, '?limit=50');
      expect(unread).toEqual([{ mountId: old.id, reason: 'unreachable' }]);
      expect(counts.byMount).toMatchObject({ [old.id]: null, [web.id]: 5, [api.id]: items.filter((change: Json) => change.mountId === api.id).length });
      expect(counts.open).toBe(items.length);
      expect(JSON.stringify(await changes(dana))).not.toContain(old.id);
      await alex.agent.delete(`/v1/plugins/repos/${old.id}`).expect(204);
    });

    it('shows what GitHub had before while its limit is used up', async () => {
      const before = await changes(sam, `?mountId=${api.id}&limit=50`);
      const asked = answering('acme/api', new ProviderError(429, "GitHub's rate limit for acme/api is used up until 14:05 UTC. Try again then."));
      const limited = await changes(sam, `?mountId=${api.id}&limit=50`);
      expect(limited).toEqual({ ...before, counts: { ...before.counts, byMount: { [api.id]: null } }, unread: [{ mountId: api.id, reason: 'rate_limited' }] });
      // Left alone for a moment, however many look.
      await Promise.all([changes(sam), changes(alex), changes(sam)]);
      expect(asked.mock.calls.filter(([, repo]) => repo === 'acme/api')).toHaveLength(1);
    });

    it('has only Otterflo’s own once its App can’t get to it any more', async () => {
      await t.db.query(`UPDATE repo_mounts SET removed_from_app_at = now() WHERE id = $1`, [api.id]);
      const asked = vi.spyOn(fake, 'listPulls');
      const { items, counts, unread } = await changes(sam, `?mountId=${api.id}&limit=50`);
      expect(unread).toEqual([{ mountId: api.id, reason: 'disconnected' }]);
      expect(counts).toMatchObject({ open: items.length, byMount: { [api.id]: null } });
      expect(items.map((change: Json) => change.id)).toContain(own);
      expect(items.map((change: Json) => change.title)).not.toContain('Keep people signed in');
      expect(asked).not.toHaveBeenCalled();
      await t.db.query(`UPDATE repo_mounts SET removed_from_app_at = NULL WHERE id = $1`, [api.id]);
      expect((await changes(sam)).unread).toEqual([]);
    });

    it('is gone with its folder', async () => {
      await alex.agent.delete(`/v1/plugins/repos/${api.id}`).expect(204);
      for (const person of [alex, sam]) {
        const text = JSON.stringify([await walk(person, 'open'), await walk(person, 'merged')]);
        for (const word of [api.id, 'acme/api', 'Limit by address', 'Keep people signed in', 'Step 1']) expect(text).not.toContain(word);
      }
      await refused(sam, `?mountId=${api.id}`, 404);
    });
  });

  it('counts the newest hundred of a repo with more, and says so', async () => {
    for (let n = 1; n <= 105; n += 1) onGithub('acme/web', `more-${n}`, { title: `More ${n}`, author: 'drew-ellis' });
    openPulls.changed('acme/web');
    const { items, counts } = await walk(sam, 'open', 50);
    expect(counts).toMatchObject({ open: 100, openCapped: true, byMount: { [web.id]: 100 } });
    expect(items).toHaveLength(100);
    const titles = items.map((change) => change.title);
    expect(titles).toContain('More 105');
    expect(titles).not.toContain('More 5');
  });

  it('asks GitHub once a repo for everyone who looks', async () => {
    const asked = vi.spyOn(fake, 'listPulls');
    await Promise.all([alex, sam, dana, alex, sam, dana, alex, sam, dana, alex].map((person) => changes(person, '?limit=50')));
    await changes(sam, '?state=merged');
    expect(asked.mock.calls.map(([, repo]) => repo).sort()).toEqual(['acme/books', 'acme/web']);
  });
});
