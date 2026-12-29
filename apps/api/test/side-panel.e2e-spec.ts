// The side panel's server half (contracts/side-panel.md): each person's UI settings in a workspace,
// merged field by field and checked, and their favorites, in their order, that drop out once the
// person can no longer open them. Files are written through the mock storage service.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const DEFAULTS = {
  sidePanel: { order: [], collapsed: [] },
  layout: { chatSide: 'center', filePanelWidth: null, chatWidth: null },
  menu: { hidden: [] },
};

describe('UI settings and favorites (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every team folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Not in the workspace. */
  let dana: Person;
  let general: Json;
  /** A team Sam isn't in. */
  let design: Json;

  const settingsPath = () => `/v1/workspaces/${ws}/ui-settings`;
  const favoritesPath = () => `/v1/workspaces/${ws}/favorites`;
  const tokenOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
  const upload = async (person: Person, parentId: string, name: string) => {
    const res = await fetch(`${storageUrl}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${(await tokenOf(person)).token}`, 'content-type': 'text/markdown' },
      body: `# ${name}`,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const storage = async (person: Person, method: string, path: string, body?: Json) => {
    const res = await fetch(`${storageUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${(await tokenOf(person)).token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return res.status === 204 ? null : ((await res.json()) as Json);
  };
  const patch = (person: Person, body: unknown) => person.agent.patch(settingsPath()).send(body as object);
  const favorites = async (person: Person) => ((await person.agent.get(favoritesPath()).expect(200)).body as Json).items as Json[];
  const star = (person: Person, kind: string, id: string) => person.agent.post(favoritesPath()).send({ kind, id });
  const ids = (items: Json[]) => items.map((item) => item.id);

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    design = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Design', color: 'violet' }).expect(201)).body;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('UI settings', () => {
    it('starts at the defaults', async () => {
      expect((await alex.agent.get(settingsPath()).expect(200)).body).toEqual({ ...DEFAULTS, updatedAt: null });
    });

    it('merges a PATCH field by field, so two devices changing different fields both stick', async () => {
      const first = await patch(sam, { sidePanel: { order: ['chats', 'favorites', 'teamspaces'] } }).expect(200);
      expect(first.body.sidePanel).toEqual({ order: ['chats', 'favorites', 'teamspaces'], collapsed: [] });
      expect(first.body.updatedAt).toEqual(expect.any(String));
      // Another device, another field.
      await patch(sam, { sidePanel: { collapsed: ['shared'] } }).expect(200);
      await patch(sam, { layout: { chatSide: 'right', filePanelWidth: 520 } }).expect(200);
      const both = (await sam.agent.get(settingsPath()).expect(200)).body;
      expect(both).toEqual({
        sidePanel: { order: ['chats', 'favorites', 'teamspaces'], collapsed: ['shared'] },
        layout: { chatSide: 'right', filePanelWidth: 520, chatWidth: null },
        menu: { hidden: [] },
        updatedAt: expect.any(String),
      });
      // At the same moment, too.
      await Promise.all([patch(sam, { sidePanel: { collapsed: ['chats'] } }).expect(200), patch(sam, { layout: { filePanelWidth: 600 } }).expect(200)]);
      const after = (await sam.agent.get(settingsPath()).expect(200)).body;
      expect(after.sidePanel.collapsed).toEqual(['chats']);
      expect(after.layout.filePanelWidth).toBe(600);
      // Each person's own: Alex's are still the defaults.
      expect((await alex.agent.get(settingsPath()).expect(200)).body).toMatchObject(DEFAULTS);
    });

    it('keeps how wide the chat is beside a page, for that person only', async () => {
      const wide = await patch(sam, { layout: { chatWidth: 460 } }).expect(200);
      expect(wide.body.layout).toEqual({ chatSide: 'right', filePanelWidth: 600, chatWidth: 460 });
      // Another field changes, the width stays.
      expect((await patch(sam, { layout: { chatSide: 'center' } }).expect(200)).body.layout).toEqual({ chatSide: 'center', filePanelWidth: 600, chatWidth: 460 });
      expect((await sam.agent.get(settingsPath()).expect(200)).body.layout.chatWidth).toBe(460);
      expect((await alex.agent.get(settingsPath()).expect(200)).body.layout.chatWidth).toBeNull();
      expect((await patch(sam, { layout: { chatSide: 'right', chatWidth: null } }).expect(200)).body.layout).toEqual({ chatSide: 'right', filePanelWidth: 600, chatWidth: null });
    });

    it('puts a field, or a whole group, back to its default with null; an empty body changes nothing', async () => {
      expect((await patch(sam, { layout: { filePanelWidth: null } }).expect(200)).body.layout).toEqual({ chatSide: 'right', filePanelWidth: null, chatWidth: null });
      expect((await patch(sam, {}).expect(200)).body.layout).toEqual({ chatSide: 'right', filePanelWidth: null, chatWidth: null });
      expect((await patch(sam, { sidePanel: null }).expect(200)).body.sidePanel).toEqual({ order: [], collapsed: [] });
      expect((await patch(sam, { layout: null }).expect(200)).body).toMatchObject(DEFAULTS);
      const row = await t.db.query(`SELECT settings FROM ui_settings WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
      expect(row.rows[0].settings).toEqual({ sidePanel: {}, layout: {} });
    });

    it('refuses what the document does not have or cannot hold, changing nothing', async () => {
      await patch(alex, { sidePanel: { order: ['teamspaces', 'chats'] } }).expect(200);
      for (const [body, message] of [
        [{ theme: 'dark' }, /"theme"/],
        [{ sidePanel: { order: ['chats'], width: 3 } }, /sidePanel has no "width"/],
        [{ sidePanel: { order: ['Chats'] } }, /doesn't fit/],
        [{ sidePanel: { order: ['chats', 'chats'] } }, /twice/],
        [{ sidePanel: { collapsed: Array.from({ length: 65 }, (_, i) => `s${i}`) } }, /at most 64/],
        [{ layout: { chatSide: 'left' } }, /"center" or "right"/],
        [{ layout: { filePanelWidth: 100 } }, /240 to 1600/],
        [{ layout: { filePanelWidth: 300.5 } }, /whole number/],
        [{ layout: { chatWidth: 319 } }, /layout\.chatWidth .* 320 to 720/],
        [{ layout: { chatSide: 'right', chatWidth: 721 } }, /320 to 720/],
        [{ layout: { chatWidth: '460' } }, /whole number/],
        [{ layout: 'wide' }, /layout must be an object/],
        [{ menu: { hidden: ['home'] } }, /^Only tasks, design and code can be taken out of the menu\.$/],
        [{ menu: { hidden: ['code', 'plugins'] } }, /^Only tasks, design and code/],
        [{ menu: { hidden: ['code', 'code'] } }, /menu\.hidden names "code" twice/],
        [{ menu: { hidden: ['tasks', 'design', 'code', 'tasks'] } }, /at most 3/],
        [{ menu: { hidden: 'code' } }, /must be a list of sections/],
        [{ menu: { shown: ['code'] } }, /menu has no "shown"/],
        // One part that doesn't fit, and the rest of the body isn't saved either.
        [{ sidePanel: { order: ['private'] }, menu: { hidden: ['nowhere'] } }, /^Only tasks, design and code/],
        [{ menu: { hidden: ['code'] }, layout: { chatWidth: 1 } }, /320 to 720/],
      ] as const) {
        const res = await patch(alex, body).expect(400);
        expect(res.body.error.code).toBe('invalid');
        expect(res.body.error.message).toMatch(message);
      }
      expect((await alex.agent.get(settingsPath()).expect(200)).body).toMatchObject({ sidePanel: { order: ['teamspaces', 'chats'] }, layout: DEFAULTS.layout, menu: DEFAULTS.menu });
    });

    it('answers 403 to an API key and 404 to someone outside the workspace', async () => {
      const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
      for (const call of [
        t.browser().get(settingsPath()),
        t.browser().patch(settingsPath()).send({ layout: { chatSide: 'right' } }),
        t.browser().patch(settingsPath()).send({ menu: { hidden: ['code'] } }),
        t.browser().get(favoritesPath()),
        t.browser().post(favoritesPath()).send({ kind: 'node', id: general.rootId }),
      ]) {
        const res = await call.set('authorization', `Bearer ${key}`).expect(403);
        expect(res.body.error).toEqual({ code: 'forbidden', message: 'Only a signed-in person has UI settings and favorites.' });
      }
      await dana.agent.get(settingsPath()).expect(404);
      await dana.agent.patch(settingsPath()).send({ layout: { chatSide: 'right' } }).expect(404);
      await dana.agent.patch(settingsPath()).send({ menu: { hidden: ['code'] } }).expect(404);
      await dana.agent.get(favoritesPath()).expect(404);
    });
  });

  describe('what is in the menu', () => {
    const column = async (person: Person, workspaceId = ws) =>
      (await t.db.query(`SELECT hidden_apps FROM ui_settings WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, person.userId])).rows[0]?.hidden_apps;
    const menu = async (person: Person, workspaceId = ws) =>
      (await person.agent.get(`/v1/workspaces/${workspaceId}/ui-settings`).expect(200)).body.menu as Json;

    it('takes sections out of the menu, and puts them back', async () => {
      const without = await patch(sam, { menu: { hidden: ['code', 'design'] } }).expect(200);
      expect(without.body.menu).toEqual({ hidden: ['code', 'design'] });
      expect(await menu(sam)).toEqual({ hidden: ['code', 'design'] });
      // The list is replaced whole.
      expect((await patch(sam, { menu: { hidden: ['tasks'] } }).expect(200)).body.menu).toEqual({ hidden: ['tasks'] });
      expect(await column(sam)).toEqual(['tasks']);
      // A menu that names nothing changes nothing.
      expect((await patch(sam, { menu: {} }).expect(200)).body.menu).toEqual({ hidden: ['tasks'] });
      // All shown again, in each of the ways to say it.
      for (const all of [{ menu: { hidden: [] } }, { menu: { hidden: null } }, { menu: null }]) {
        await patch(sam, { menu: { hidden: ['tasks', 'design', 'code'] } }).expect(200);
        expect((await patch(sam, all).expect(200)).body.menu).toEqual({ hidden: [] });
        expect(await column(sam)).toBeNull();
      }
    });

    it('stays when another part is saved, and leaves the others as they are', async () => {
      await patch(sam, { sidePanel: { order: ['chats', 'private'] }, layout: { chatSide: 'right' }, menu: { hidden: ['code'] } }).expect(200);
      const saved = await patch(sam, { sidePanel: { collapsed: ['chats'] } }).expect(200);
      expect(saved.body).toMatchObject({ sidePanel: { order: ['chats', 'private'], collapsed: ['chats'] }, layout: { chatSide: 'right' }, menu: { hidden: ['code'] } });
      const hidden = await patch(sam, { menu: { hidden: ['design'] } }).expect(200);
      expect(hidden.body).toMatchObject({ sidePanel: { order: ['chats', 'private'], collapsed: ['chats'] }, layout: { chatSide: 'right' }, menu: { hidden: ['design'] } });
      // Putting the other groups back to how they start isn't about the menu.
      expect((await patch(sam, { sidePanel: null, layout: null }).expect(200)).body).toMatchObject({ ...DEFAULTS, menu: { hidden: ['design'] } });
    });

    it('stays when the version before this one saves the side panel', async () => {
      await patch(sam, { menu: { hidden: ['design', 'code'] } }).expect(200);
      // Its statement, word for word: it makes the document anew from the two groups it knows.
      await t.db.query(
        `INSERT INTO "ui_settings" ("workspace_id", "user_id", "settings", "updated_at")
         VALUES ($1, $2, $3::jsonb, now())
         ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET
           "settings" = jsonb_strip_nulls(jsonb_build_object(
             'sidePanel', (CASE WHEN $4::boolean THEN '{}'::jsonb ELSE COALESCE("ui_settings"."settings" -> 'sidePanel', '{}'::jsonb) END) || $5::jsonb,
             'layout', (CASE WHEN $6::boolean THEN '{}'::jsonb ELSE COALESCE("ui_settings"."settings" -> 'layout', '{}'::jsonb) END) || $7::jsonb
           )),
           "updated_at" = now()
         RETURNING "settings", "updated_at"`,
        [ws, sam.userId, JSON.stringify({ sidePanel: { order: ['private'] }, layout: {} }), false, JSON.stringify({ order: ['private'] }), false, '{}'],
      );
      const after = (await sam.agent.get(settingsPath()).expect(200)).body as Json;
      expect(after.sidePanel.order).toEqual(['private']);
      expect(after.menu).toEqual({ hidden: ['design', 'code'] });
    });

    it('is saved by two tabs at once, each its own part', async () => {
      await patch(sam, { sidePanel: null, menu: null }).expect(200);
      await Promise.all([
        patch(sam, { menu: { hidden: ['tasks'] } }).expect(200),
        patch(sam, { sidePanel: { order: ['private', 'chats'] } }).expect(200),
        patch(sam, { layout: { chatWidth: 500 } }).expect(200),
      ]);
      expect((await sam.agent.get(settingsPath()).expect(200)).body).toMatchObject({
        sidePanel: { order: ['private', 'chats'] },
        layout: { chatWidth: 500 },
        menu: { hidden: ['tasks'] },
      });
    });

    it('is each person’s own, in each workspace', async () => {
      const others = [await t.createWorkspace(sam.agent, 'Acme West'), await t.createWorkspace(sam.agent, 'Acme East')];
      await sam.agent.patch(`/v1/workspaces/${others[0]!.id}/ui-settings`).send({ menu: { hidden: ['code'] } }).expect(200);
      await patch(sam, { menu: { hidden: ['tasks', 'code'] } }).expect(200);
      expect(await menu(sam)).toEqual({ hidden: ['tasks', 'code'] });
      expect(await menu(sam, others[0]!.id)).toEqual({ hidden: ['code'] });
      expect(await menu(sam, others[1]!.id)).toEqual({ hidden: [] });
      // Alex owns the workspace, and has a menu of their own.
      expect(await menu(alex)).toEqual({ hidden: [] });
      await alex.agent.patch(`/v1/workspaces/${others[0]!.id}/ui-settings`).send({ menu: { hidden: ['code'] } }).expect(404);
    });

    it('shows a section this version does not know, taken out by a later one', async () => {
      await patch(sam, { menu: { hidden: ['code'] } }).expect(200);
      await t.db.query(`UPDATE ui_settings SET hidden_apps = '{apps,code}' WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
      expect(await menu(sam)).toEqual({ hidden: ['code'] });
      await patch(sam, { menu: null, sidePanel: null, layout: null }).expect(200);
    });
  });

  describe('favorites', () => {
    let plan: Json;
    let secret: Json;
    let chat: Json;

    beforeAll(async () => {
      plan = await upload(alex, general.rootId, 'plan.md');
      secret = await upload(alex, design.rootId, 'secret.md');
      chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch plan' }).expect(201)).body;
    });

    it('stars files, folders, chats and routines, in order, each with where it lives', async () => {
      const added = (await star(alex, 'node', plan.id).expect(201)).body;
      expect(added).toEqual({
        kind: 'node',
        id: plan.id,
        name: 'plan.md',
        node: { rootId: general.rootId, path: '/General/plan.md', nodeKind: 'file', mediaType: 'text/markdown' },
        teamspace: { teamId: general.id, name: 'General', color: general.color, icon: general.icon },
        private: false,
        starredAt: expect.any(String),
      });
      await star(alex, 'node', design.rootId).expect(201);
      expect((await star(alex, 'chat', chat.id).expect(201)).body).toMatchObject({ kind: 'chat', name: 'Launch plan', node: null, teamspace: null, private: false });
      // Starred again: where it is.
      expect((await star(alex, 'node', plan.id).expect(200)).body.id).toBe(plan.id);

      const items = await favorites(alex);
      expect(ids(items)).toEqual([plan.id, design.rootId, chat.id]);
      expect(items[1]).toMatchObject({ name: 'Design', node: { path: '/Design', nodeKind: 'folder' }, teamspace: { teamId: design.id, name: 'Design' } });
    });

    it('stars an item in Private as private', async () => {
      const { myFilesRootId } = await tokenOf(alex);
      const note = await upload(alex, myFilesRootId, 'Notes to self.md');
      const added = (await star(alex, 'node', note.id).expect(201)).body;
      expect(added).toMatchObject({ name: 'Notes to self.md', teamspace: null, private: true, node: { rootId: myFilesRootId, path: '/Private/Notes to self.md' } });
      // Sam can't star Alex's own files, nor what's in a team folder Sam isn't in.
      expect((await star(sam, 'node', note.id).expect(404)).body.error.code).toBe('not_found');
      await star(sam, 'node', secret.id).expect(404);
      await alex.agent.delete(`${favoritesPath()}/node/${note.id}`).expect(204);
    });

    it('refuses another kind, an id that is not a UUID, and what the caller cannot open', async () => {
      expect((await star(alex, 'file', plan.id).expect(400)).body.error.message).toMatch(/kind must be one of node, chat, routine/);
      expect((await star(alex, 'node', 'MKT-12').expect(400)).body.error.message).toMatch(/id must be a UUID/);
      await star(alex, 'node', randomUUID()).expect(404);
      await star(alex, 'chat', randomUUID()).expect(404);
      await star(alex, 'routine', randomUUID()).expect(404);
      // A chat Sam isn't in.
      await star(sam, 'chat', chat.id).expect(404);
    });

    it('moves a favorite before another, or to the end; 404 for one that is not starred', async () => {
      const moved = (await alex.agent.post(`${favoritesPath()}/chat/${chat.id}/move`).send({ before: { kind: 'node', id: plan.id } }).expect(200)).body;
      expect(ids(moved.items)).toEqual([chat.id, plan.id, design.rootId]);
      const last = (await alex.agent.post(`${favoritesPath()}/chat/${chat.id}/move`).send({ before: null }).expect(200)).body;
      expect(ids(last.items)).toEqual([plan.id, design.rootId, chat.id]);
      expect(ids(await favorites(alex))).toEqual([plan.id, design.rootId, chat.id]);
      await alex.agent.post(`${favoritesPath()}/node/${secret.id}/move`).send({ before: null }).expect(404);
      await alex.agent.post(`${favoritesPath()}/chat/${chat.id}/move`).send({ before: { kind: 'node', id: secret.id } }).expect(404);
      await alex.agent.post(`${favoritesPath()}/chat/${chat.id}/move`).send({ before: { kind: 'page', id: plan.id } }).expect(400);
      // Each person's own: Sam has none.
      expect(await favorites(sam)).toEqual([]);
    });

    it('unstars, whether or not it was starred', async () => {
      await alex.agent.delete(`${favoritesPath()}/node/${design.rootId}`).expect(204);
      await alex.agent.delete(`${favoritesPath()}/node/${design.rootId}`).expect(204);
      await alex.agent.delete(`${favoritesPath()}/node/nope`).expect(400);
      expect(ids(await favorites(alex))).toEqual([plan.id, chat.id]);
    });

    it('shows a renamed file by its new name, and drops a deleted one for good', async () => {
      const draft = await upload(alex, general.rootId, 'draft.md');
      await star(alex, 'node', draft.id).expect(201);
      await storage(alex, 'PATCH', `/v1/nodes/${draft.id}`, { name: 'final.md' });
      const renamed = (await favorites(alex)).find((item) => item.id === draft.id)!;
      expect(renamed).toMatchObject({ name: 'final.md', node: { path: '/General/final.md' } });

      await storage(alex, 'DELETE', `/v1/nodes/${draft.id}`);
      expect(ids(await favorites(alex))).not.toContain(draft.id);
      const rows = await t.db.query(`SELECT 1 FROM favorites WHERE item_id = $1`, [draft.id]);
      expect(rows.rowCount).toBe(0);
    });

    it('drops a chat once the person is no longer in it, and a file once they leave its team', async () => {
      await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      await star(sam, 'chat', chat.id).expect(201);
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${design.id}/members`).send({ userId: sam.userId }).expect(204);
      await star(sam, 'node', secret.id).expect(201);
      expect(ids(await favorites(sam))).toEqual([chat.id, secret.id]);

      await alex.agent.delete(`/v1/chats/${chat.id}/members/${sam.userId}`).expect(204);
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${design.id}/members/${sam.userId}`).expect(204);
      expect(await favorites(sam)).toEqual([]);
      // Gone for good: getting access back doesn't bring them back.
      await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
      expect(await favorites(sam)).toEqual([]);
    });

    it('stars a routine the person can read, with its team', async () => {
      const routine = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name: 'Weekly client report', folder: { teamId: design.id }, instruction: 'Sum up the week.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
          .expect(201)
      ).body as Json;
      expect((await star(alex, 'routine', routine.id).expect(201)).body).toMatchObject({
        kind: 'routine',
        name: 'Weekly client report',
        node: null,
        teamspace: { teamId: design.id, name: 'Design' },
      });
      // Sam isn't in Design.
      await star(sam, 'routine', routine.id).expect(404);
    });

    it('keeps at most 200', async () => {
      const values = Array.from({ length: 199 }, (_, i) => `('${ws}', '${dana.userId}', 'node', '${randomUUID()}', 'a${String(i).padStart(3, '0')}')`);
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
      await t.db.query(`INSERT INTO favorites (workspace_id, user_id, kind, item_id, rank) VALUES ${values.join(', ')}`);
      await star(dana, 'node', plan.id).expect(201);
      const full = await star(dana, 'chat', randomUUID());
      // An id nobody can open is 404 before it counts; one Dana can open is refused for the limit.
      expect(full.status).toBe(404);
      const other = await upload(alex, general.rootId, 'other.md');
      const refused = await star(dana, 'node', other.id).expect(400);
      expect(refused.body.error).toEqual({ code: 'invalid', message: 'You have 200 favorites. Remove one to add another.' });
      await t.db.query(`DELETE FROM favorites WHERE user_id = $1`, [dana.userId]);
    });

    it('goes with the person when they leave the workspace', async () => {
      await star(dana, 'node', plan.id).expect(201);
      await patch(dana, { layout: { chatSide: 'right' } }).expect(200);
      await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, dana.userId]);
      expect((await t.db.query(`SELECT 1 FROM favorites WHERE user_id = $1`, [dana.userId])).rowCount).toBe(0);
      expect((await t.db.query(`SELECT 1 FROM ui_settings WHERE user_id = $1`, [dana.userId])).rowCount).toBe(0);
    });

    it('answers while the workspace is suspended', async () => {
      await t.db.query(`INSERT INTO workspace_suspensions (workspace_id, reason, suspended_by_name, source) VALUES ($1, 'Checking', 'Otterflo', 'host')`, [ws]);
      try {
        // A change elsewhere is refused, so the workspace is suspended for this request.
        await new Promise((resolve) => setTimeout(resolve, 2_100));
        await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(403);
        await patch(alex, { layout: { chatSide: 'right' } }).expect(200);
        await alex.agent.post(`${favoritesPath()}/node/${plan.id}/move`).send({ before: null }).expect(200);
        await alex.agent.delete(`${favoritesPath()}/chat/${chat.id}`).expect(204);
        await star(alex, 'chat', chat.id).expect(201);
      } finally {
        await t.db.query(`DELETE FROM workspace_suspensions WHERE workspace_id = $1`, [ws]);
      }
    });
  });
});
