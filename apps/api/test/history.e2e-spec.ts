// History (contracts/product-api.md, "History"): what changed in files and folders, newest first and
// page by page, each person only what is in folders they can open now. A line of the log keeps names
// and paths from when it was written, so most of this suite is people who may not know one of them:
// `everythingFor` asks every question a person could ask, on every page, and looks for it there.
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type By, FileWork, type Json, type Person } from './setup/file-work.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const MINUTE = 60_000;
const CLAUDE = { id: 'claude-code', name: 'Claude Code' };

describe('History (e2e)', () => {
  let t: TestApp;
  /** Owner: opens every team folder. */
  let alex: Person;
  /** Member of General and Engineering. */
  let sam: Person;
  /** Member of no team: General only. */
  let dana: Person;

  /** A workspace with a team Sam is in and one only its owner is in. */
  const newWorkspace = async () => {
    const ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    const team = async (name: string, color: string) => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((each) => each.isGeneral)!;
    const [engineering, finance] = [await team('Engineering', 'violet'), await team('Finance', 'red')];
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    const files = new FileWork(t, ws);

    const url = (query = '') => `/v1/workspaces/${ws}/history${query ? `?${query}` : ''}`;
    /** The first page of what this question answers. */
    const history = async (person: Person, query = ''): Promise<Json> => {
      await files.settled();
      return (await person.agent.get(url(query)).expect(200)).body as Json;
    };
    /** Every page's changes, one after the other. */
    const walk = async (person: Person, query = '', limit = 3): Promise<Json[]> => {
      const changes: Json[] = [];
      let before = '';
      do {
        const page = await history(person, `limit=${limit}${query && `&${query}`}${before && `&before=${encodeURIComponent(before)}`}`);
        expect(page.changes.length).toBeLessThanOrEqual(limit);
        changes.push(...page.changes);
        before = page.nextCursor ?? '';
      } while (before);
      expect(new Set(changes.map((change) => change.firstId)).size, 'nothing twice').toBe(changes.length);
      return changes;
    };
    /** Changes as a line each: what happened, where, and from where. */
    const told = async (person: Person, query = '') => (await walk(person, query)).map(sentence);
    /**
     * The whole text of every answer History has for a person, or for a key of theirs: without
     * filters and with each, for every team and every folder there is or was, page after page.
     */
    const everythingFor = async (person: Person, key?: string): Promise<string> => {
      await files.settled();
      const folders = [...t.storage.nodes.values()].filter((node) => node.workspaceId === ws && node.kind === 'folder').map((node) => node.id);
      const questions = ['', 'who=people', 'who=agents', 'teamId=private', ...[general, engineering, finance].map((each) => `teamId=${each.id}`), ...folders.map((id) => `folderId=${id}`)];
      if (folders.length > 1) questions.push(folders.slice(0, 20).map((id) => `folderId=${id}`).join('&'));
      const texts: string[] = [];
      for (const question of questions) {
        for (const limit of question ? [2] : [1, 100]) {
          let before = '';
          do {
            const path = url(`limit=${limit}${question && `&${question}`}${before && `&before=${encodeURIComponent(before)}`}`);
            const res = key ? await fetch(`${t.url}${path}`, { headers: { authorization: `Bearer ${key}` } }) : await person.agent.get(path);
            const text = 'body' in res && key ? await (res as unknown as Response).text() : (res as unknown as { text: string }).text;
            expect([200, 404], text).toContain(res.status);
            const { nextCursor, ...answer } = JSON.parse(text) as Json;
            texts.push(JSON.stringify(answer));
            before = nextCursor ?? '';
          } while (before);
        }
      }
      return texts.join('\n');
    };
    return { ws, general, engineering, finance, files, url, history, walk, told, everythingFor };
  };
  type Workspace = Awaited<ReturnType<typeof newWorkspace>>;

  /** The words that are in a text. */
  const among = (words: readonly string[], text: string) => words.filter((word) => text.includes(word));
  /** `move /General/plan.md < /General/Old/plan.md`, and `, gone` when it isn't there now. */
  const sentence = (change: Json) => `${change.kind} ${change.path}${change.before ? ` < ${change.before.path}` : ''}${change.gone ? ', gone' : ''}`;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('what it answers', () => {
    let w: Workspace;
    let plan: Json;
    beforeAll(async () => {
      w = await newWorkspace();
    });

    it('is empty at first, for everybody', async () => {
      for (const person of [alex, sam, dana]) {
        expect(await w.history(person)).toEqual({ since: null, changes: [], runs: [], repoChanges: [], routineChanges: [], nextCursor: null });
      }
    });

    it('has every change with who did it, its versions and where it is', async () => {
      plan = await w.files.file(alex, w.general.rootId, 'plan.md');
      const [create] = (await w.history(sam)).changes as Json[];
      expect(create).toEqual({
        id: expect.stringMatching(/^\d+$/),
        firstId: create!.id,
        nodeId: plan.id,
        rootId: w.general.rootId,
        parentId: w.general.rootId,
        nodeKind: 'file',
        name: 'plan.md',
        path: '/General/plan.md',
        mediaType: 'text/markdown',
        kind: 'create',
        fromVersion: null,
        version: 1,
        before: null,
        gone: false,
        by: { userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null, device: null },
        startedAt: create!.at,
        at: expect.any(String),
      });
      // One's own changes are in it too.
      expect((await w.history(alex)).changes).toEqual([create]);

      await w.files.save(sam, plan);
      await w.files.rename(sam, plan, 'Launch plan.md');
      const drafts = await w.files.folder(sam, w.general.rootId, 'Drafts');
      await w.files.move(sam, plan, drafts.id);
      await w.files.putBack(sam, plan, 1);
      await w.files.remove(sam, plan);
      const changes = (await w.history(dana)).changes as Json[];
      expect(changes.map(sentence)).toEqual([
        'delete /General/Drafts/Launch plan.md, gone',
        'restore /General/Drafts/Launch plan.md, gone',
        'move /General/Drafts/Launch plan.md < /General/Launch plan.md, gone',
        'create /General/Drafts',
        'rename /General/Launch plan.md < /General/plan.md, gone',
        // What it was called then.
        'update /General/plan.md, gone',
        'create /General/plan.md, gone',
      ]);
      const versions = Object.fromEntries(changes.map((change) => [change.kind + change.nodeKind, [change.fromVersion, change.version]]));
      expect(versions).toEqual({
        deletefile: [null, null],
        restorefile: [2, 3],
        movefile: [null, null],
        createfolder: [null, null],
        renamefile: [null, null],
        updatefile: [1, 2],
        createfile: [null, 1],
      });
      expect(changes[2]!.before).toEqual({ name: 'Launch plan.md', path: '/General/Launch plan.md', parentId: w.general.rootId });
      expect(changes[4]!.before).toEqual({ name: 'plan.md', path: '/General/plan.md', parentId: w.general.rootId });
    });

    it('tells a deleted file that was brought back from an older version that was put back', async () => {
      await w.files.bringBack({ person: sam, name: 'Sam Taylor' }, plan);
      await w.files.settled();
      const [back, gone] = (await w.history(dana)).changes as Json[];
      expect(back).toMatchObject({ kind: 'restore', fromVersion: 3, version: 3, gone: false });
      expect(gone).toMatchObject({ kind: 'delete', gone: false });
    });

    it('says where the visit before this one ended, as Files Home does', async () => {
      await sam.agent.post(`/v1/workspaces/${w.ws}/files-home/seen`).expect(200);
      expect((await w.history(sam)).since).toBeNull();
      await t.db.query(`UPDATE files_home_visits SET last_seen_at = now() - interval '2 hours' WHERE workspace_id = $1 AND user_id = $2`, [w.ws, sam.userId]);
      const { since } = await w.history(sam);
      expect(since).toBe((await sam.agent.get(`/v1/workspaces/${w.ws}/files-home`).expect(200)).body.since);
      expect(Date.now() - Date.parse(since)).toBeGreaterThan(110 * MINUTE);
      expect((await w.history(dana)).since).toBeNull();
    });

    it('takes what its parameters say and nothing else', async () => {
      for (const query of ['limit=0', 'limit=101', 'limit=many', 'who=me', 'teamId=General', 'folderId=here', 'since=1', `${Array.from({ length: 21 }, () => `folderId=${w.general.rootId}`).join('&')}`]) {
        const { body } = await sam.agent.get(w.url(query)).expect(400);
        expect(body.error.code, query).toBe('invalid');
      }
      expect((await w.history(sam, 'limit=1')).changes).toHaveLength(1);
      expect((await w.history(sam, `teamId=${w.general.id.toUpperCase()}&folderId=${w.general.rootId.toUpperCase()}`)).changes.length).toBeGreaterThan(1);
    });
  });

  describe('who sees what', () => {
    let w: Workspace;
    let alexPrivate: string;
    beforeAll(async () => {
      w = await newWorkspace();
      alexPrivate = await w.files.privateRoot(alex);
    });
    /** None of these words, names or ids, is in anything History ever answers this person. */
    const neverTold = async (person: Person, words: readonly string[], key?: string) => {
      const text = await w.everythingFor(person, key);
      expect(among(words, text)).toEqual([]);
      return text;
    };

    it('takes a file that moved into a Private folder off everyone else, and its story with it', async () => {
      const file = await w.files.file(alex, w.general.rootId, 'severance.md');
      await w.files.save(sam, file);
      await w.files.save(dana, file);
      expect(await w.told(dana)).toEqual(['update /General/severance.md', 'update /General/severance.md', 'create /General/severance.md']);
      const { nextCursor } = await w.history(dana, 'limit=1');

      await w.files.move(alex, file, alexPrivate);
      await w.files.save(alex, file);
      for (const person of [sam, dana]) await neverTold(person, ['severance', file.id]);
      // Not on a page that was still to come either.
      expect((await w.history(dana, `before=${encodeURIComponent(nextCursor)}`)).changes).toEqual([]);
      // What it was before is its owner's to read, by the names it had.
      expect(await w.told(alex)).toEqual([
        'update /Private/severance.md',
        'move /Private/severance.md < /General/severance.md',
        'update /General/severance.md',
        'update /General/severance.md',
        'create /General/severance.md',
      ]);
      expect(await w.told(alex, 'teamId=private')).toEqual(['update /Private/severance.md', 'move /Private/severance.md < /General/severance.md']);
    });

    it('never says what a file was called while it was in a Private folder', async () => {
      const file = await w.files.file(alex, w.general.rootId, 'offer.md');
      await w.files.move(alex, file, alexPrivate);
      await w.files.rename(alex, file, 'offer for Jordan.md');
      const raise = await w.files.folder(alex, alexPrivate, 'Raises');
      await w.files.move(alex, file, raise.id);
      await w.files.rename(alex, file, 'standard offer.md');
      await w.files.move(alex, file, w.engineering.rootId);
      await w.files.save(alex, file);

      const text = await neverTold(sam, ['Jordan', 'Raises', raise.id, alexPrivate, '/Private']);
      expect(text).toContain('standard offer.md');
      expect(await w.told(sam)).toEqual(['update /Engineering/standard offer.md', 'move /Engineering/standard offer.md', 'create /General/offer.md']);
      // Dana can't open Engineering, where it is now: not that there ever was one in General.
      await neverTold(dana, ['offer', file.id]);
      expect((await w.told(alex)).slice(0, 7)).toEqual([
        'update /Engineering/standard offer.md',
        'move /Engineering/standard offer.md < /Private/Raises/standard offer.md',
        'rename /Private/Raises/standard offer.md < /Private/Raises/offer for Jordan.md',
        'move /Private/Raises/offer for Jordan.md < /Private/offer for Jordan.md',
        'create /Private/Raises',
        'rename /Private/offer for Jordan.md < /Private/offer.md',
        'move /Private/offer.md < /General/offer.md',
      ]);
    });

    it('goes by where a folder is now for all that is in it, though only the folder has a line', async () => {
      const [cuts, hires] = [await w.files.folder(alex, w.general.rootId, 'Cuts'), await w.files.folder(alex, alexPrivate, 'Hires')];
      const budget = await w.files.file(alex, cuts.id, 'budget 2027.md');
      const dropped = await w.files.file(alex, cuts.id, 'dropped plan.md');
      await w.files.remove(alex, dropped);
      const names = await w.files.file(alex, hires.id, 'candidate names.md');
      expect(await w.told(dana)).toEqual(['delete /General/Cuts/dropped plan.md, gone', 'create /General/Cuts/dropped plan.md, gone', 'create /General/Cuts/budget 2027.md', 'create /General/Cuts']);

      // One goes into Private, with what was deleted in it, and the other comes out of it.
      await w.files.move(alex, cuts, alexPrivate);
      await w.files.rename(alex, hires, 'Interviews');
      await w.files.move(alex, hires, w.general.rootId);
      await neverTold(dana, ['Cuts', 'budget 2027', 'dropped plan', 'Hires', 'candidate names', cuts.id, budget.id, dropped.id, names.id]);
      expect(await w.told(dana)).toEqual(['move /General/Interviews']);
      await w.files.rename(alex, names, 'candidates.md');
      await w.files.save(alex, names);
      await neverTold(dana, ['candidate names', 'Hires']);
      expect(await w.told(dana)).toEqual(['update /General/Interviews/candidates.md', 'rename /General/Interviews/candidates.md', 'move /General/Interviews']);
      expect((await w.told(alex))[1]).toBe('rename /General/Interviews/candidates.md < /General/Interviews/candidate names.md');
    });

    it('never says where a file was once that folder is somebody else’s', async () => {
      const layoffs = await w.files.folder(alex, w.general.rootId, 'Layoffs');
      const [agenda, minutes] = [await w.files.file(alex, layoffs.id, 'agenda.md'), await w.files.file(alex, layoffs.id, 'minutes.md')];
      await w.files.move(alex, agenda, w.general.rootId);
      expect((await w.told(dana)).slice(0, 4)).toEqual(['move /General/agenda.md < /General/Layoffs/agenda.md', 'create /General/Layoffs/minutes.md', 'create /General/Layoffs/agenda.md', 'create /General/Layoffs']);
      await w.files.move(alex, layoffs, alexPrivate);
      await neverTold(dana, ['Layoffs', layoffs.id, 'minutes', minutes.id]);
      expect((await w.told(dana)).slice(0, 2)).toEqual(['move /General/agenda.md', 'create /General/agenda.md']);
      expect((await w.told(alex))[1]).toBe('move /General/agenda.md < /Private/Layoffs/agenda.md');

      // One comes out of it while it is private, and then the folder is back: that the file came from there isn't theirs to know.
      await w.files.move(alex, minutes, w.general.rootId);
      await w.files.move(alex, layoffs, w.general.rootId);
      expect((await w.told(dana)).slice(0, 4)).toEqual(['move /General/Layoffs', 'move /General/minutes.md', 'move /General/agenda.md < /General/Layoffs/agenda.md', 'create /General/Layoffs/minutes.md']);
    });

    it('forgets a team folder with the person who left the team, on the pages they still have to come too', async () => {
      await w.files.file(alex, w.general.rootId, 'lunch menu.md');
      const roadmap = await w.files.file(alex, w.engineering.rootId, 'engineering roadmap.md');
      await w.files.rename(alex, roadmap, 'roadmap.md');
      const own = await w.files.file(sam, w.engineering.rootId, 'written by sam.md');
      expect((await w.told(sam, `teamId=${w.engineering.id}`)).slice(0, 3)).toEqual([
        'create /Engineering/written by sam.md',
        'rename /Engineering/roadmap.md < /Engineering/engineering roadmap.md',
        'create /Engineering/engineering roadmap.md',
      ]);
      const { nextCursor } = await w.history(sam, 'limit=1');
      const filtered = (await w.history(sam, `limit=1&teamId=${w.engineering.id}`)).nextCursor;

      const members = `/v1/workspaces/${w.ws}/teams/${w.engineering.id}/members`;
      await alex.agent.delete(`${members}/${sam.userId}`).expect(204);
      const text = await neverTold(sam, ['Engineering', 'roadmap', 'written by sam', 'standard offer', roadmap.id, own.id, w.engineering.id, w.engineering.rootId]);
      expect(text).toContain('lunch menu');
      expect(JSON.stringify(await w.history(sam, `before=${encodeURIComponent(nextCursor)}`))).not.toMatch(/Engineering|roadmap/);
      // As for a team that isn't there.
      const [lost, made] = [w.engineering.id, '4f0e2a77-1111-4111-8111-111111111111'].map((id) => w.url(`teamId=${id}`));
      expect((await sam.agent.get(lost!).expect(404)).body).toEqual((await sam.agent.get(made!).expect(404)).body);
      await sam.agent.get(w.url(`teamId=${w.engineering.id}&before=${encodeURIComponent(filtered)}`)).expect(404);

      await alex.agent.post(members).send({ userId: sam.userId }).expect(204);
      expect((await w.told(sam, `teamId=${w.engineering.id}`))[0]).toBe('create /Engineering/written by sam.md');
      await neverTold(dana, ['roadmap', 'written by sam', 'Engineering']);
    });

    it("says a file was deleted only where that happened in a folder the reader can open", async () => {
      // Out of General into a folder of Finance's, and deleted there. The folder is General's since.
      const audit = await w.files.folder(alex, w.finance.rootId, 'Audit');
      const memo = await w.files.file(alex, w.general.rootId, 'whistleblower memo.md');
      await w.files.move(alex, memo, audit.id);
      await w.files.remove(alex, memo);
      await w.files.move(alex, audit, w.general.rootId);
      const payroll = await w.files.file(alex, w.finance.rootId, 'payroll.md');
      await w.files.remove(alex, payroll);
      // Out of General into Finance, and deleted there.
      const invoice = await w.files.file(alex, w.general.rootId, 'invoice Acme.md');
      await w.files.move(alex, invoice, w.finance.rootId);
      await w.files.remove(alex, invoice);
      // Deleted in a folder of General's that went to Finance after.
      const tax = await w.files.folder(alex, w.general.rootId, 'Tax');
      const receipt = await w.files.file(alex, tax.id, 'receipt.md');
      await w.files.remove(alex, receipt);
      expect((await w.told(sam)).slice(0, 3)).toEqual(['delete /General/Tax/receipt.md, gone', 'create /General/Tax/receipt.md, gone', 'create /General/Tax']);
      await w.files.move(alex, tax, w.finance.rootId);

      for (const person of [sam, dana]) {
        const text = await neverTold(person, ['whistleblower', 'payroll', 'invoice Acme', 'receipt', 'Tax', 'Finance', ...[memo, payroll, invoice, tax, receipt].map((node) => node.id as string), w.finance.id, w.finance.rootId]);
        expect(text).toContain('/General/Audit');
      }
      expect((await w.told(alex, `teamId=${w.finance.id}`)).slice(0, 5)).toEqual([
        'move /Finance/Tax < /General/Tax',
        'delete /Finance/invoice Acme.md, gone',
        'move /Finance/invoice Acme.md < /General/invoice Acme.md, gone',
        'delete /Finance/payroll.md, gone',
        'create /Finance/payroll.md, gone',
      ]);
    });

    it('has one line for a folder that was deleted, and none for what it took along', async () => {
      const old = await w.files.folder(sam, w.engineering.rootId, 'Old designs');
      const inside = await w.files.file(sam, old.id, 'first sketch.md');
      const before = await w.files.file(sam, old.id, 'thrown away.md');
      await w.files.remove(sam, before);
      await w.files.remove(sam, old);
      const text = await neverTold(sam, ['first sketch', 'thrown away', inside.id, before.id]);
      expect(text).toContain('Old designs');
      expect((await w.told(sam)).slice(0, 2)).toEqual(['delete /Engineering/Old designs, gone', 'create /Engineering/Old designs, gone']);
      // Back, it has its story again.
      await w.files.bringBack({ person: sam, name: 'Sam Taylor' }, old);
      expect((await w.told(sam)).slice(0, 5)).toEqual([
        'restore /Engineering/Old designs',
        'delete /Engineering/Old designs',
        'delete /Engineering/Old designs/thrown away.md, gone',
        'create /Engineering/Old designs/thrown away.md, gone',
        'create /Engineering/Old designs/first sketch.md',
      ]);
    });

    it('leaves out what was shared with one person, wherever it was before', async () => {
      const share = (node: Json) => alex.agent.put(`/v1/workspaces/${w.ws}/shares`).send({ nodeId: node.id, userId: sam.userId, level: 'edit' }).expect(200);
      const notes = await w.files.file(alex, alexPrivate, 'notes for sam.md');
      const folder = await w.files.folder(alex, alexPrivate, 'For Sam');
      const inside = await w.files.file(alex, folder.id, 'inside for sam.md');
      const was = await w.files.file(alex, w.general.rootId, 'was in General.md');
      await w.files.move(alex, was, alexPrivate);
      for (const node of [notes, folder, was]) await share(node);
      // Sam opens them, and saves one.
      await w.files.save(sam, notes);
      await neverTold(sam, ['notes for sam', 'For Sam', 'inside for sam', 'was in General', 'Shared with you', notes.id, folder.id, inside.id, was.id]);
      for (const id of [folder.id, alexPrivate]) await sam.agent.get(w.url(`folderId=${id}`)).expect(404);
      // Its owner reads that Sam changed it.
      expect((await w.history(alex, 'limit=1')).changes[0]).toMatchObject({ path: '/Private/notes for sam.md', kind: 'update', by: { userId: sam.userId } });
    });

    it("leaves a chat's own files to the chat", async () => {
      const chat = (await alex.agent.post(`/v1/workspaces/${w.ws}/chats`).send({ title: 'Why we lose customers' }).expect(201)).body as Json;
      const { token, rootId } = (await alex.agent.post(`/v1/chats/${chat.id}/files-token`).expect(200)).body as Json;
      const file = await w.files.file(alex, rootId, 'churn table.md', token);
      for (const person of [alex, sam]) await neverTold(person, ['churn table', file.id, rootId]);
      // A line that says it was moved from there into General says no more than that.
      const kept = await w.files.file(alex, w.general.rootId, 'churn.md');
      await w.files.log([
        { node: kept, kind: 'rename', by: { person: alex, name: 'Alex Morgan' }, rootId, parentId: rootId, path: '/Chat files/churn of March.md', name: 'churn of March.md' },
        { node: kept, kind: 'move', by: { person: alex, name: 'Alex Morgan' }, fromRootId: rootId },
      ]);
      for (const person of [alex, sam]) expect((await w.told(person))[0]).toBe('move /General/churn.md');
      for (const person of [alex, sam]) await neverTold(person, ['churn of March', 'Chat files']);
    });

    it('leaves out hidden files and folders, and what became one', async () => {
      const cache = await w.files.folder(alex, w.general.rootId, '.cache');
      const [cached, dotfile] = [await w.files.file(alex, cache.id, 'cached answer.md'), await w.files.file(alex, w.general.rootId, '.settings.md')];
      const token = await w.files.file(alex, w.general.rootId, 'token.md');
      await w.files.rename(alex, token, '.token.md');
      const attic = await w.files.folder(alex, w.general.rootId, 'Attic');
      const stored = await w.files.file(alex, attic.id, 'stored away.md');
      await w.files.rename(alex, attic, '.Attic');
      const thrown = await w.files.file(alex, w.general.rootId, 'crumpled.md');
      await w.files.rename(alex, thrown, '.crumpled.md');
      await w.files.remove(alex, thrown);
      for (const person of [alex, sam, dana]) {
        await neverTold(person, ['.cache', 'cached answer', '.settings', 'token.md', 'Attic', 'stored away', 'crumpled', ...[cache, cached, dotfile, token, attic, stored, thrown].map((node) => node.id as string)]);
      }
      // Out in the open again, it has the story it had there: never the name it hid under.
      await w.files.rename(alex, token, 'tokens.md');
      expect((await w.told(dana)).slice(0, 2)).toEqual(['rename /General/tokens.md', 'create /General/token.md']);
      await neverTold(dana, ['.token.md']);
    });

    it('says nothing of what has left while the log has yet to say so', async () => {
      const [leaving, going] = [await w.files.file(alex, w.general.rootId, 'on its way out.md'), await w.files.file(alex, w.general.rootId, 'on its way to the trash.md')];
      await w.files.settled();
      const { seq } = t.storage.workspaces.get(w.ws)!;
      await w.files.move(alex, leaving, alexPrivate);
      await w.files.remove(alex, going);
      await w.files.settled();
      // The storage service has done both, and their lines are still on their way.
      const late = (await t.db.query(`DELETE FROM activity WHERE workspace_id = $1 AND seq > $2 RETURNING seq, event`, [w.ws, seq])).rows as Json[];
      expect(late).toHaveLength(2);
      expect((await dana.agent.get(w.url('limit=100')).expect(200)).text).not.toMatch(/on its way/);
      for (const line of late) await t.db.query(`INSERT INTO activity (workspace_id, seq, event) VALUES ($1, $2, $3)`, [w.ws, line.seq, line.event]);
      expect((await w.told(dana)).slice(0, 2)).toEqual(['delete /General/on its way to the trash.md, gone', 'create /General/on its way to the trash.md, gone']);
      await neverTold(dana, ['way out', leaving.id]);
    });

    it('tells nobody a name they never could see, nor a place they can’t open now, whatever people do with their files', async () => {
      const busy = await newWorkspace();
      const people = [
        { person: alex, name: 'Alex Morgan', roots: [busy.general, busy.engineering, busy.finance].map((team) => team.rootId as string) },
        { person: sam, name: 'Sam Taylor', roots: [busy.general.rootId, busy.engineering.rootId] as string[] },
        { person: dana, name: 'Dana Brooks', roots: [busy.general.rootId] as string[] },
      ];
      for (const each of people) each.roots.push(await busy.files.privateRoot(each.person));
      // The same work each time: the next number comes from the one before.
      let number = 4;
      const under = (count: number) => ((number = (number * 1_103_515_245 + 12_345) % 2_147_483_648) * count) / 2_147_483_648;
      const pick = <T>(list: readonly T[]): T => list[Math.floor(under(list.length))]!;
      const node = (id: string) => t.storage.nodes.get(id)!;
      const isThere = (id: string): boolean => !node(id).deleted && (!node(id).parentId || isThere(node(id).parentId!));
      const things = () => [...t.storage.nodes.values()].filter((each) => each.workspaceId === busy.ws && each.parentId);
      const openTo = (roots: readonly string[]) => things().filter((each) => roots.includes(each.rootId) && isThere(each.id) && !t.storage.pathOf(each).includes('/.'));
      const seen = people.map(() => new Set<string>());
      let made = 0;
      /** A name nothing had before, now and then a hidden one. */
      const name = (kind: string) => `${under(12) < 1 ? '.' : ''}${kind} ${(made += 1)}`;
      for (let step = 0; step < 220; step += 1) {
        const { person, name: author, roots } = pick(people);
        const root = pick(roots);
        const [theirs, inRoot] = [things().filter((each) => roots.includes(each.rootId) && isThere(each.id)), things().filter((each) => each.rootId === root && isThere(each.id))];
        const place = pick([root, ...inRoot.filter((each) => each.kind === 'folder').map((each) => each.id)]);
        const what = under(10);
        if (what < 2.5 || !theirs.length) await busy.files.file(person, place, name('file'));
        else if (what < 4) await busy.files.folder(person, place, name('folder'));
        else if (what < 5) await busy.files.rename(person, pick(theirs), name('renamed'));
        else if (what < 8) {
          const thing = pick(theirs);
          let inside: string | null = place;
          while (inside && inside !== thing.id) inside = node(inside).parentId;
          if (!inside) await busy.files.move(person, thing, place);
        } else if (what < 9.2) await busy.files.remove(person, pick(theirs));
        else {
          const [gone] = things().filter((each) => each.deleted && roots.includes(each.rootId) && isThere(each.parentId!));
          if (gone) await busy.files.bringBack({ person, name: author }, gone);
        }
        people.forEach((reader, index) => openTo(reader.roots).forEach((each) => seen[index]!.add(each.name)));
      }
      // Whoever asks, for every folder there is or was: those they can't open are left out.
      const folders = things().filter((each) => each.kind === 'folder').map((each) => `folderId=${each.id}`);
      const questions = ['', 'teamId=private'];
      while (folders.length) questions.push([`folderId=${busy.general.rootId}`, ...folders.splice(0, 19)].join('&'));
      for (const [index, { person, roots }] of people.entries()) {
        const answers: Json[] = [];
        for (const question of questions) answers.push(...(await busy.walk(person, question, 100)));
        const told = new Set(JSON.stringify(answers).match(/\.?(file|folder|renamed) \d+/g));
        expect([...told].filter((each) => !seen[index]!.has(each))).toEqual([]);
        expect(told.size).toBeGreaterThan(20);
        const places = answers.flatMap((change) => [change, change.before ?? []].flat());
        const [open, folder] = [new Set(openTo(roots).map((each) => each.name)), new Set([...roots, ...openTo(roots).map((each) => each.id)])];
        expect(places.flatMap((place) => place.path.split('/').slice(2, -1)).filter((each) => !open.has(each))).toEqual([]);
        expect(places.map((place) => place.parentId).filter((id) => id !== null && !folder.has(id))).toEqual([]);
        // On pages of any size the changes are the same.
        const changes = await busy.walk(person, '', 100);
        for (const limit of [1, 7]) expect(await busy.walk(person, '', limit)).toEqual(changes);
      }
    });

    it("answers an API key as its person, without Private", async () => {
      const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${w.ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
      const [alexKey, samKey] = [await keyOf(alex), await keyOf(sam)];
      const diary = await w.files.file(alex, alexPrivate, 'diary.md');
      await w.files.file(alex, w.finance.rootId, 'runway.md');
      const get = (key: string, query = '') => fetch(`${t.url}${w.url(query)}`, { headers: { authorization: `Bearer ${key}` } });
      const text = await neverTold(alex, ['diary', diary.id, '/Private', alexPrivate, 'severance', 'offer for Jordan'], alexKey);
      expect(text).toContain('/Finance/runway.md');
      expect((await get(alexKey, 'teamId=private')).status).toBe(404);
      expect((await get(alexKey, `folderId=${alexPrivate}`)).status).toBe(404);
      await neverTold(sam, ['Finance', 'runway', 'severance', 'diary'], samKey);
      expect(((await (await get(samKey, 'limit=100')).json()) as Json).changes).toEqual((await w.history(sam, 'limit=100')).changes);
      // A key belongs to its workspace alone.
      const other = (await t.createWorkspace(alex.agent, 'Beta')).id;
      expect((await fetch(`${t.url}/v1/workspaces/${other}/history`, { headers: { authorization: `Bearer ${alexKey}` } })).status).toBe(404);
    });

    it('keeps the name of someone who left, and answers them no more', async () => {
      const casey = await t.signUp('Casey Reed');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [w.ws, casey.userId]);
      await w.files.file(casey, w.general.rootId, 'handover.md');
      const caseys = await w.files.file(casey, await w.files.privateRoot(casey), 'letter of resignation.md');
      const { nextCursor } = await w.history(casey, 'limit=1');
      await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [w.ws, casey.userId]);
      expect((await w.history(dana, 'limit=1')).changes[0]).toMatchObject({ path: '/General/handover.md', by: { userId: casey.userId, name: 'Casey Reed' } });
      for (const query of ['', 'teamId=private', `before=${encodeURIComponent(nextCursor)}`]) await casey.agent.get(w.url(query)).expect(404);
      for (const person of [alex, sam]) await neverTold(person, ['letter of resignation', caseys.id]);
      // Nor anyone who was never in it, or isn't signed in.
      const riley = await t.signUp('Riley Moore');
      await riley.agent.get(w.url()).expect(404);
      await t.browser().get(w.url()).expect(401);
    });
  });

  describe('runs and filters', () => {
    let w: Workspace;
    let plan: Json;
    let budget: Json;
    /** A run for this person, as its runner left it. */
    const ran = async (person: Person, from: { chatId?: string; taskId?: string; routineId?: string } = {}): Promise<string> =>
      (
        await t.db.query<{ id: string }>(
          `INSERT INTO runs (kind, agent, model, status, budget, instruction, workspace_id, started_by, started_at, finished_at, ended_hook_at, chat_id, task_id, routine_id)
           VALUES ($1, $2, '{"provider":"anthropic","id":"scripted"}', 'finished', '{"maxCostCents":500,"maxMinutes":30}', 'Why do we lose customers?', $3, $4, now(), now(), now(), $5, $6, $7) RETURNING id`,
          [from.taskId ? 'task' : 'chat', JSON.stringify({ ...CLAUDE, harness: 'claude-code' }), w.ws, person.userId, from.chatId ?? null, from.taskId ?? null, from.routineId ?? null],
        )
      ).rows[0]!.id;
    beforeAll(async () => {
      w = await newWorkspace();
      plan = await w.files.file(alex, w.general.rootId, 'plan.md');
      budget = await w.files.file(alex, w.finance.rootId, 'budget.md');
    });

    it('names the run behind a change: its chat and task to its person alone, its routine to whoever sees the routine', async () => {
      const chatId = (await alex.agent.post(`/v1/workspaces/${w.ws}/chats`).send({ title: 'Why we lose customers' }).expect(201)).body.id as string;
      const routine = async (name: string, team: Json) =>
        (
          await alex.agent
            .post(`/v1/workspaces/${w.ws}/routines`)
            .send({ name, folder: { teamId: team.id }, instruction: 'Tidy up.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
            .expect(201)
        ).body.id as string;
      const [digest, payday] = [await routine('Weekly bug digest', w.engineering), await routine('Payday check', w.finance)];
      const [talk, task, weekly, monthly, elsewhere] = [
        await ran(alex, { chatId }),
        await ran(alex, { taskId: 'DEV-14' }),
        await ran(alex, { routineId: digest }),
        await ran(alex, { routineId: payday }),
        await ran(alex, { chatId }),
      ];
      const by = (runId: string): By => ({ person: alex, name: 'Alex Morgan', agent: CLAUDE, runId });
      await w.files.log([talk, task, weekly, monthly].map((runId, index) => ({ node: plan, kind: 'update', by: by(runId), version: index + 2 })));
      await w.files.log([{ node: budget, kind: 'update', by: by(elsewhere), version: 2 }]);

      const run = (id: string, kind: string) => ({ id, kind, status: 'finished', agent: CLAUDE, person: { userId: alex.userId, name: 'Alex Morgan' }, chatId: null, taskId: null, routine: null, finishedAt: expect.any(String) });
      const runs = async (person: Person) => {
        const answer = await w.history(person);
        expect(new Set(answer.runs.map((each: Json) => each.id))).toEqual(new Set(answer.changes.flatMap((change: Json) => change.by.runId ?? [])));
        return Object.fromEntries((answer.runs as Json[]).map((each) => [each.id, each]));
      };
      expect(await runs(alex)).toEqual({
        [talk]: { ...run(talk, 'chat'), chatId },
        [task]: { ...run(task, 'task'), taskId: 'DEV-14' },
        [weekly]: { ...run(weekly, 'chat'), routine: { id: digest, name: 'Weekly bug digest' } },
        [monthly]: { ...run(monthly, 'chat'), routine: { id: payday, name: 'Payday check' } },
        [elsewhere]: { ...run(elsewhere, 'chat'), chatId },
      });
      // Sam sees the one routine, not the other; no chat, no task, and nothing of what the last run did in Finance.
      expect(await runs(sam)).toEqual({ [talk]: run(talk, 'chat'), [task]: run(task, 'task'), [weekly]: { ...run(weekly, 'chat'), routine: { id: digest, name: 'Weekly bug digest' } }, [monthly]: run(monthly, 'chat') });
      expect(await runs(dana)).toEqual({ [talk]: run(talk, 'chat'), [task]: run(task, 'task'), [weekly]: run(weekly, 'chat'), [monthly]: run(monthly, 'chat') });
      expect(among(['lose customers', chatId, 'DEV-14', 'Weekly bug digest', 'Payday', digest, payday, elsewhere, 'budget'], await w.everythingFor(dana))).toEqual([]);
      // Nor is a chat shared with someone named as theirs.
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: dana.userId, access: 'reply' }] }).expect(200);
      expect((await runs(dana))[talk]).toEqual(run(talk, 'chat'));
    });

    it('tells what people did from what agents did, Otterflo itself among them', async () => {
      await w.files.log([
        { node: plan, kind: 'rename', by: { person: { userId: 'otterflo-projects-mover' } as Person, name: 'Otterflo' }, name: 'plan.md' },
        { node: plan, kind: 'update', by: { person: sam, name: 'Sam Taylor' }, version: 6 },
        { node: plan, kind: 'update', by: { person: sam, name: 'Sam Taylor', agent: CLAUDE }, version: 7 },
      ]);
      const who = async (filter: string) => (await w.walk(dana, filter)).map((change) => [change.by.name, change.by.agent?.name ?? null, change.version]);
      const [people, agents, everyone] = [await who('who=people'), await who('who=agents'), await who('who=everyone')];
      expect(people).toEqual([['Sam Taylor', null, 6], ['Alex Morgan', null, 1]]);
      expect(agents).toEqual([['Sam Taylor', 'Claude Code', 7], ['Otterflo', null, null], ...[5, 4, 3, 2].map((version) => ['Alex Morgan', 'Claude Code', version])]);
      expect(everyone).toHaveLength(people.length + agents.length);
      expect(everyone).toEqual(await who(''));
    });

    it('has one team folder, or Private, alone', async () => {
      const diary = await w.files.file(sam, await w.files.privateRoot(sam), 'diary.md');
      const api = await w.files.file(alex, w.engineering.rootId, 'api.md');
      expect(await w.told(sam, `teamId=${w.engineering.id}`)).toEqual(['create /Engineering/api.md']);
      expect(await w.told(sam, 'teamId=private')).toEqual(['create /Private/diary.md']);
      expect(new Set((await w.walk(sam, `teamId=${w.general.id}`)).map((change) => change.nodeId))).toEqual(new Set([plan.id]));
      // Theirs, not the asker's.
      for (const person of [alex, dana]) expect(await w.told(person, 'teamId=private')).toEqual([]);
      for (const person of [alex, dana]) expect(among([diary.id], await w.everythingFor(person))).toEqual([]);
      await dana.agent.get(w.url(`teamId=${w.engineering.id}`)).expect(404);
      expect(among([api.id], await w.everythingFor(dana))).toEqual([]);
      // Together with who did it.
      expect(await w.told(sam, `teamId=${w.engineering.id}&who=agents`)).toEqual([]);

      // By where a change was made: what was made in a folder that went to another team since is still the first one's, at the path it has now.
      const limits = await w.files.folder(sam, w.engineering.rootId, 'Limits');
      await w.files.file(sam, limits.id, 'notes.md');
      await w.files.move(sam, limits, w.general.rootId);
      expect(await w.told(sam, `teamId=${w.engineering.id}`)).toEqual(['create /General/Limits/notes.md', 'create /Engineering/Limits', 'create /Engineering/api.md']);
      expect((await w.told(sam, `teamId=${w.general.id}`))[0]).toBe('move /General/Limits < /Engineering/Limits');
    });

    it("has what is directly in some folders, what was deleted there too, and nothing of other folders", async () => {
      const [poster, assets] = [await w.files.folder(sam, w.engineering.rootId, 'Poster'), await w.files.folder(sam, w.engineering.rootId, 'Assets')];
      const deep = await w.files.folder(sam, poster.id, 'Fonts');
      const page = await w.files.file(sam, poster.id, 'page 1.json');
      const old = await w.files.file(sam, poster.id, 'page 2.json');
      await w.files.file(sam, deep.id, 'inter.md');
      const logo = await w.files.file(sam, assets.id, 'logo.md');
      await w.files.save(sam, page);
      await w.files.remove(sam, old);
      // Page 1 was saved after page 2 was made, so it comes before it.
      const inPoster = ['delete /Engineering/Poster/page 2.json, gone', 'create /Engineering/Poster/page 1.json', 'create /Engineering/Poster/page 2.json, gone', 'create /Engineering/Poster/Fonts'];
      expect(await w.told(sam, `folderId=${poster.id}`)).toEqual(inPoster);
      expect(await w.told(sam, `folderId=${poster.id}&folderId=${assets.id}`)).toEqual([...inPoster.slice(0, 2), 'create /Engineering/Assets/logo.md', ...inPoster.slice(2)]);
      // In the order it happened, across pages of one.
      expect(await w.walk(sam, `folderId=${assets.id}&folderId=${poster.id}`, 1)).toEqual(await w.walk(sam, `folderId=${poster.id}&folderId=${assets.id}`, 100));
      expect(await w.told(sam, `folderId=${poster.id}&who=agents`)).toEqual([]);
      expect(await w.told(sam, `folderId=${poster.id}&teamId=${w.general.id}`)).toEqual([]);

      // One of them is a file, one isn't there, one can't be opened: the others answer, and those alone get a 404.
      const made = '4f0e2a77-1111-4111-8111-111111111111';
      expect(await w.told(dana, `folderId=${w.general.rootId}&folderId=${poster.id}&folderId=${w.finance.rootId}&folderId=${made}&folderId=${plan.id}`)).not.toContain('create /Engineering/Poster');
      for (const id of [poster.id, w.finance.rootId, made, plan.id]) await dana.agent.get(w.url(`folderId=${id}`)).expect(404);
      expect(among(['Poster', 'page 1', 'logo', logo.id, poster.id], await w.everythingFor(dana))).toEqual([]);
    });
  });

  describe('one change', () => {
    let w: Workspace;
    const AT = Date.now() - 40 * 24 * 60 * MINUTE;
    const by = (person: Person, name: string, more: Partial<By> = {}): By => ({ person, name, ...more });
    const told = async (nodeId: string, limit?: number) =>
      (await w.walk(dana, '', limit)).filter((change) => change.nodeId === nodeId).map((change) => [change.kind, change.by.agent?.name ?? change.by.name, change.fromVersion, change.version]);
    /** A file made at `AT`, and then these lines about it, each a number of minutes later. */
    const written = async (name: string, lines: ReadonlyArray<{ kind?: string; by: By; minute: number; version?: number } & Json>) => {
      const node = await w.files.file(alex, w.general.rootId, name);
      await w.files.settled();
      await t.db.query(`UPDATE activity SET event = jsonb_set(event, '{at}', to_jsonb($3::text)) WHERE workspace_id = $1 AND event->>'nodeId' = $2`, [w.ws, node.id, new Date(AT).toISOString()]);
      const seqs = await w.files.log(lines.map(({ minute, ...line }) => ({ node, kind: 'update', at: new Date(AT + minute * MINUTE), ...line })));
      return { node, seqs };
    };
    beforeAll(async () => {
      w = await newWorkspace();
    });

    it('is one for 200 saves in five minutes, by the same person', async () => {
      const samSaves = Array.from({ length: 200 }, (_, n) => ({ by: by(sam, 'Sam Taylor'), minute: 60 + n * 0.025, version: n + 2 }));
      const { node, seqs } = await written('typing.md', samSaves);
      const [change, made] = (await w.history(dana)).changes as Json[];
      expect(change).toMatchObject({ id: String(seqs.at(-1)), firstId: String(seqs[0]), kind: 'update', nodeId: node.id, fromVersion: 1, version: 201 });
      expect(Date.parse(change!.at) - Date.parse(change!.startedAt)).toBe(Math.round(199 * 0.025 * MINUTE));
      expect(made).toMatchObject({ kind: 'create', nodeId: node.id, version: 1 });
      expect(await told(node.id, 1)).toEqual([['update', 'Sam Taylor', 1, 201], ['create', 'Alex Morgan', null, 1]]);
    });

    it('is one more each time somebody else saves in between', async () => {
      const { node } = await written('turns.md', [
        { by: by(sam, 'Sam Taylor'), minute: 40, version: 2 },
        { by: by(alex, 'Alex Morgan'), minute: 41, version: 3 },
        { by: by(alex, 'Alex Morgan'), minute: 42, version: 4 },
        { by: by(sam, 'Sam Taylor'), minute: 43, version: 5 },
      ]);
      for (const limit of [1, 2, 100]) {
        expect(await told(node.id, limit)).toEqual([['update', 'Sam Taylor', 4, 5], ['update', 'Alex Morgan', 2, 4], ['update', 'Sam Taylor', 1, 2], ['create', 'Alex Morgan', null, 1]]);
      }
    });

    it('ends at a save the reader didn’t ask for, and at one they may not know of', async () => {
      const agent = by(sam, 'Sam Taylor', { agent: CLAUDE });
      const { node } = await written('in between.md', [
        { by: agent, minute: 40, version: 2 },
        { by: by(sam, 'Sam Taylor'), minute: 41, version: 3 },
        { by: agent, minute: 42, version: 4 },
        // Its folder was in Finance for a moment, which Dana can't open.
        { by: agent, minute: 43, version: 5, rootId: w.finance.rootId },
        { by: agent, minute: 44, version: 6 },
      ]);
      for (const limit of [1, 100]) {
        const agents = (await w.walk(dana, 'who=agents', limit)).filter((change) => change.nodeId === node.id);
        expect(agents.map((change) => [change.fromVersion, change.version])).toEqual([[5, 6], [3, 4], [1, 2]]);
      }
    });

    it("tells a person from their agent, one run from the next, and one computer from another", async () => {
      const [first, second] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
      const { node } = await written('both hands.md', [
        { by: by(sam, 'Sam Taylor'), minute: 40, version: 2 },
        { by: by(sam, 'Sam Taylor', { agent: CLAUDE, runId: first }), minute: 41, version: 3 },
        { by: by(sam, 'Sam Taylor', { agent: CLAUDE, runId: first }), minute: 42, version: 4 },
        { by: by(sam, 'Sam Taylor', { agent: CLAUDE, runId: second }), minute: 43, version: 5 },
        { by: by(sam, 'Sam Taylor', { device: "Sam's MacBook Pro" }), minute: 44, version: 6 },
        { by: by(sam, 'Sam Taylor'), minute: 45, version: 7 },
      ]);
      expect((await w.walk(dana)).filter((change) => change.nodeId === node.id).map((change) => [change.by.runId ?? change.by.device, change.fromVersion, change.version])).toEqual([
        [null, 6, 7],
        ["Sam's MacBook Pro", 5, 6],
        [second, 4, 5],
        [first, 2, 4],
        [null, 1, 2],
        [null, null, 1],
      ]);
    });

    it('ends at a rename, a move, a delete or a restore, each a change of its own', async () => {
      const run = { agent: CLAUDE, runId: '33333333-3333-4333-8333-333333333333' };
      const { node } = await written('all in one run.md', [
        { by: by(sam, 'Sam Taylor', run), minute: 1, version: 2 },
        { by: by(sam, 'Sam Taylor', run), minute: 2, version: 3 },
        { kind: 'rename', by: by(sam, 'Sam Taylor', run), minute: 3, version: 3 },
        { by: by(sam, 'Sam Taylor', run), minute: 4, version: 4 },
        { kind: 'move', by: by(sam, 'Sam Taylor', run), minute: 5, version: 4 },
        { by: by(sam, 'Sam Taylor', run), minute: 6, version: 5 },
        { kind: 'restore', by: by(sam, 'Sam Taylor', run), minute: 7, version: 6 },
        { by: by(sam, 'Sam Taylor', run), minute: 8, version: 7 },
        { kind: 'delete', by: by(sam, 'Sam Taylor', run), minute: 9, version: 7 },
      ]);
      for (const limit of [1, 2, 100]) {
        expect((await told(node.id, limit)).map(([kind, , from, to]) => [kind, from, to])).toEqual([
          ['delete', null, null],
          ['update', 6, 7],
          ['restore', 5, 6],
          ['update', 4, 5],
          ['move', null, null],
          ['update', 3, 4],
          ['rename', null, null],
          ['update', 1, 3],
          ['create', null, 1],
        ]);
      }
    });

    it('goes on for as long as no more than half an hour lies between two saves, past midnight too', async () => {
      const saves = [40, 70, 100, 130, 160.5, 190].map((minute, n) => ({ by: by(sam, 'Sam Taylor'), minute, version: n + 2 }));
      const { node } = await written('long evening.md', saves);
      // From 130 to 160.5 are 30 minutes and a half.
      expect((await told(node.id)).map(([, , from, to]) => [from, to])).toEqual([[5, 7], [1, 5], [null, 1]]);

      // The midnight after the next one: the first can be minutes away, AT has the time of day this test runs at.
      const midnight = new Date(AT).setUTCHours(48, 0, 0, 0);
      const across = [-20, -5, 10].map((minute, n) => ({ by: by(sam, 'Sam Taylor'), minute: (midnight - AT) / MINUTE + minute, version: n + 8 }));
      await w.files.log(across.map(({ minute, ...line }) => ({ node, kind: 'update', at: new Date(AT + minute * MINUTE), ...line })));
      const [change] = (await w.walk(dana)).filter((each) => each.nodeId === node.id);
      expect(change).toMatchObject({ fromVersion: 7, version: 10, startedAt: new Date(midnight - 20 * MINUTE).toISOString(), at: new Date(midnight + 10 * MINUTE).toISOString() });
    });

    it('is where it was, though a clock was set back while it went on', async () => {
      const saves = [40, 45, 38, 41].map((minute, n) => ({ by: by(sam, 'Sam Taylor'), minute, version: n + 2 }));
      const { node, seqs } = await written('clock.md', saves);
      const [change] = (await w.walk(dana)).filter((each) => each.nodeId === node.id);
      expect(change).toMatchObject({ id: String(seqs.at(-1)), firstId: String(seqs[0]), fromVersion: 1, version: 5 });
      expect(Date.parse(change!.startedAt)).toBeLessThanOrEqual(Date.parse(change!.at));
    });
  });

  describe('pages', () => {
    let w: Workspace;
    beforeAll(async () => {
      w = await newWorkspace();
    });
    const page = (person: Person, limit: number, before?: string | null, query = '') => w.history(person, `limit=${limit}${query && `&${query}`}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    const names = (answer: Json) => (answer.changes as Json[]).map((change) => change.name);

    it('goes on where the page before ended, whatever changed since', async () => {
      const made: Json[] = [];
      for (const name of ['one', 'two', 'three', 'four', 'five', 'six']) made.push(await w.files.file(sam, w.general.rootId, `${name}.md`));
      const first = await page(dana, 2);
      expect(names(first)).toEqual(['six.md', 'five.md']);

      // New files, a save that goes on with a change on the first page, one with a change still to come, a rename and a delete.
      await w.files.file(alex, w.general.rootId, 'seven.md');
      await w.files.save(sam, made[5]!);
      await w.files.save(sam, made[2]!);
      await w.files.rename(alex, made[1]!, 'second.md');
      await w.files.remove(alex, made[0]!);
      const second = await page(dana, 2, first.nextCursor);
      // Nothing is lost, and nothing comes twice: "three" is as it was when the first page was read.
      expect(names(second)).toEqual(['four.md', 'three.md']);
      expect(second.changes[1]).toMatchObject({ firstId: second.changes[1].id, version: 1 });
      const third = await page(dana, 2, second.nextCursor);
      expect(names(third)).toEqual(['two.md', 'one.md']);
      expect(third.changes[1]).toMatchObject({ gone: true });
      expect(third.nextCursor).toBeNull();

      // Read again, the first page has what is new. A change that went on has the first line it had, and a later last one.
      const again = await page(dana, 100);
      expect(names(again)).toEqual(['one.md', 'second.md', 'three.md', 'six.md', 'seven.md', 'five.md', 'four.md', 'two.md', 'one.md']);
      for (const [before, name] of [[first.changes[0], 'six.md'], [second.changes[1], 'three.md']] as const) {
        const now = again.changes.find((change: Json) => change.name === name);
        expect(now.firstId).toBe(before.firstId);
        expect(Number(now.id)).toBeGreaterThan(Number(before.id));
      }
    });

    it('never ends inside a change, nor starts in one', async () => {
      const [a, b] = [await w.files.file(alex, w.general.rootId, 'a.md'), await w.files.file(alex, w.general.rootId, 'b.md')];
      const lines = Array.from({ length: 12 }, (_, n) => ({ node: n % 2 ? a : b, kind: 'update', by: { person: sam, name: 'Sam Taylor' }, version: Math.floor(n / 2) + 2 }));
      await w.files.log(lines);
      const first = await page(dana, 1);
      expect(first.changes[0]).toMatchObject({ name: 'a.md', fromVersion: 1, version: 7 });
      const second = await page(dana, 1, first.nextCursor);
      expect(second.changes[0]).toMatchObject({ name: 'b.md', fromVersion: 1, version: 7 });
      const third = await page(dana, 1, second.nextCursor);
      expect(third.changes[0]).toMatchObject({ name: 'b.md', kind: 'create' });
    });

    it('has one change for saves far apart in the log, and never its older end alone', async () => {
      const busy = await newWorkspace();
      const [notes, ledger] = [await busy.files.file(alex, busy.general.rootId, 'notes.md'), await busy.files.file(alex, busy.finance.rootId, 'ledger.md')];
      const saves = (from: number, to: number) => busy.files.log(Array.from({ length: to - from + 1 }, (_, n) => ({ node: notes, kind: 'update', by: { person: sam, name: 'Sam Taylor' }, version: from + n })));
      // More lines in between than are read at a time, twice.
      const between = () => busy.files.log(Array.from({ length: 2_100 }, (_, n) => ({ node: ledger, kind: 'rename', by: { person: alex, name: 'Alex Morgan' }, name: `ledger ${n}.md` })));
      const [first] = await saves(2, 1_500);
      await between();
      await saves(1_501, 1_501);
      await between();
      const [last] = await saves(1_502, 1_502);
      for (const limit of [1, 100]) {
        const [change, made, ...more] = await busy.walk(dana, '', limit);
        expect(change).toMatchObject({ id: String(last), firstId: String(first), kind: 'update', fromVersion: 1, version: 1_502 });
        expect([made!.kind, made!.version, more]).toEqual(['create', 1, []]);
      }
    });

    it('says where each of many long changes began', async () => {
      const busy = await newWorkspace();
      const made: Json[] = [];
      for (let n = 0; n < 40; n += 1) made.push(await busy.files.file(alex, busy.general.rootId, `status ${n}.md`));
      const saves = await busy.files.log(Array.from({ length: 40 * 500 }, (_, n) => ({ node: made[n % 40]!, kind: 'update', by: { person: sam, name: 'Sam Taylor' }, version: Math.floor(n / 40) + 2 })));
      const { changes } = await busy.history(dana, 'limit=40');
      expect(changes.map((change: Json) => [change.name, change.firstId, change.fromVersion, change.version])).toEqual(made.map((node, n) => [node.name, String(saves[n]), 1, 501]).reverse());
    });

    it('may be empty and still have a next one, when what is newer is none of the reader’s', async () => {
      const far = await newWorkspace();
      const [seen, ledger] = [await far.files.file(alex, far.general.rootId, 'under it all.md'), await far.files.file(alex, far.finance.rootId, 'ledger.md')];
      // More lines than two pages read, each a change of its own.
      await far.files.log(Array.from({ length: 11_000 }, (_, n) => ({ node: ledger, kind: 'rename', by: { person: alex, name: 'Alex Morgan' }, name: `ledger ${n}.md` })));
      const pages: Json[] = [];
      do {
        const before = pages.at(-1)?.nextCursor;
        pages.push(await far.history(dana, `limit=1${before ? `&before=${encodeURIComponent(before)}` : ''}`));
      } while (!pages.at(-1)!.changes.length && pages.at(-1)!.nextCursor);
      expect(pages.map(names)).toEqual([[], [], ['under it all.md']]);
      expect(JSON.stringify(pages.map(({ nextCursor: _cursor, ...answer }) => answer))).not.toContain('ledger');
      // A question about its own folder finds it at once.
      expect(names(await far.history(dana, `limit=1&folderId=${far.general.rootId}`))).toEqual([seen.name]);
    });

    it('takes a cursor for the question it came from alone', async () => {
      const { nextCursor } = await page(sam, 1);
      const cursor = `before=${encodeURIComponent(nextCursor)}`;
      await sam.agent.get(w.url(cursor)).expect(200);
      await sam.agent.get(w.url(`${cursor}&limit=7`)).expect(200);
      const other = await newWorkspace();
      const refused: Array<[string, Person, string]> = [
        ['another person', dana, w.url(cursor)],
        ['another workspace', sam, other.url(cursor)],
        ['another filter', sam, w.url(`${cursor}&who=people`)],
        ['another team', sam, w.url(`${cursor}&teamId=${w.general.id}`)],
        ['other folders', sam, w.url(`${cursor}&folderId=${w.general.rootId}`)],
        ['half of one', sam, w.url(cursor.slice(0, 90))],
        ['words', sam, w.url('before=yesterday')],
        ['a number', sam, w.url('before=12')],
        ['nothing', sam, w.url('before=')],
        ['two of them', sam, w.url(`${cursor}&${cursor}`)],
      ];
      for (const [what, person, path] of refused) {
        const { body } = await person.agent.get(path).expect(400);
        expect(body.error.code, what).toBe('invalid');
      }
    });
  });

  describe('when the storage service', () => {
    let w: Workspace;
    beforeAll(async () => {
      w = await newWorkspace();
      for (const name of ['a.md', 'b.md', 'c.md']) await w.files.file(alex, w.general.rootId, name);
      await w.files.settled();
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    /** Answers the API's questions about one thing with this instead. */
    const answering = (instead: (real: () => Promise<Response>) => Promise<Response>) => {
      const real = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => (/\/v1\/nodes\/[^/]+$/.test(String(input)) ? instead(() => real(input, init)) : real(input, init)));
    };

    it('is away, it says so, and never that nothing changed', async () => {
      const failing: Array<() => Promise<Response>> = [
        () => Promise.reject(new TypeError('fetch failed')),
        () => Promise.resolve(new Response('{}', { status: 502 })),
        () => Promise.resolve(new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Slow down' } }), { status: 429 })),
        () => Promise.resolve(new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'No' } }), { status: 401 })),
      ];
      for (const fail of failing) {
        answering(fail);
        for (const query of ['', `folderId=${w.general.rootId}`]) {
          const { body } = await dana.agent.get(w.url(query)).expect(503);
          expect(body.error.code).toBe('storage_unavailable');
        }
        vi.restoreAllMocks();
      }
      // One thing it can't say anything about is enough.
      let asked = 0;
      answering((real) => (++asked === 3 ? Promise.reject(new TypeError('fetch failed')) : real()));
      await dana.agent.get(w.url()).expect(503);
    });

    it('was never needed, it answers', async () => {
      const empty = await newWorkspace();
      answering(() => Promise.reject(new TypeError('fetch failed')));
      expect((await empty.history(dana)).changes).toEqual([]);
    });

    it('answers at once, a database that takes its time is not held against it', async () => {
      const now = Date.now;
      let late = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => now() + late);
      const database = t.app.get(DataSource);
      const query = database.query.bind(database);
      vi.spyOn(database, 'query').mockImplementation(async (sql, params) => {
        const rows = await query(sql, params);
        late += 11_000;
        return rows;
      });
      expect((await dana.agent.get(w.url()).expect(200)).body.changes).toHaveLength(3);
    });

    describe('is slow', () => {
      let slow: Workspace;
      /** How much later it is each time the storage service has answered. */
      const taking = (ms: number) => {
        const now = Date.now;
        let late = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => now() + late);
        answering(async (real) => {
          const answer = await real();
          late += ms;
          return answer;
        });
      };
      beforeAll(async () => {
        slow = await newWorkspace();
        const node = await slow.files.file(alex, slow.general.rootId, 'renamed often.md');
        await slow.files.log(Array.from({ length: 200 }, (_, n) => ({ node, kind: 'rename', by: { person: alex, name: 'Alex Morgan' }, name: `name ${n}.md` })));
      });

      it('it answers with fewer changes and where to go on', async () => {
        taking(2_500);
        const first = (await dana.agent.get(slow.url('limit=100')).expect(200)).body as Json;
        vi.restoreAllMocks();
        expect(first.changes.length).toBeGreaterThan(0);
        expect(first.changes.length).toBeLessThan(100);
        const next = await slow.history(dana, `limit=100&before=${encodeURIComponent(first.nextCursor)}`);
        expect(next.changes).toHaveLength(100);
        expect(Number(next.changes[0].id)).toBe(Number(first.changes.at(-1).id) - 1);
      });

      it('beyond waiting, it says that it is away', async () => {
        taking(11_000);
        const { body } = await dana.agent.get(slow.url()).expect(503);
        expect(body.error.code).toBe('storage_unavailable');
      });
    });
  });
});
