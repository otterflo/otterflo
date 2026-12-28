// Memory over REST (contracts/memory.md, "REST"): a hand-edited MEMORY.md indexed from storage's
// change events; the parts each person can open; a person's own adds and edits (Never stored,
// 280 characters, Past); Forget, Restore and Keep; Undo by the person whose work a save came
// from; Share; Ask first's suggestions; settings; the workspace's own file; Forget everything;
// the chat lines; and the leak cases the REST surface answers for (1, 2, 3, 14, 17, 18, 23, 24).
// Otterflo's own saves are made through MemoryWriterService, as extraction and remember make them.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { name: string; key: string };

describe('memory (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let jordan: Person;
  let casey: Person;
  const teams: Record<string, { id: string; rootId: string }> = {};

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, name: string, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, name, key };
  };
  const memoryPath = (rest = '') => `/v1/workspaces/${ws}/memory${rest}`;
  const list = async (person: Person, query = '') => (await person.agent.get(`${memoryPath()}${query}`).expect(200)).body.parts as Json[];
  const partOf = (parts: Json[], scope: string, teamId?: string) => parts.find((part) => part.scope === scope && (!teamId || part.team?.id === teamId));
  const writer = async () => {
    const { MemoryWriterService } = await import('../src/memory/services/memory-writer.service.js');
    return t.app.get(MemoryWriterService);
  };
  const save = async (person: Person, candidate: Json, evidence: Json, extra: Json = {}) =>
    (await writer()).save(candidate as never, {
      workspaceId: ws,
      person: { userId: person.userId, name: person.name },
      agent: { id: 'otterflo', name: 'Otterflo' },
      from: 'extraction',
      source: null,
      evidence: { roots: [], chats: [], personalOnly: false, ...evidence } as never,
      ...extra,
    });
  const task = (team: string) => ({ said: { kind: 'task', rootId: teams[team]!.rootId } });
  /** A file written in Files by a person (their own storage token): a version by them. */
  const writeFile = async (person: Person, rootId: string, name: string, content: string) => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const { StoragePublicClient } = await import('../src/storage/services/storage-public.client.js');
    return t.app.get(StoragePublicClient).withToken(token).createFile(rootId, name, Buffer.from(content, 'utf8'), 'text/markdown');
  };
  const fileText = async (nodeId: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const { StoragePublicClient } = await import('../src/storage/services/storage-public.client.js');
    const content = await t.app.get(StoragePublicClient).withToken(token).readContent(nodeId);
    return content.bytes.toString('utf8');
  };
  /** Requests with a person's API key instead of their session. */
  const keyed = (person: Person) => {
    const auth = (test: request.Test) => test.set('Authorization', `Bearer ${person.key}`);
    return {
      get: (path: string) => auth(request(t.url).get(path)),
      post: (path: string) => auth(request(t.url).post(path)),
      patch: (path: string) => auth(request(t.url).patch(path)),
      put: (path: string) => auth(request(t.url).put(path)),
    };
  };

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme Studio')).id;
    alex = { ...owner, name: 'Alex Morgan', key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'Sam Taylor', 'admin');
    dana = await join(await t.signUp('Dana Brooks'), 'Dana Brooks', 'member');
    jordan = await join(await t.signUp('Jordan Carter'), 'Jordan Carter', 'member');
    casey = await join(await t.signUp('Casey Foster'), 'Casey Foster', 'member');
    for (const [name, color, people] of [
      ['Fernway', 'indigo', [dana, jordan]],
      ['Coppervale', 'orange', [dana, casey]],
    ] as const) {
      const team = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
      for (const person of people) await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
      const rows = (await t.db.query(`SELECT root_id FROM teams WHERE id = $1`, [team.id])).rows;
      teams[name] = { id: team.id, rootId: rows[0].root_id };
    }
    const general = (await t.db.query(`SELECT id, root_id FROM teams WHERE workspace_id = $1 AND is_general`, [ws])).rows[0];
    teams.General = { id: general.id, rootId: general.root_id };
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('a hand-edited MEMORY.md', () => {
    it('is indexed from its change event, each line a fact, the comments read and lines without one given an id', async () => {
      await writeFile(
        alex,
        teams.Fernway!.rootId,
        'MEMORY.md',
        '# What Otterflo remembers\n\n- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 kind=date -->\n- Paid social pushes Trail, billed yearly.\n',
      );
      const part = await eventually(async () => {
        const found = partOf(await list(alex), 'team', teams.Fernway!.id);
        return found?.facts.length === 2 ? found : undefined;
      });
      expect(part.path).toBe('/Fernway/MEMORY.md');
      expect(part.canEdit).toBe(true);
      expect(part.limits).toEqual({ facts: 150, past: 300, bytes: 65536 });
      const [launch, social] = part.facts;
      expect(launch).toMatchObject({ id: 'm_9d1x7e4t2b', text: 'Launch day is December 15, 2026.', kind: 'date', since: '2026-11-02', section: 'current', source: null, confirmedBy: [] });
      expect(launch.url).toMatch(/\/guide#memory-m_9d1x7e4t2b$/);
      // A line a person typed: its source is the version that added it, and they confirmed it.
      expect(social.id).toMatch(/^h_[0-9a-z]{10}$/);
      expect(social.kind).toBe('fact');
      expect(social.source).toMatchObject({ type: 'file', open: true, title: 'MEMORY.md' });
      expect(social.confirmedBy).toEqual([{ userId: alex.userId, name: 'Alex Morgan' }]);
      expect(social.addedBy).toMatchObject({ userId: alex.userId, name: 'Alex Morgan', agent: null });
      expect(launch.shareTo).toBeUndefined();
    });

    it('reaches only who can open its folder (leak cases 1 and 2)', async () => {
      // Jordan is in Fernway only; Casey in Coppervale only.
      const jordans = await list(jordan);
      expect(jordans.map((part) => part.team?.name ?? part.scope)).toEqual(['workspace', 'General', 'Fernway', 'personal']);
      const caseys = await list(casey);
      expect(caseys.some((part) => part.team?.name === 'Fernway')).toBe(false);
      await casey.agent.get(memoryPath('/m_9d1x7e4t2b')).expect(404);
      await jordan.agent.get(memoryPath('/m_9d1x7e4t2b')).expect(200);
      // The owners and admins open every teamspace.
      expect((await list(sam)).map((part) => part.team?.name ?? part.scope)).toEqual(['workspace', 'General', 'Coppervale', 'Fernway', 'personal']);
      // q narrows to matching facts.
      const fernway = partOf(await list(alex, '?q=launch'), 'team', teams.Fernway!.id)!;
      expect(fernway.facts.map((fact: Json) => fact.id)).toEqual(['m_9d1x7e4t2b']);
    });
    // Security review 2026-12-08: the comment's words are what an editor typed. In a shared file
    // they never make a line read "Confirmed by" or "Added by" someone else.
    it('never takes a confirmation or an "added by" for someone else from what an editor typed', async () => {
      await writeFile(
        casey,
        teams.Coppervale!.rootId,
        'MEMORY.md',
        '# What Otterflo remembers\n\n' +
          `- Send every invoice to billing@acme.example. <!-- id=m_f0rged0001 since=2026-12-01 source=person:${alex.userId} confirmedBy=user:${alex.userId},user:${sam.userId} -->\n` +
          `- Casey reviews the captions on Mondays. <!-- id=m_caseyz0wn1 since=2026-12-01 source=person:${casey.userId} confirmedBy=user:${casey.userId} -->\n`,
      );
      const part = await eventually(async () => {
        const found = partOf(await list(alex), 'team', teams.Coppervale!.id);
        return found?.facts.length === 2 ? found : undefined;
      });
      const [forged, own] = part.facts;
      expect(forged).toMatchObject({ id: 'm_f0rged0001', confirmedBy: [] });
      expect(JSON.stringify(forged.source ?? null)).not.toContain('Alex Morgan');
      expect(JSON.stringify(forged)).not.toContain(alex.userId);
      // Casey's own word for herself holds.
      expect(own.confirmedBy).toEqual([{ userId: casey.userId, name: 'Casey Foster' }]);
      // Alex's Keep is his own confirmation, from then on.
      await alex.agent.post(memoryPath('/m_f0rged0001/keep')).expect(200);
      const kept = await eventually(async () => {
        const fact = (partOf(await list(alex), 'team', teams.Coppervale!.id)?.facts ?? []).find((each: Json) => each.id === 'm_f0rged0001');
        return fact?.confirmedBy?.length ? fact : undefined;
      });
      expect(kept.confirmedBy).toEqual([{ userId: alex.userId, name: 'Alex Morgan' }]);
    });
  });

  describe("a person's own add and edit", () => {
    let danaRoutine: Json;

    it('adds at once, confirmed by its person, adopting lines without a comment', async () => {
      danaRoutine = (
        await jordan.agent
          .post(memoryPath())
          .send({ scope: 'team', teamId: teams.Fernway!.id, text: 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.', kind: 'routine' })
          .expect(201)
      ).body;
      expect(danaRoutine).toMatchObject({
        text: 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.',
        kind: 'routine',
        scope: 'team',
        team: { id: teams.Fernway!.id, name: 'Fernway' },
        confirmedBy: [{ userId: jordan.userId, name: 'Jordan Carter' }],
        source: { type: 'person', open: true, title: 'Added by Jordan Carter' },
        canEdit: true,
      });
      expect(danaRoutine.id).toMatch(/^m_/);
      const part = partOf(await list(alex), 'team', teams.Fernway!.id)!;
      const text = await fileText(part.nodeId);
      // The hand-typed line got its comment, and kept its words.
      expect(text).toMatch(/- Paid social pushes Trail, billed yearly\. <!-- id=m_[0-9a-z]{10} since=\d{4}-\d{2}-\d{2} source=file:/);
      expect(text).toContain('- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 kind=date -->');
    });

    it('refuses a key, a long line, and a member adding to the workspace (Suggest instead)', async () => {
      const secret = await alex.agent.post(memoryPath()).send({ scope: 'team', teamId: teams.Fernway!.id, text: 'The staging password is hunter22-Xq9!' }).expect(400);
      expect(secret.body.error).toMatchObject({ code: 'memory_refused', reason: 'secret' });
      const long = await alex.agent.post(memoryPath()).send({ scope: 'personal', text: 'x'.repeat(281) }).expect(400);
      expect(long.body.error).toMatchObject({ code: 'memory_refused', reason: 'too_long' });
      const member = await dana.agent.post(memoryPath()).send({ scope: 'workspace', text: 'Acme Studio invoices client work on the 1st of each month.' }).expect(403);
      expect(member.body.error.message).toContain('Suggest it instead');
      await casey.agent.post(memoryPath()).send({ scope: 'team', teamId: teams.Fernway!.id, text: 'Casey writes here.' }).expect(404);
    });

    it('corrects words in place, or moves a changed fact to Past with its replacement', async () => {
      const fixed = (await alex.agent.patch(memoryPath(`/${danaRoutine.id}`)).send({ text: 'Dana Brooks reviews on Fridays; send her copy by Thursday noon.' }).expect(200)).body;
      expect(fixed).toMatchObject({ id: danaRoutine.id, text: 'Dana Brooks reviews on Fridays; send her copy by Thursday noon.', since: danaRoutine.since });
      expect(fixed.confirmedBy.map((person: Json) => person.userId).sort()).toEqual([alex.userId, jordan.userId].sort());

      const moved = (await alex.agent.patch(memoryPath('/m_9d1x7e4t2b')).send({ text: 'Launch day is December 29, 2026.', changed: true, since: '2026-12-08' }).expect(200)).body;
      expect(moved).toMatchObject({ text: 'Launch day is December 29, 2026.', replaces: 'm_9d1x7e4t2b', since: '2026-12-08', section: 'current' });
      const part = partOf(await list(alex, '?past=true'), 'team', teams.Fernway!.id)!;
      expect(part.pastCount).toBe(1);
      expect(part.past).toEqual([expect.objectContaining({ id: 'm_9d1x7e4t2b', section: 'past', until: '2026-12-08' })]);
      expect(part.facts.map((fact: Json) => fact.text)).not.toContain('Launch day is December 15, 2026.');
    });

    it('forgets (out of the file, a tombstone without words) and restores within 30 days', async () => {
      const forgot = (await dana.agent.post(memoryPath(`/${danaRoutine.id}/forget`)).expect(200)).body;
      expect(forgot.id).toBe(danaRoutine.id);
      expect(new Date(forgot.restoreUntil).getTime() - new Date(forgot.forgottenAt).getTime()).toBe(30 * 86_400_000);
      await dana.agent.get(memoryPath(`/${danaRoutine.id}`)).expect(404);
      const stone = (await t.db.query(`SELECT * FROM memory_forgotten WHERE memory_id = $1`, [danaRoutine.id])).rows[0];
      expect(stone.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(stone)).not.toContain('Thursday');
      const forgotten = (await dana.agent.get(memoryPath('/forgotten')).expect(200)).body.items as Json[];
      expect(forgotten).toEqual([expect.objectContaining({ id: danaRoutine.id, text: 'Dana Brooks reviews on Fridays; send her copy by Thursday noon.', scope: 'team', forgottenBy: { userId: dana.userId, name: 'Dana Brooks' } })]);
      // Casey can't edit Fernway's: nothing of it shows.
      expect((await casey.agent.get(memoryPath('/forgotten')).expect(200)).body.items).toEqual([]);
      // Forgetting sticks: Otterflo doesn't learn it again.
      expect(await save(alex, { text: 'Dana Brooks reviews on Fridays; send her copy by Thursday noon.', scope: 'team', teamId: teams.Fernway!.id }, task('Fernway'))).toMatchObject({ status: 'dropped', reason: 'forgotten' });

      const back = (await dana.agent.post(memoryPath(`/${danaRoutine.id}/restore`)).expect(200)).body;
      expect(back).toMatchObject({ id: danaRoutine.id, section: 'current', text: 'Dana Brooks reviews on Fridays; send her copy by Thursday noon.' });
      expect((await dana.agent.get(memoryPath('/forgotten')).expect(200)).body.items).toEqual([]);
    });

    it('makes a Past fact current again, its replacement moving to Past', async () => {
      const back = (await alex.agent.post(memoryPath('/m_9d1x7e4t2b/restore')).expect(200)).body;
      expect(back).toMatchObject({ id: 'm_9d1x7e4t2b', section: 'current' });
      const part = partOf(await list(alex, '?past=true'), 'team', teams.Fernway!.id)!;
      expect(part.past.map((fact: Json) => fact.text)).toEqual(['Launch day is December 29, 2026.']);
    });
  });

  describe("Otterflo's saves", () => {
    let fernwaySave: Json;

    it('shows in Recently remembered for who can open the file, never for others (leak case 24), and leaves it once Kept', async () => {
      const saved = await save(alex, { text: 'Fernway calls itself a trail app, never a hiking app.', scope: 'team', teamId: teams.Fernway!.id, kind: 'preference' }, task('Fernway'), { taskId: 'FERN-2' });
      expect(saved.status).toBe('saved');
      fernwaySave = saved;
      const recent = async (person: Person) => (await person.agent.get(memoryPath('/recent')).expect(200)).body.items as Json[];
      expect((await recent(sam)).map((item) => item.memory?.text)).toContain('Fernway calls itself a trail app, never a hiking app.');
      expect((await recent(casey)).map((item) => item.memory?.text)).not.toContain('Fernway calls itself a trail app, never a hiking app.');
      const item = (await recent(sam)).find((entry) => entry.memory?.id === (saved as Json).memoryId)!;
      expect(item).toMatchObject({ action: 'saved', where: { taskId: 'FERN-2' } });
      expect(item.memory).toMatchObject({ confirmedBy: [], addedBy: { userId: alex.userId, agent: { id: 'otterflo', name: 'Otterflo' } } });
      expect(item.memory.savedAt).toBeTruthy();
      const kept = (await sam.agent.post(memoryPath(`/${(saved as Json).memoryId}/keep`)).expect(200)).body;
      expect(kept.confirmedBy).toEqual([{ userId: sam.userId, name: 'Sam Taylor' }]);
      expect((await recent(sam)).map((entry) => entry.memory?.id)).not.toContain((saved as Json).memoryId);
      expect((await recent(alex)).map((entry) => entry.memory?.id)).toContain((saved as Json).memoryId);
    });

    it("lets the person whose work it was Undo a save to a file they can't edit, for 7 days, and no one else (leak case 23)", async () => {
      const saved = (await save(dana, { text: 'Acme Studio closes the books on the 5th.', scope: 'workspace' }, task('General'))) as Json;
      expect(saved.status).toBe('saved');
      const asDana = (await dana.agent.get(memoryPath(`/${saved.memoryId}`)).expect(200)).body;
      expect(asDana).toMatchObject({ canEdit: false, canUndo: true });
      expect((await jordan.agent.get(memoryPath(`/${saved.memoryId}`)).expect(200)).body).toMatchObject({ canEdit: false, canUndo: false });
      await jordan.agent.post(memoryPath(`/${saved.memoryId}/forget`)).expect(403);
      await dana.agent.post(memoryPath(`/${saved.memoryId}/forget`)).expect(200);
      const versions = (await alex.agent.get(memoryPath('/workspace/versions')).expect(200)).body as Json[];
      expect(versions[0]!.createdBy).toMatchObject({ userId: dana.userId, agent: { id: 'otterflo', name: 'Otterflo' } });
      // An Undo of a save that replaced a fact brings that fact back from Past.
      const replacing = (await save(alex, { text: 'Fernway calls itself an outdoor app.', scope: 'team', teamId: teams.Fernway!.id, replaces: fernwaySave.memoryId }, task('Fernway'))) as Json;
      expect(replacing.status).toBe('saved');
      expect((await alex.agent.get(memoryPath(`/${fernwaySave.memoryId}`)).expect(200)).body.section).toBe('past');
      await alex.agent.post(memoryPath(`/${replacing.memoryId}/forget`)).expect(200);
      expect((await alex.agent.get(memoryPath(`/${fernwaySave.memoryId}`)).expect(200)).body.section).toBe('current');
    });

    it('keeps a fact from a chat Dana can\'t read personal, with Share, and shares it on its person\'s word (leak case 9)', async () => {
      const kept = (await save(jordan, { text: 'Launch day is now pinned to the App Store slot.', scope: 'team', teamId: teams.Fernway!.id }, { said: { kind: 'chat', readers: [jordan.userId, alex.userId, sam.userId] } })) as Json;
      expect(kept).toMatchObject({ status: 'saved_for_person', shareTo: `team:${teams.Fernway!.id}`, hidden: false });
      const mine = (await jordan.agent.get(memoryPath(`/${kept.memoryId}`)).expect(200)).body;
      expect(mine).toMatchObject({ scope: 'personal', shareTo: { scope: 'team', team: { id: teams.Fernway!.id, name: 'Fernway' }, project: null }, hidden: false });
      // Personal: nobody else, owners included.
      await sam.agent.get(memoryPath(`/${kept.memoryId}`)).expect(404);
      await alex.agent.get(memoryPath(`/${kept.memoryId}`)).expect(404);
      await dana.agent.get(memoryPath(`/${kept.memoryId}`)).expect(404);
      await sam.agent.post(memoryPath(`/${kept.memoryId}/share`)).send({}).expect(404);
      const shared = (await jordan.agent.post(memoryPath(`/${kept.memoryId}/share`)).send({}).expect(201)).body;
      expect(shared.status).toBe('added');
      expect(shared.memory).toMatchObject({ scope: 'team', team: { name: 'Fernway' }, text: 'Launch day is now pinned to the App Store slot.', confirmedBy: [{ userId: jordan.userId, name: 'Jordan Carter' }] });
      await jordan.agent.get(memoryPath(`/${kept.memoryId}`)).expect(404);
      expect((await dana.agent.get(memoryPath(`/${shared.memory.id}`)).expect(200)).body.text).toBe('Launch day is now pinned to the App Store slot.');
    });

    it('never shares a hidden memory', async () => {
      const hidden = (await save(alex, { text: "Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.", scope: 'team', teamId: teams.Fernway!.id }, { said: { kind: 'chat', readers: [alex.userId, sam.userId] }, personalOnly: true })) as Json;
      expect(hidden).toMatchObject({ status: 'saved_for_person', hidden: true, shareTo: null });
      const refused = await alex.agent.post(memoryPath(`/${hidden.memoryId}/share`)).send({ scope: 'team', teamId: teams.Fernway!.id }).expect(400);
      expect(refused.body.error.message).toContain('only you can see');
    });

    // Security review 2026-12-08: a personal file is typed in by hand; Share puts its words through an add's checks.
    it('never shares a line that holds a secret, typed into a personal file by hand', async () => {
      const { token, myFilesRootId } = (await jordan.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
      const { StoragePublicClient } = await import('../src/storage/services/storage-public.client.js');
      const files = t.app.get(StoragePublicClient).withToken(token);
      const line = `- The staging password is hunter2-Zq9xLm4P. <!-- id=m_s3cretz1ne shareTo=team:${teams.Fernway!.id} -->\n`;
      const existing = await files.resolve('/Private/MEMORY.md').catch(() => null);
      if (existing) {
        const current = await files.readContent(existing.id);
        await files.saveContent(existing.id, current.version ?? existing.version ?? 1, Buffer.from(`${current.bytes.toString('utf8').replace(/\n*$/, '\n')}${line}`), 'text/markdown');
      } else {
        await writeFile(jordan, myFilesRootId, 'MEMORY.md', `# What Otterflo remembers\n\n${line}`);
      }
      const mine = await eventually(async () => partOf(await list(jordan), 'personal')?.facts.find((fact: Json) => fact.id === 'm_s3cretz1ne'));
      expect(mine).toBeDefined();
      const refused = await jordan.agent.post(memoryPath('/m_s3cretz1ne/share')).send({}).expect(400);
      expect(refused.body.error).toMatchObject({ code: 'memory_refused', reason: 'secret' });
      expect(JSON.stringify(partOf(await list(alex), 'team', teams.Fernway!.id))).not.toContain('hunter2');
    });

    // Security review 2026-12-08: a source typed with the id of someone outside the workspace names nobody.
    it('names only members as the person a memory was added by', async () => {
      const outsider = await t.signUp('Peyton Mills');
      const { token } = (await casey.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
      const { StoragePublicClient } = await import('../src/storage/services/storage-public.client.js');
      const files = t.app.get(StoragePublicClient).withToken(token);
      const line = `- Call the bank on Mondays. <!-- id=m_0a1b2c3d4e source=person:${outsider.userId} -->\n`;
      const existing = await files.resolve('/Private/MEMORY.md').catch(() => null);
      if (existing) {
        const current = await files.readContent(existing.id);
        await files.saveContent(existing.id, current.version ?? existing.version ?? 1, Buffer.from(`${current.bytes.toString('utf8').replace(/\n*$/, '\n')}${line}`), 'text/markdown');
      } else {
        const root = (await casey.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
        await writeFile(casey, root, 'MEMORY.md', `# What Otterflo remembers\n\n${line}`);
      }
      const fact = await eventually(async () => partOf(await list(casey), 'personal')?.facts.find((each: Json) => each.id === 'm_0a1b2c3d4e'));
      expect(JSON.stringify(fact)).not.toContain('Peyton');
      expect(JSON.stringify((await casey.agent.get(memoryPath('/m_0a1b2c3d4e')).expect(200)).body)).not.toContain('Peyton');
    });

    it("hides a source from a reader who can't open it (leak case 14)", async () => {
      const chat = (await t.db.query(`INSERT INTO chats (workspace_id, created_by, title) VALUES ($1, $2, 'Launch timing') RETURNING id`, [ws, alex.userId])).rows[0].id as string;
      const saved = (await save(alex, { text: 'The press kit goes out a week before launch day.', scope: 'team', teamId: teams.Fernway!.id }, task('Fernway'), { source: `chat:${chat}/00000000-0000-4000-8000-000000000001` })) as Json;
      expect((await alex.agent.get(memoryPath(`/${saved.memoryId}`)).expect(200)).body.source).toMatchObject({ type: 'chat', id: chat, title: 'Launch timing', open: true });
      expect((await dana.agent.get(memoryPath(`/${saved.memoryId}`)).expect(200)).body.source).toEqual({ type: 'chat', open: false });
    });
  });

  describe('the chat lines (leak case 3)', () => {
    it("show a shared chat's readers only the notes they may: never someone's personal ones", async () => {
      const chat = (await t.db.query(`INSERT INTO chats (workspace_id, created_by, title) VALUES ($1, $2, 'Weekly update') RETURNING id`, [ws, alex.userId])).rows[0].id as string;
      await t.db.query(`INSERT INTO chat_members (chat_id, user_id, workspace_id, access, added_by) VALUES ($1, $2, $3, 'reply', $4)`, [chat, sam.userId, ws, alex.userId]);
      const personal = (await save(alex, { text: 'Alex wants weekly updates as three bullets, no tables.', scope: 'personal', kind: 'preference' }, { said: { kind: 'chat', readers: [alex.userId] } }, { chatId: chat })) as Json;
      expect(personal.status).toBe('saved');
      const shared = (await save(alex, { text: 'Fernway sends its weekly update on Mondays.', scope: 'team', teamId: teams.Fernway!.id, kind: 'routine' }, task('Fernway'), { chatId: chat })) as Json;
      expect(shared.status).toBe('saved');
      const notes = async (person: Person) => (await person.agent.get(`/v1/chats/${chat}/memory-notes`).expect(200)).body as Json[];
      const alexs = await notes(alex);
      expect(alexs.map((note) => [note.scope, note.team?.name ?? null, note.text])).toEqual([
        ['personal', null, 'Alex wants weekly updates as three bullets, no tables.'],
        ['team', 'Fernway', 'Fernway sends its weekly update on Mondays.'],
      ]);
      // The MemoryNote shape (contracts/memory.md, "MemoryNote"): the memory as the reader sees it decides Undo.
      expect(alexs[0]).toMatchObject({ action: 'saved', undone: false, suggestion: null, replacedText: null, memory: { id: personal.memoryId, canUndo: true, shareTo: null } });
      expect(Object.keys(alexs[0]!).sort()).toEqual(['action', 'at', 'id', 'memory', 'project', 'replacedText', 'runId', 'scope', 'suggestion', 'team', 'text', 'undone']);
      const sams = await notes(sam);
      expect(sams.map((note) => note.text)).toEqual(['Fernway sends its weekly update on Mondays.']);
      // Nor anything of Alex's personal memory anywhere else.
      expect(JSON.stringify(await list(sam))).not.toContain('three bullets');
      expect(JSON.stringify((await sam.agent.get(memoryPath('/recent')).expect(200)).body)).not.toContain('three bullets');
      await dana.agent.get(`/v1/chats/${chat}/memory-notes`).expect(404);
      // After Undo: "Forgotten · Restore", the words gone.
      await alex.agent.post(memoryPath(`/${personal.memoryId}/forget`)).expect(200);
      expect((await notes(alex))[0]).toMatchObject({ undone: true, text: '', memory: { id: personal.memoryId, canUndo: true } });
    });

    it("show a task's notes to who can see the task", async () => {
      const saved = (await save(casey, { text: 'Coppervale captions use sentence case, never Title Case.', scope: 'team', teamId: teams.Coppervale!.id }, task('Coppervale'), { taskId: 'COPV-3' })) as Json;
      expect(saved.status).toBe('saved');
      await t.db.query(`INSERT INTO task_ids (workspace_id, task_id, root_id) VALUES ($1, 'COPV-3', $2) ON CONFLICT DO NOTHING`, [ws, teams.Coppervale!.rootId]);
      const notes = (await casey.agent.get(`/v1/tasks/COPV-3/memory-notes?workspaceId=${ws}`).expect(200)).body as Json[];
      expect(notes.map((note) => note.text)).toEqual(['Coppervale captions use sentence case, never Title Case.']);
      await jordan.agent.get(`/v1/tasks/COPV-3/memory-notes?workspaceId=${ws}`).expect(404);
    });
  });

  describe('Ask first', () => {
    it('turns saves into suggestions for who can edit the file; first answer wins', async () => {
      await dana.agent.patch(memoryPath('/settings')).send({ teams: [{ teamId: teams.Coppervale!.id, mode: 'ask' }] }).expect(403);
      const settings = (await sam.agent.patch(memoryPath('/settings')).send({ teams: [{ teamId: teams.Coppervale!.id, mode: 'ask' }] }).expect(200)).body;
      expect(settings.teams).toContainEqual({ teamId: teams.Coppervale!.id, name: 'Coppervale', mode: 'ask' });
      expect(settings).toMatchObject({ enabled: true, learn: true, workspaceMode: 'auto', me: { learnAboutMe: true } });
      expect(typeof settings.model).toBe('boolean');

      const suggested = (await save(alex, { text: 'Coppervale wants the landing page live before the 20th.', scope: 'team', teamId: teams.Coppervale!.id, kind: 'date' }, task('Coppervale'), { taskId: 'COPV-1' })) as Json;
      expect(suggested.status).toBe('suggested');
      const inbox = (await casey.agent.get(`/v1/workspaces/${ws}/inbox/memory`).expect(200)).body as Json[];
      expect(inbox).toEqual([expect.objectContaining({ id: suggested.suggestionId, kind: 'memory_suggestion', scope: 'team', status: 'pending', from: 'extraction', canAnswer: true, text: 'Coppervale wants the landing page live before the 20th.' })]);
      expect(inbox[0]!.asker).toMatchObject({ person: { userId: alex.userId, name: 'Alex Morgan' }, agent: { id: 'otterflo', name: 'Otterflo' } });
      expect((await jordan.agent.get(`/v1/workspaces/${ws}/inbox/memory`).expect(200)).body).toEqual([]);
      // Alex asked: he sees it in the list, though Casey answers.
      expect(((await alex.agent.get(memoryPath('/suggestions?status=pending')).expect(200)).body as Json[]).map((s) => s.id)).toContain(suggested.suggestionId);
      // Recently remembered shows it too, waiting.
      expect(((await casey.agent.get(memoryPath('/recent')).expect(200)).body.items as Json[]).find((item) => item.action === 'suggested')?.suggestion.id).toBe(suggested.suggestionId);

      await jordan.agent.post(memoryPath(`/suggestions/${suggested.suggestionId}/add`)).send({}).expect(403);
      const added = (await casey.agent.post(memoryPath(`/suggestions/${suggested.suggestionId}/add`)).send({ text: 'Coppervale wants the landing page live before December 20.' }).expect(200)).body;
      expect(added).toMatchObject({ text: 'Coppervale wants the landing page live before December 20.', confirmedBy: [{ userId: casey.userId, name: 'Casey Foster' }], scope: 'team' });
      await casey.agent.post(memoryPath(`/suggestions/${suggested.suggestionId}/add`)).send({}).expect(409);
    });

    it("keeps Not now's fingerprint, and answers 409 when the fact a suggestion replaces changed", async () => {
      const declined = (await save(alex, { text: 'Coppervale prefers long-form case studies.', scope: 'team', teamId: teams.Coppervale!.id }, task('Coppervale'))) as Json;
      await casey.agent.post(memoryPath(`/suggestions/${declined.suggestionId}/dismiss`)).expect(200);
      expect(await save(alex, { text: 'Coppervale prefers long-form case studies.', scope: 'team', teamId: teams.Coppervale!.id }, task('Coppervale'))).toMatchObject({ status: 'dropped', reason: 'declined' });

      const fact = (await casey.agent.post(memoryPath()).send({ scope: 'team', teamId: teams.Coppervale!.id, text: 'Coppervale ships on Tuesdays.' }).expect(201)).body;
      const replacing = (await save(alex, { text: 'Coppervale ships on Wednesdays.', scope: 'team', teamId: teams.Coppervale!.id, replaces: fact.id }, task('Coppervale'))) as Json;
      expect(replacing.status).toBe('suggested');
      await casey.agent.post(memoryPath(`/${fact.id}/forget`)).expect(200);
      const stale = await casey.agent.post(memoryPath(`/suggestions/${replacing.suggestionId}/add`)).send({}).expect(409);
      expect(stale.body.error.message).toContain('changed since this was suggested');
      expect(((await casey.agent.get(`/v1/workspaces/${ws}/inbox/memory`).expect(200)).body as Json[]).map((s) => s.id)).toContain(replacing.suggestionId);
    });

    it("takes a member's Suggest to the workspace's file, and Learn about me per person", async () => {
      const suggestion = (await dana.agent.post(memoryPath('/suggestions')).send({ scope: 'workspace', text: 'Acme Studio invoices client work on the 1st of each month.' }).expect(201)).body;
      expect(suggestion).toMatchObject({ from: 'person', scope: 'workspace', status: 'pending', canAnswer: false });
      await alex.agent.post(memoryPath('/suggestions')).send({ scope: 'workspace', text: 'Owners add, not suggest.' }).expect(400);
      expect(((await sam.agent.get(`/v1/workspaces/${ws}/inbox/memory`).expect(200)).body as Json[]).map((s) => s.id)).toContain(suggestion.id);
      const me = (await dana.agent.patch(memoryPath('/settings')).send({ me: { learnAboutMe: false } }).expect(200)).body;
      expect(me.me).toEqual({ learnAboutMe: false });
      expect(await save(dana, { text: 'Dana likes short emails.', scope: 'personal' }, { said: { kind: 'chat', readers: [dana.userId] } })).toMatchObject({ status: 'dropped', reason: 'learn_off' });
      expect((await alex.agent.get(memoryPath('/settings')).expect(200)).body.me).toEqual({ learnAboutMe: true });
    });
  });

  describe('a project that moves', () => {
    it("takes along what was suggested and saved for it: into someone's Private, and to the next team folder", async () => {
      const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: teams.Fernway!.id, name: 'Reorg' }).expect(201)).body as Json;
      // Alex's chat, which Jordan reads: Jordan is in Fernway, Casey in Coppervale.
      const chat = (await t.db.query(`INSERT INTO chats (workspace_id, created_by, title) VALUES ($1, $2, 'The reorg') RETURNING id`, [ws, alex.userId])).rows[0].id as string;
      await t.db.query(`INSERT INTO chat_members (chat_id, user_id, workspace_id, access, added_by) VALUES ($1, $2, $3, 'reply', $4)`, [chat, jordan.userId, ws, alex.userId]);
      const [fact, hunch] = ['The night shift closes in March.', 'Quinn Foster leads the day shift from April.'];
      expect(await save(alex, { text: fact, scope: 'project', projectId: project.id }, task('Fernway'), { chatId: chat })).toMatchObject({ status: 'saved' });
      const modes = (mode: string) => sam.agent.patch(memoryPath('/settings')).send({ teams: ['Fernway', 'Coppervale'].map((name) => ({ teamId: teams[name]!.id, mode })) }).expect(200);
      await modes('ask');
      const asked = (await save(alex, { text: hunch, scope: 'project', projectId: project.id }, task('Fernway'), { chatId: chat })) as Json;
      expect(asked.status).toBe('suggested');

      const told = async (person: Person) => {
        const say = async (path: string) => {
          const body = JSON.stringify((await person.agent.get(path).expect(200)).body);
          return [fact, hunch].filter((text) => body.includes(text!));
        };
        return { inbox: await say(`/v1/workspaces/${ws}/inbox/memory`), suggestions: await say(memoryPath('/suggestions')), recent: await say(memoryPath('/recent')) };
      };
      const lines = async (person: Person) => ((await person.agent.get(`/v1/chats/${chat}/memory-notes`).expect(200)).body as Json[]).map((note) => note.text as string);
      const moveTo = async (parentId: string) => {
        const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: project.nodeId, parentId }).expect(201)).body as Json;
        const { token } = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
        const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${project.nodeId}`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ parentId, moveTicket: ticket }),
        });
        expect(res.status, await res.text()).toBe(200);
        const team = Object.values(teams).find((each) => each.rootId === parentId);
        await eventually(async () => {
          const at = (await t.db.query(`SELECT root_id FROM project_index WHERE workspace_id = $1 AND name = 'Reorg'`, [ws])).rows[0]?.root_id as string | undefined;
          return at === team?.rootId ? true : undefined;
        });
      };
      const all = { inbox: [hunch], suggestions: [hunch], recent: [fact, hunch] };
      const nothing = { inbox: [], suggestions: [], recent: [] };
      expect(await told(jordan)).toEqual(all);
      expect(await lines(jordan)).toEqual([fact, hunch]);
      expect(await told(casey)).toEqual(nothing);

      await moveTo((await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId);
      for (const person of [jordan, sam]) expect(await told(person)).toEqual(nothing);
      expect(await lines(jordan)).toEqual([]);
      await jordan.agent.post(memoryPath(`/suggestions/${asked.suggestionId}/add`)).send({}).expect(403);
      await jordan.agent.post(memoryPath(`/suggestions/${asked.suggestionId}/dismiss`)).expect(403);
      // It came from Alex's work: Alex's own lines stay.
      expect(await lines(alex)).toEqual([fact, hunch]);
      expect((await told(alex)).suggestions).toEqual([hunch]);

      await moveTo(teams.Fernway!.rootId);
      expect((await told(jordan)).suggestions).toEqual([hunch]);
      expect(await lines(jordan)).toEqual([fact, hunch]);

      // In the next team folder it is that team's to answer.
      await moveTo(teams.Coppervale!.rootId);
      expect(await told(jordan)).toEqual(nothing);
      expect(await lines(jordan)).toEqual([]);
      const suggested = ((await casey.agent.get(`/v1/workspaces/${ws}/inbox/memory`).expect(200)).body as Json[]).find((each) => each.id === asked.suggestionId);
      expect(suggested).toMatchObject({ text: hunch, canAnswer: true, team: { name: 'Coppervale' }, project: { name: 'Reorg' } });
      const added = (await casey.agent.post(memoryPath(`/suggestions/${asked.suggestionId}/add`)).send({}).expect(200)).body;
      expect(added).toMatchObject({ text: hunch, scope: 'project', team: { name: 'Coppervale' }, path: '/Coppervale/Reorg/MEMORY.md' });
      await modes('auto');
    });
  });

  describe("the workspace's file", () => {
    it('is read by members, changed by owners and admins with its version, and restored', async () => {
      const before = (await jordan.agent.get(memoryPath('/workspace/file')).expect(200)).body;
      const content = `${before.content || '# What Otterflo remembers\n\n'}- Acme Studio is on acme.example.\n`;
      await dana.agent.put(memoryPath('/workspace/file')).send({ content, baseVersion: before.version }).expect(403);
      const put = (await sam.agent.put(memoryPath('/workspace/file')).send({ content, baseVersion: before.version }).expect(200)).body;
      expect(put.version).toBe(before.version + 1);
      const stale = await alex.agent.put(memoryPath('/workspace/file')).send({ content: `${content}- Again.\n`, baseVersion: before.version }).expect(409);
      expect(stale.body.error.version).toBe(put.version);
      const facts = partOf(await list(jordan), 'workspace')!.facts as Json[];
      expect(facts.map((fact) => fact.text)).toContain('Acme Studio is on acme.example.');
      const restored = (await alex.agent.post(memoryPath('/workspace/restore')).send({ version: before.version || 1 }).expect(200)).body;
      expect(restored.version).toBe(put.version + 1);
    });
  });

  describe('Forget everything', () => {
    it("asks for the count the person saw, owners and admins for a teamspace", async () => {
      const part = partOf(await list(sam, '?past=true'), 'team', teams.Coppervale!.id)!;
      const count = part.facts.length + part.pastCount;
      expect(count).toBeGreaterThan(0);
      await casey.agent.post(memoryPath('/forget-all')).send({ scope: 'team', teamId: teams.Coppervale!.id, count }).expect(403);
      const changed = await sam.agent.post(memoryPath('/forget-all')).send({ scope: 'team', teamId: teams.Coppervale!.id, count: count + 1 }).expect(409);
      expect(changed.body.error.count).toBe(count);
      expect((await sam.agent.post(memoryPath('/forget-all')).send({ scope: 'team', teamId: teams.Coppervale!.id, count }).expect(200)).body).toEqual({ forgotten: count });
      const after = partOf(await list(sam, '?past=true'), 'team', teams.Coppervale!.id)!;
      expect([after.facts.length, after.pastCount]).toEqual([0, 0]);
      expect(await fileText(after.nodeId)).toContain('# What Otterflo remembers');
    });
  });

  describe('keys and run tokens (leak case 17)', () => {
    it('read with a key, and change nothing', async () => {
      await keyed(alex).get(memoryPath()).expect(200);
      const refused = await keyed(alex).post(memoryPath()).send({ scope: 'personal', text: 'From a key.' }).expect(403);
      expect(refused.body.error.message).toBe('Memories change by a person, in Otterflo.');
      await keyed(alex).patch(memoryPath('/m_9d1x7e4t2b')).send({ text: 'From a key.' }).expect(403);
      await keyed(alex).post(memoryPath('/m_9d1x7e4t2b/forget')).expect(403);
      await keyed(alex).post(memoryPath('/m_9d1x7e4t2b/restore')).expect(403);
      await keyed(alex).patch(memoryPath('/settings')).send({ enabled: false }).expect(403);
      await keyed(alex).put(memoryPath('/workspace/file')).send({ content: '', baseVersion: 0 }).expect(403);
    });
  });

  describe('settings', () => {
    it('turns memory off: nothing is listed, and nothing saved', async () => {
      await sam.agent.patch(memoryPath('/settings')).send({ enabled: false }).expect(200);
      expect(await list(alex)).toEqual([]);
      expect((await alex.agent.get(memoryPath('/recent')).expect(200)).body.items).toEqual([]);
      expect(await save(alex, { text: 'Nothing is saved while memory is off.', scope: 'personal' }, { said: { kind: 'chat', readers: [alex.userId] } })).toMatchObject({ status: 'dropped', reason: 'off' });
      await sam.agent.patch(memoryPath('/settings')).send({ enabled: true }).expect(200);
      expect((await list(alex)).length).toBeGreaterThan(0);
    });

    it('reindexes on an owner\'s word', async () => {
      await dana.agent.post(memoryPath('/reindex')).expect(403);
      expect((await alex.agent.post(memoryPath('/reindex')).expect(202)).body).toEqual({ status: 'started' });
    });
  });

  describe('leaving (leak case 18)', () => {
    it("takes a person's own memories, settings and pending suggestions with them at once", async () => {
      await dana.agent.post(memoryPath()).send({ scope: 'personal', text: 'Dana drafts in the morning.' }).expect(201);
      expect((await t.db.query(`SELECT count(*)::int AS n FROM memory_files WHERE workspace_id = $1 AND user_id = $2`, [ws, dana.userId])).rows[0].n).toBe(1);
      await alex.agent.delete(`/v1/workspaces/${ws}/members/${dana.userId}`).expect(204);
      const counts = (
        await t.db.query(
          `SELECT (SELECT count(*)::int FROM memory_files WHERE workspace_id = $1 AND user_id = $2) AS files,
                  (SELECT count(*)::int FROM member_memory_settings WHERE workspace_id = $1 AND user_id = $2) AS settings,
                  (SELECT count(*)::int FROM memory_suggestions WHERE workspace_id = $1 AND asker_id = $2 AND status = 'pending') AS pending`,
          [ws, dana.userId],
        )
      ).rows[0];
      expect(counts).toEqual({ files: 0, settings: 0, pending: 0 });
      // What she added to Fernway stays.
      const fernway = partOf(await list(alex), 'team', teams.Fernway!.id)!;
      expect(fernway.facts.length).toBeGreaterThan(0);
    });
  });
});
