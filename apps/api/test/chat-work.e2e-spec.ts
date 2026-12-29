// What chats are about (contracts/product-api.md, "What chats are about"): for each of a person's
// chats, the repo it worked in or the file its newest run changed, whichever came last, else its
// focus, with the lines and files it changed and its pull request; and in a chat with other people
// the newest message a person typed. A shared chat shows each reader only what they can open of it; the
// chat list and the agents' own chat tool stay as they were.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

describe('what chats are about (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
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

  const newChat = async (person: Person, body: Json = {}) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send(body).expect(201)).body.id as string;
  const share = (chatId: string, people: Person[]) => alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map((person) => ({ userId: person.userId, access: 'view' })) }).expect(200);
  const list = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/chat-work`).expect(200)).body as Json;
  const workOf = async (person: Person, chatId: string) => ((await list(person)).items as Json[]).find((item) => item.chatId === chatId);
  /** A file is in the search index, which says where each one is, or gone from it. */
  const indexed = (nodeId: string, there = true) =>
    eventually(async () => ((await t.db.query(`SELECT 1 FROM search_documents WHERE node_id = $1 AND kind = 'file'`, [nodeId])).rowCount! > 0 === there ? true : undefined));
  const storage = async (person: Person, method: string, path: string, body?: Json) => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    expect(res.ok, await res.clone().text()).toBe(true);
  };
  /** The newest message in a chat with other people, as a person typed it. */
  const said = (person: Person, text: string) => ({ authorId: person.userId, authorName: person === alex ? 'Alex Morgan' : 'Sam Taylor', text, at: expect.any(String) });
  /** A chat that has nothing else to say. */
  const onlyWords = (chatId: string, lastMessage: Json) => ({ chatId, about: null, changes: null, pullRequest: null, lastMessage });
  const repoAbout = (mount: Json, path: string, team: Json, branch: string) => ({ kind: 'repo', name: path.split('/').at(-1), path, nodeId: expect.any(String), teamId: team.id, mountId: mount.id, branch });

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
    work = new AgentWork(t, ws, alex);
    await work.start(['acme/api', 'acme/books', 'acme/web']);
    api = await work.mount('acme/api', '/Engineering/api');
    books = await work.mount('acme/books', '/Finance/books');
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  it('answers nothing for chats with nothing to say, and 404 outside the workspace', async () => {
    const quiet = await newChat(alex, { title: 'Nothing yet' });
    expect(await list(alex)).toEqual({ items: [] });
    // A run that changed nothing says nothing either.
    await work.end(await work.ask(alex, quiet));
    expect(await list(alex)).toEqual({ items: [] });
    const stranger = await t.signUp('Casey Reed');
    await stranger.agent.get(`/v1/workspaces/${ws}/chat-work`).expect(404);
    await t.browser().get(`/v1/workspaces/${ws}/chat-work`).expect(401);
  });

  it('goes by the team or project a chat is focused on until it changes something, as each reader may see it', async () => {
    const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Spring launch' }).expect(201)).body as Json;
    const close = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: finance.id, name: 'Q4 close' }).expect(201)).body as Json;
    const [onProject, onTeam, onClose] = [await newChat(alex, { focusId: project.nodeId }), await newChat(alex, { focusId: engineering.rootId }), await newChat(alex, { focusId: close.nodeId })];
    for (const chatId of [onProject, onTeam, onClose]) await share(chatId, [dana]);
    expect(await workOf(alex, onProject)).toEqual({
      chatId: onProject,
      about: { kind: 'project', name: 'Spring launch', path: project.path, nodeId: project.nodeId, teamId: general.id, mountId: null, branch: null },
      changes: null,
      pullRequest: null,
      lastMessage: null,
    });
    expect(await workOf(alex, onTeam)).toMatchObject({ about: { kind: 'team', name: 'Engineering', path: '/Engineering', nodeId: engineering.rootId, teamId: engineering.id }, changes: null });
    expect(await workOf(alex, onClose)).toMatchObject({ about: { kind: 'project', name: 'Q4 close' } });
    // Dana opens General only: the other two say nothing at all.
    expect((await list(dana)).items).toEqual([await workOf(alex, onProject)]);
  });

  describe('files', () => {
    let chatId: string;
    let pricing: Json;

    it("names the file its newest finished run changed most, with the lines and files of that run", async () => {
      chatId = await newChat(alex, { title: 'why do we lose customers in March' });
      const first = await work.ask(alex, chatId, 'Write down why we lose customers in March');
      pricing = await work.save(first, '/General/Pricing.md', 'one\ntwo\nthree\n');
      await work.save(first, '/General/Notes.md', 'one\n');
      await indexed(pricing.id);
      // Not while the run works, nor while it waits for agents it started with its files so far on record.
      expect(await workOf(alex, chatId)).toBeUndefined();
      await work.park(first, ['/General/Notes.md', '/General/Pricing.md']);
      expect(await workOf(alex, chatId)).toBeUndefined();
      await work.end(first, ['/General/Notes.md', '/General/Pricing.md']);
      expect(await workOf(alex, chatId)).toEqual({
        chatId,
        about: { kind: 'file', name: 'Pricing.md', path: '/General/Pricing.md', nodeId: pricing.id, teamId: general.id, mountId: null, branch: null },
        changes: { added: 4, removed: 0, files: 2 },
        pullRequest: null,
        lastMessage: null,
      });

      // The next run that changes a file takes its place; one that changes none doesn't.
      const second = await work.ask(alex, chatId);
      pricing = await work.save(second, '/General/Pricing.md', 'one\n2\nthree\n', 1);
      await work.end(second, ['/General/Pricing.md']);
      expect(await workOf(alex, chatId)).toMatchObject({ about: { nodeId: pricing.id }, changes: { added: 1, removed: 1, files: 1 } });
      await work.end(await work.ask(alex, chatId));
      expect(await workOf(alex, chatId)).toMatchObject({ about: { nodeId: pricing.id }, changes: { files: 1 } });
    });

    it('follows a file that was renamed or moved, and drops one that was deleted', async () => {
      await storage(alex, 'PATCH', `/v1/nodes/${pricing.id}`, { name: 'Pricing v2.md' });
      await eventually(async () => ((await workOf(alex, chatId))?.about.name === 'Pricing v2.md' ? true : undefined));
      expect((await workOf(alex, chatId))!.about).toMatchObject({ path: '/General/Pricing v2.md', nodeId: pricing.id });

      await storage(alex, 'DELETE', `/v1/nodes/${pricing.id}`);
      await indexed(pricing.id, false);
      // The run before still has a file that is there.
      expect(await workOf(alex, chatId)).toMatchObject({ about: { kind: 'file', name: 'Notes.md' }, changes: { added: 1, removed: 0, files: 1 } });
    });

    it('goes by the path a run gave until its files are counted, and no longer than a few minutes', async () => {
      const fresh = await newChat(alex, { title: 'Draft the notes' });
      const run = await work.ask(alex, fresh);
      await work.save(run, '/General/Draft.md', 'one\n');
      await work.end(run, ['/General/Draft.md']);
      const uncounted = (ago: string) => t.db.query(`UPDATE runs SET file_changes = NULL, finished_at = now() - $2::interval WHERE id = $1`, [run, ago]);
      await uncounted('1 minute');
      expect(await workOf(alex, fresh)).toMatchObject({ about: { kind: 'file', name: 'Draft.md', path: '/General/Draft.md', nodeId: null, teamId: general.id }, changes: { added: null, removed: null, files: 1 } });
      // Never counted: what is at that path by now isn't known.
      await uncounted('11 minutes');
      expect(await workOf(alex, fresh)).toBeUndefined();
    });

    it('shows a reader of a shared chat only the files they can open, and counts only those', async () => {
      const mixed = await newChat(alex, { title: 'Margins by customer' });
      const run = await work.ask(alex, mixed, 'Work out the margins');
      const notes = await work.save(run, '/General/Margins.md', 'one\ntwo\n');
      const salaries = await work.save(run, '/Finance/Salaries.csv', 'a\nb\nc\nd\ne\n');
      await Promise.all([indexed(notes.id), indexed(salaries.id)]);
      await work.end(run, ['/Finance/Salaries.csv', '/General/Margins.md']);
      await share(mixed, [sam]);
      expect(await workOf(alex, mixed)).toMatchObject({ about: { name: 'Salaries.csv', teamId: finance.id }, changes: { added: 7, removed: 0, files: 2 } });
      expect(await workOf(sam, mixed)).toMatchObject({ about: { name: 'Margins.md', teamId: general.id }, changes: { added: 2, removed: 0, files: 1 } });

      // Only in Finance: for Sam, as if nothing happened.
      const hidden = await newChat(alex, { title: 'Payroll' });
      const payroll = await work.ask(alex, hidden, 'Sum the payroll');
      const total = await work.save(payroll, '/Finance/Total.csv', 'one\n');
      await indexed(total.id);
      await work.end(payroll, ['/Finance/Total.csv']);
      await share(hidden, [sam]);
      expect(await workOf(alex, hidden)).toMatchObject({ about: { name: 'Total.csv' } });
      expect(await workOf(sam, hidden)).toEqual(onlyWords(hidden, said(alex, 'Sum the payroll')));
      const text = JSON.stringify(await list(sam));
      for (const word of ['Salaries', 'Total.csv', 'Finance', finance.id, salaries.id, total.id]) expect(text).not.toContain(word);
    });

    it("shows a person's Private files to them alone, and never to a key", async () => {
      const own = await newChat(alex, { title: 'Private notes' });
      await work.end(await work.ask(alex, own, 'Note this down'), ['/Private/Notes to self.md']);
      await share(own, [sam]);
      expect(await workOf(alex, own)).toEqual({
        chatId: own,
        about: { kind: 'file', name: 'Notes to self.md', path: '/Private/Notes to self.md', nodeId: null, teamId: null, mountId: null, branch: null },
        changes: { added: null, removed: null, files: 1 },
        pullRequest: null,
        lastMessage: said(alex, 'Note this down'),
      });
      expect(await workOf(sam, own)).toEqual(onlyWords(own, said(alex, 'Note this down')));
      expect(JSON.stringify(await list(sam))).not.toContain('Notes to self');
      // Alex's own key opens no Private files; what a key opens, it says.
      const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
      const items = ((await (await fetch(`${t.url}/v1/workspaces/${ws}/chat-work`, { headers: { authorization: `Bearer ${key}` } })).json()) as Json).items as Json[];
      expect(items.find((item) => item.chatId === own)).toEqual(onlyWords(own, said(alex, 'Note this down')));
      expect(items.some((item) => item.chatId === chatId)).toBe(true);
    });
  });

  describe('repos', () => {
    let chatId: string;
    let branch: string;

    it('is about the repo it worked in, with the whole branch as its last turn left it', async () => {
      chatId = await newChat(alex, { title: 'Rate limits' });
      const first = await work.ask(alex, chatId, 'Add a Retry-After header');
      ({ branch } = await work.turn(first, api, { subjects: ['Answer Retry-After'], changed: { added: 40, removed: 8, files: 2 }, whole: { added: 40, removed: 8, files: 2 } }));
      expect(branch).toBe(`otterflo/chat-${chatId.slice(0, 8)}-rate-limits`);
      await work.end(first);
      expect(await workOf(alex, chatId)).toEqual({ chatId, about: repoAbout(api, '/Engineering/api', engineering, branch), changes: { added: 40, removed: 8, files: 2 }, pullRequest: null, lastMessage: null });

      // A line changed twice counts once: the branch's count, not a sum over its turns.
      const second = await work.ask(alex, chatId);
      await work.turn(second, api, { subjects: ['Read the limits'], changed: { added: 10, removed: 10, files: 1 }, whole: { added: 42, removed: 8, files: 3 } });
      await work.turn(second, api, { turn: 2, subjects: ['Test it'], changed: { added: 5, removed: 0, files: 1 }, whole: { added: 47, removed: 8, files: 4 } });
      await work.end(second);
      expect((await workOf(alex, chatId))!.changes).toEqual({ added: 47, removed: 8, files: 4 });
    });

    it('names the repo once a run made its branch there, and counts each turn as it ends, though the run goes on', async () => {
      const early = await newChat(alex, { title: 'Round the totals' });
      const run = await work.ask(alex, early);
      expect(await workOf(alex, early)).toBeUndefined();
      const made = await work.branch(run, api);
      expect(await workOf(alex, early)).toEqual({ chatId: early, about: repoAbout(api, '/Engineering/api', engineering, made), changes: null, pullRequest: null, lastMessage: null });
      await work.turn(run, api, { subjects: ['Round up'], changed: { added: 5, removed: 1, files: 1 }, whole: { added: 5, removed: 1, files: 1 } });
      expect((await workOf(alex, early))!.changes).toEqual({ added: 5, removed: 1, files: 1 });
      await work.turn(run, api, { turn: 2, subjects: ['Test it'], changed: { added: 9, removed: 0, files: 1 }, whole: { added: 14, removed: 1, files: 2 } });
      const last = await workOf(alex, early);
      expect(last!.changes).toEqual({ added: 14, removed: 1, files: 2 });
      await work.end(run);
      expect(await workOf(alex, early)).toEqual(last);
    });

    it("carries the branch's pull request, whatever its state", async () => {
      await t.db.query(`UPDATE github_task_branches SET pr_number = 212, pr_title = 'Add Retry-After to 429 answers', pr_state = 'open', pr_draft = true, pr_url = 'https://github.com/acme/api/pull/212' WHERE chat_id = $1`, [chatId]);
      expect((await workOf(alex, chatId))!.pullRequest).toEqual({ number: 212, title: 'Add Retry-After to 429 answers', state: 'open', draft: true, url: 'https://github.com/acme/api/pull/212' });
      await t.db.query(`UPDATE github_task_branches SET pr_state = 'merged', pr_draft = false WHERE chat_id = $1`, [chatId]);
      expect(await workOf(alex, chatId)).toMatchObject({ changes: { added: 47 }, pullRequest: { state: 'merged', draft: false } });
    });

    it('goes by whichever came last, a file or the repo', async () => {
      const run = await work.ask(alex, chatId, 'Write the note for the team');
      const note = await work.save(run, '/General/Rate limits.md', 'one\n');
      await indexed(note.id);
      await work.end(run, ['/General/Rate limits.md']);
      expect(await workOf(alex, chatId)).toMatchObject({ about: { kind: 'file', name: 'Rate limits.md' }, changes: { files: 1 }, pullRequest: null });

      const again = await work.ask(alex, chatId);
      await work.turn(again, api, { subjects: ['Round up'], changed: { added: 1, removed: 1, files: 1 }, whole: { added: 48, removed: 8, files: 4 } });
      await work.end(again, ['/General/Rate limits.md']);
      expect(await workOf(alex, chatId)).toMatchObject({ about: { kind: 'repo', name: 'api' }, changes: { added: 48, files: 4 }, pullRequest: { number: 212 } });
    });

    it("shows it to readers who can open the repo's folder, and nothing of it to the others", async () => {
      await share(chatId, [sam, dana]);
      expect(await workOf(sam, chatId)).toEqual(await workOf(alex, chatId));
      // Dana reads the chat and General, not Engineering: the file of the run before is all there is.
      expect(await workOf(dana, chatId)).toMatchObject({ about: { kind: 'file', name: 'Rate limits.md', teamId: general.id }, changes: { files: 1 }, pullRequest: null });
      const text = JSON.stringify(await list(dana));
      for (const word of ['acme', 'Engineering', 'otterflo/chat-', 'Retry-After', engineering.id, api.id]) expect(text).not.toContain(word);

      // Two repos, one of them in Finance: Sam sees the other, though it came first.
      const both = await newChat(alex, { title: 'Move the invoices' });
      const run = await work.ask(alex, both);
      await work.turn(run, api, { subjects: ['Send invoices'], changed: { added: 3, removed: 0, files: 1 }, whole: { added: 3, removed: 0, files: 1 } });
      await work.turn(run, books, { subjects: ['Take invoices'], changed: { added: 9, removed: 9, files: 9 }, whole: { added: 9, removed: 9, files: 9 } });
      await work.end(run);
      await share(both, [sam]);
      expect(await workOf(alex, both)).toMatchObject({ about: { name: 'books', teamId: finance.id }, changes: { files: 9 } });
      expect(await workOf(sam, both)).toMatchObject({ about: { name: 'api', teamId: engineering.id }, changes: { added: 3, removed: 0, files: 1 } });
    });

    it('keeps the last finished turn while a run works, though it pushed already', async () => {
      const { lastMessage, ...before } = (await workOf(alex, chatId))!;
      expect(lastMessage).toMatchObject({ text: 'Go on' });
      const run = await work.ask(alex, chatId);
      await work.push(run, api, branch);
      expect(await workOf(alex, chatId)).toMatchObject(before);
      const { sha } = await work.turn(run, api, { subjects: ['Say it in the docs'], changed: { added: 2, removed: 0, files: 1 }, whole: { added: 50, removed: 8, files: 5 } });
      await work.push(run, api, branch, sha);
      await work.end(run);
      expect((await workOf(alex, chatId))!.changes).toEqual({ added: 50, removed: 8, files: 5 });
    });

    it('counts nothing once a turn was undone, until the next one says what the branch has', async () => {
      const undo = (state: string) =>
        t.db.query(
          `INSERT INTO git_turn_undos (workspace_id, run_id, turn, mount_id, branch_id, mode, state)
           SELECT workspace_id, run_id, turn, mount_id, branch_id, 'revert', $2 FROM git_turn_changes WHERE chat_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [chatId, state],
        );
      // Left in place, or not done at all: the branch is as it was.
      await undo('failed');
      await undo('conflict');
      expect((await workOf(alex, chatId))!.changes).toEqual({ added: 50, removed: 8, files: 5 });
      await t.db.query(`DELETE FROM git_turn_undos WHERE workspace_id = $1`, [ws]);
      for (const state of ['pending', 'done']) {
        await undo(state);
        expect(await workOf(alex, chatId)).toMatchObject({ about: { kind: 'repo', branch }, changes: null, pullRequest: { number: 212 } });
        await t.db.query(`DELETE FROM git_turn_undos WHERE workspace_id = $1`, [ws]);
      }
      await undo('done');
      const run = await work.ask(alex, chatId);
      await work.turn(run, api, { subjects: ['Say it shorter'], changed: { added: 1, removed: 0, files: 1 }, whole: { added: 49, removed: 8, files: 5 } });
      await work.end(run);
      expect((await workOf(alex, chatId))!.changes).toEqual({ added: 49, removed: 8, files: 5 });
    });

    it("says no numbers for work a run on a Mac pushed: it reports no turns", async () => {
      const run = await work.ask(alex, chatId);
      await work.push(run, api, branch);
      await work.end(run);
      expect(await workOf(alex, chatId)).toMatchObject({ about: { kind: 'repo', branch }, changes: null, pullRequest: { number: 212 } });
    });
  });

  describe('the newest message', () => {
    const last = async (person: Person, chatId: string) => (await workOf(person, chatId))?.lastMessage;
    const people = (chatId: string, access: 'view' | 'reply', ...members: Person[]) =>
      alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: members.map((person) => ({ userId: person.userId, access })) }).expect(200);
    const takeOut = (chatId: string, person: Person) => alex.agent.delete(`/v1/chats/${chatId}/members/${person.userId}`).expect(204);
    const messages = async (chatId: string) => (await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;

    it('is the last a person typed, and only with other people in the chat', async () => {
      const chatId = await newChat(alex, { title: 'Exports' });
      const run = await work.ask(alex, chatId, 'How far are the exports?');
      // Alone in it: nothing to say. The words are the reader's own.
      expect(await workOf(alex, chatId)).toBeUndefined();
      await people(chatId, 'reply', sam);
      const first = said(alex, 'How far are the exports?');
      for (const person of [alex, sam]) expect(await workOf(person, chatId)).toEqual(onlyWords(chatId, first));
      expect((await last(sam, chatId)).at).toBe((await messages(chatId))[0]!.createdAt);

      // What the agent says, while it works and at its end, isn't a person's.
      await work.say(run, 'Two of three are done.');
      await work.end(run);
      expect((await messages(chatId)).at(-1)).toMatchObject({ role: 'assistant', content: 'Two of three are done.' });
      expect(await last(sam, chatId)).toEqual(first);

      // On one line.
      const second = await work.ask(sam, chatId, "Could they move up too?\n\n\tI'd like them before Friday.");
      const asked = said(sam, "Could they move up too? I'd like them before Friday.");
      for (const person of [alex, sam]) expect(await last(person, chatId)).toEqual(asked);

      // One that waits for the agent counts until its sender takes it back.
      const waiting = (await alex.agent.post(`/v1/runs/${second}/messages`).send({ content: 'x'.repeat(200), delivery: 'follow_up' }).expect(201)).body;
      expect(await last(sam, chatId)).toEqual(said(alex, `${'x'.repeat(139)}…`));
      await alex.agent.delete(`/v1/chats/${chatId}/messages/${waiting.id}`).expect(204);
      expect(await last(sam, chatId)).toEqual(asked);
      await work.end(second);

      // Alone again.
      await takeOut(chatId, sam);
      expect(await workOf(alex, chatId)).toBeUndefined();
    });

    it('is for the people of the chat, whatever of its work they can open, and gone with their place in it', async () => {
      const chatId = await newChat(alex, { title: 'Close the quarter' });
      const run = await work.ask(alex, chatId, 'Sum the invoices');
      const total = await work.save(run, '/Finance/Q4 total.csv', 'one\n');
      await indexed(total.id);
      await work.end(run, ['/Finance/Q4 total.csv']);
      await people(chatId, 'view', sam);
      expect(await workOf(alex, chatId)).toMatchObject({ about: { name: 'Q4 total.csv' }, changes: { files: 1 }, lastMessage: said(alex, 'Sum the invoices') });
      // Sam reads the chat, not Finance: no sign that there is more.
      const seen = onlyWords(chatId, said(alex, 'Sum the invoices'));
      expect(await workOf(sam, chatId)).toEqual(seen);
      const key = await keyOf(sam);
      const byKey = async () => (((await (await fetch(`${t.url}/v1/workspaces/${ws}/chat-work`, { headers: { authorization: `Bearer ${key}` } })).json()) as Json).items as Json[]).find((item) => item.chatId === chatId);
      expect(await byKey()).toEqual(seen);

      // Dana isn't in it, and Sam no longer is.
      expect(await workOf(dana, chatId)).toBeUndefined();
      await people(chatId, 'view', dana);
      await takeOut(chatId, sam);
      for (const item of [await workOf(sam, chatId), await byKey()]) expect(item).toBeUndefined();
      expect(await workOf(dana, chatId)).toEqual(seen);
      expect(JSON.stringify(await list(sam))).not.toContain('Sum the invoices');
    });

    it("is never an agent's, a routine's or a script's, though it wrote for a person", async () => {
      const chatId = await newChat(alex, { title: 'Notes' });
      await people(chatId, 'reply', sam);
      // Only agents have written so far.
      const row = (role: string, content: string, agent: Json | null, source: string | null = null) =>
        t.db.query(`INSERT INTO chat_messages (chat_id, role, content, author_name, author_agent, author_user_id, source) VALUES ($1, $2, $3, 'Alex Morgan', $4, $5, $6)`, [chatId, role, content, agent && JSON.stringify(agent), alex.userId, source]);
      const opencode = { id: 'opencode', name: 'OpenCode' };
      await row('assistant', 'I tidied them.', opencode, 'post');
      await row('assistant', 'Alex Morgan asked: "Tidy the notes".', opencode, 'final_answer');
      await row('assistant', 'The helper is done.', { id: 'claude-code', name: 'Claude Code' }, 'report');
      await row('user', 'CI failed on acme/api#212.', { id: 'github', name: 'GitHub' });
      expect(await workOf(sam, chatId)).toBeUndefined();
      const script = await fetch(`${t.url}/v1/chats/${chatId}/messages`, { method: 'POST', headers: { authorization: `Bearer ${await keyOf(sam)}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Nightly check: all green', agent: { id: 'opencode' } }) });
      expect(script.status, await script.clone().text()).toBe(201);
      await work.end(((await script.json()) as Json).runId);
      expect(await workOf(alex, chatId)).toBeUndefined();

      const routine = (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send({ name: 'Weekly report', folder: { teamId: general.id }, instruction: 'Sum up the week.', agent: { id: 'opencode' }, triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] }).expect(201)).body;
      const fired = (await alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body;
      await people(routine.action.chatId, 'view', sam);
      expect((await messages(routine.action.chatId))[0]).toMatchObject({ role: 'user', content: expect.stringContaining('Sum up the week.'), author: { userId: alex.userId } });
      expect(await workOf(sam, routine.action.chatId)).toBeUndefined();
      await work.end(fired.run.id);
      await alex.agent.delete(`/v1/routines/${routine.id}`).expect(204);
    });

    it("is never what Otterflo wrote for a person: a card's answer, a comment's prompt, an ask to fix", async () => {
      const chatId = await newChat(alex, { title: 'Orbit launch' });
      await people(chatId, 'view', dana);
      const typed = 'Get the Orbit post out (on time)';
      const run = await work.ask(alex, chatId, typed);
      const newest = async () => (await messages(chatId)).findLast((message) => message.role === 'user')!;

      // The label and the card's id are the agent's words.
      const asked = await work.call(run, 'ask_person', { id: 'orbit-post', title: 'Publish the Orbit post?', options: [{ label: 'Publish' }, { label: 'Hold for Monday' }] });
      await work.end(run);
      await alex.agent.post(`/v1/approvals/${asked.card.approvalId}`).send({ decision: 'allow_once', message: 'Publish' }).expect(200);
      const answer = await eventually(async () => ((await newest()).content === 'Publish (on orbit-post)' ? await newest() : undefined));
      expect(answer).toMatchObject({ author: { userId: alex.userId, agent: null } });
      expect(await last(dana, chatId)).toEqual(said(alex, typed));

      // Asked while it works, and once it's done: the branch, a file and a commit's subject are in a repo Dana can't open.
      const branch = await work.branch(answer.runId, api);
      const { ConversationAskService } = await import('../src/github/services/conversation-ask.service.js');
      const { checkAsk, conflictsAsk, undoAsk } = await import('../src/github/lib/ask-texts.js');
      const branchId = (await t.db.query(`SELECT id FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0].id as string;
      const fix = (kind: 'pull_conflicts' | 'check_failed' | 'undo_conflict', text: string) =>
        t.app.get(ConversationAskService).ask({ branchId, person: { userId: alex.userId, name: 'Alex Morgan', apiKey: null }, kind, text, data: { repo: 'acme/api' } });
      expect(await fix('pull_conflicts', conflictsAsk('main', branch, ['src/limits.ts']))).toMatchObject({ delivered: 'message' });
      expect((await newest()).content).toMatch(/^Merge main into otterflo\/chat-[^]*src\/limits\.ts, and push\.\n\nWhat Otterflo knows/);
      expect(await last(dana, chatId)).toEqual(said(alex, typed));
      await work.end(answer.runId);
      // The held ask started the chat's next run.
      await work.end(await eventually(async () => (await t.db.query(`SELECT id FROM runs WHERE chat_id = $1 AND finished_at IS NULL`, [chatId])).rows[0]?.id));
      for (const [kind, text] of [['pull_conflicts', conflictsAsk('main', branch, [])], ['check_failed', checkAsk('lint', 212)], ['undo_conflict', undoAsk('Answer Retry-After', 'acme/api')]] as const) {
        const started = await fix(kind, text);
        expect(started).toMatchObject({ delivered: 'new_run' });
        expect((await newest()).content).toBe(text);
        expect(await last(dana, chatId)).toEqual(said(alex, typed));
        await work.end(started.runId!);
      }
      expect(JSON.stringify(await list(dana))).not.toContain('otterflo/chat-');
      // An ask's words with the person's own after them are the person's.
      const like = 'Merge the notes into one, fix the conflicts, and push. Thanks!';
      await work.end(await work.ask(alex, chatId, like));
      expect(await last(dana, chatId)).toEqual(said(alex, like));

      // A comment that asks an agent makes a chat of its own.
      const writing = await work.ask(alex, chatId, 'Thanks (on orbit-posts)');
      expect(await last(dana, chatId)).toEqual(said(alex, 'Thanks (on orbit-posts)'));
      const brief = await work.save(writing, '/General/Brief.md', 'one\n');
      await work.end(writing);
      const comment = (await alex.agent.post(`/v1/workspaces/${ws}/files/${brief.id}/comments`).send({ body: 'Shorter, please. <@agent:opencode>' }).expect(201)).body;
      await people(comment.chatId, 'view', dana);
      const [prompt] = await messages(comment.chatId);
      expect(prompt).toMatchObject({ role: 'user', author: { userId: alex.userId, agent: null }, content: expect.stringContaining('Alex Morgan asked you in a comment on /General/Brief.md:') });
      expect(await last(dana, comment.chatId)).toBeUndefined();
      await work.end(prompt!.runId);
      await work.end(await work.ask(alex, comment.chatId, 'Alex Morgan asked for one more: a title'));
      expect(await last(dana, comment.chatId)).toEqual(said(alex, 'Alex Morgan asked for one more: a title'));
    });

    it("tells a card's answer from typed words whatever its label and its key hold", async () => {
      const chatId = await newChat(alex, { title: 'Many cards' });
      await people(chatId, 'view', dana);
      const run = await work.ask(alex, chatId, 'Ask me when you are ready');
      await work.end(run);
      const { answerText } = await import('../src/decision-cards/lib/decision-words.js');
      const row = (content: string) => t.db.query(`INSERT INTO chat_messages (chat_id, role, content, author_name, author_user_id) VALUES ($1, 'user', $2, 'Alex Morgan', $3)`, [chatId, content, alex.userId]);
      // The key of a card in another chat of theirs.
      await row('Publish (on orbit-post)');
      expect(await last(dana, chatId)).toEqual(said(alex, 'Publish (on orbit-post)'));
      for (const [label, key] of [['Hold it (on', 'orbit-post'], ['Publish', 'deploy (on staging)'], ['Later (on Friday)', 'x)'], ['', 'plan b'], ['Merged', `acme-studio/${'r'.repeat(100)}#1234567`], ['Stop (on\n(on', '(on (on )']] as const) {
        await t.db.query(
          `INSERT INTO approvals (id, tool, title, details, status, run_id, workspace_id, requested_for, card, message) VALUES (gen_random_uuid(), 'ask_person', 'Go on?', 'Go on?', 'allowed', $1, $2, $3, $4, $5)`,
          [run, ws, alex.userId, JSON.stringify({ kind: 'ask_person', key }), label],
        );
        await row(answerText(label, key));
        expect(await last(dana, chatId), key).toEqual(said(alex, 'Ask me when you are ready'));
      }
      // Typed: these name no card, or don't end as an answer does.
      for (const typed of ['Ship it (on staging)', 'Publish (on Orbit-post)', 'Not (on orbit-post) yet', 'See (deploy (on staging))']) {
        await row(typed);
        expect(await last(dana, chatId)).toEqual(said(alex, typed));
      }
    });

    it('looks no further back than the messages the thread opens with', async () => {
      const chatId = await newChat(alex, { title: 'Hourly check' });
      await people(chatId, 'view', sam);
      const typed = 'Say when something is new';
      await work.end(await work.ask(alex, chatId, typed));
      const agentSays = (times: number) =>
        t.db.query(
          `INSERT INTO chat_messages (chat_id, role, content, author_name, author_agent, author_user_id, created_at)
           SELECT $1, 'assistant', 'Nothing new.', 'Alex Morgan', '{"id":"opencode","name":"OpenCode"}', $2, now() + n * interval '1 millisecond' FROM generate_series(1, $3::int) n`,
          [chatId, alex.userId, times],
        );
      const opensWith = async () => (await messages(chatId)).some((message) => message.content === typed);
      await agentSays(200 - (await messages(chatId)).length);
      expect([await opensWith(), await last(sam, chatId)]).toEqual([true, said(alex, typed)]);
      // What people took back is in no thread, however much of it there is.
      await t.db.query(
        `INSERT INTO chat_messages (chat_id, role, content, author_name, author_user_id, delivery_state, created_at)
         SELECT $1, 'user', 'Never mind', 'Alex Morgan', $2, 'removed', now() + n * interval '1 millisecond' FROM generate_series(1, 200) n`,
        [chatId, alex.userId],
      );
      expect([await opensWith(), await last(sam, chatId)]).toEqual([true, said(alex, typed)]);
      await agentSays(1);
      expect([await opensWith(), await workOf(sam, chatId)]).toEqual([false, undefined]);
    });
  });

  it('leaves out archived and deleted chats, and what a removed repo or a lost membership took away', async () => {
    const web = await work.mount('acme/web', '/General/web');
    const worked = async (title: string) => {
      const chatId = await newChat(alex, { title });
      const run = await work.ask(alex, chatId);
      await work.turn(run, web, { subjects: ['Tidy the styles'], changed: { added: 1, removed: 0, files: 1 }, whole: { added: 1, removed: 0, files: 1 } });
      await work.end(run);
      await share(chatId, [dana]);
      return chatId;
    };
    const [archived, deleted, kept] = [await worked('Archive me'), await worked('Delete me'), await worked('Keep me')];
    for (const chatId of [archived, deleted, kept]) expect(await workOf(dana, chatId)).toMatchObject({ about: { name: 'web' } });

    // As the list: an archive is each person's own, a delete is for everyone.
    await alex.agent.put(`/v1/chats/${archived}/archive`).expect(200);
    expect(await workOf(alex, archived)).toBeUndefined();
    expect(await workOf(dana, archived)).toMatchObject({ about: { name: 'web' } });
    await alex.agent.delete(`/v1/chats/${deleted}`).expect((res) => expect([200, 204]).toContain(res.status));
    for (const person of [alex, dana]) expect(await workOf(person, deleted)).toBeUndefined();

    await alex.agent.delete(`/v1/plugins/repos/${web.id}`).expect((res) => expect([200, 204]).toContain(res.status));
    for (const person of [alex, dana]) expect(await workOf(person, kept)).toEqual(onlyWords(kept, said(alex, 'Go on')));

    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, dana.userId]);
    await dana.agent.get(`/v1/workspaces/${ws}/chat-work`).expect(404);
  });

  it("answers in the list's order, and leaves the list and the agents' own chat tool as they were", async () => {
    const chats = (await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[];
    const items = (await list(alex)).items as Json[];
    expect(items.map((item) => item.chatId)).toEqual(chats.map((chat) => chat.id).filter((id) => items.some((item) => item.chatId === id)));
    expect(items.length).toBeGreaterThan(5);
    for (const chat of chats) {
      expect(Object.keys(chat)).toEqual(['id', 'workspaceId', 'title', 'createdBy', 'agentId', 'effort', 'createdAt', 'updatedAt', 'activeRun', 'access', 'memberCount', 'pinned', 'archived', 'canDelete', 'focus', 'lead']);
    }

    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'An agent' }).expect(201)).body.key as string;
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    try {
      expect((await client.listTools()).tools.map((tool) => tool.name).filter((name) => /chat/.test(name)).sort()).toEqual(['delete_chat', 'list_chats', 'read_chat', 'update_chat']);
      const answer = (await client.callTool({ name: 'list_chats', arguments: {} })) as { content: Array<{ text: string }> };
      const rows = (JSON.parse(answer.content[0]!.text) as Json).chats as Json[];
      expect(rows.length).toBeGreaterThan(5);
      for (const row of rows) expect(Object.keys(row)).toEqual(['id', 'title', 'url', 'access', 'pinned', 'archived', 'working', 'updatedAt']);
    } finally {
      await client.close();
    }
  });
});
