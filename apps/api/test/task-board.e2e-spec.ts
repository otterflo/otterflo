// What a board asks of the task list besides the tasks themselves (contracts/tasks-api.md): the
// designs linked to each one (`include=designs`), as whoever reads the list can open them now, and
// the lists behind "Due this week" (`dueBy`) and "For your review" (`reviewer=me`).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('the task list a board reads (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner. */
  let alex: Person;
  /** Admin. */
  let sam: Person;
  /** A member of Marketing. */
  let dana: Person;
  /** A member of no team: General only. */
  let casey: Person;
  let marketing: Json;
  let sales: Json;

  const list = async (who: Person, query = '') => (await who.agent.get(`/v1/workspaces/${ws}/tasks${query}`).expect(200)).body as Json[];
  const newTask = async (title: string, extra: Json = {}, who: Person = alex) =>
    (await who.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title, ...extra }).expect(201)).body as Json;
  const session = async (who: Person) => (await who.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as { token: string; myFilesRootId: string };
  const storage = async (who: Person, method: string, path: string, body?: Json) => {
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${(await session(who)).token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return res.status === 204 ? {} : ((await res.json()) as Json);
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    casey = await t.signUp('Casey Reed');
    for (const [person, role] of [[sam, 'admin'], [dana, 'member'], [casey, 'member']] as const) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    }
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: dana.userId }).expect(204);
  });
  afterAll(async () => {
    await t?.close();
  });

  /** Saves a task's file as someone's own editor would, and waits for the list to show it. */
  const rewrite = async (task: Json, change: (text: string) => string) => {
    const node = t.storage.nodes.get(task.nodeId)!;
    const latest = node.versions.at(-1)!;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${node.id}/content?baseVersion=${latest.version}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${(await session(alex)).token}`, 'content-type': 'text/markdown' },
      body: change(latest.content.toString('utf8')),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT version FROM task_index WHERE node_id = $1`, [task.nodeId]);
      return Number(rows[0]?.version) > latest.version ? true : undefined;
    });
  };

  it('shows someone without a name by their email only while they are in the workspace', async () => {
    const quinn = await t.signUp('Quinn Foster');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, quinn.userId]);
    await t.db.query(`UPDATE users SET name = '' WHERE id = $1`, [quinn.userId]);
    const task = await newTask('Book the room', { assignee: `user:${quinn.userId}` });
    const single = async () => (await alex.agent.get(`/v1/tasks/${task.id}?workspaceId=${ws}`).expect(200)).body as Json;
    const listed = async () => (await list(alex)).find((each) => each.id === task.id)!;
    for (const each of [task, await single(), await listed()]) expect(each.assignee).toEqual({ type: 'user', id: quinn.userId, name: quinn.email });
    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, quinn.userId]);
    for (const each of [await single(), await listed()]) expect(each.assignee).toEqual({ type: 'user', id: quinn.userId, name: 'Former member' });
    // Someone from another company, written into the file by hand: no email either.
    const stranger = await t.signUp('Riley Moore');
    await t.db.query(`UPDATE users SET name = '' WHERE id = $1`, [stranger.userId]);
    await rewrite(await single(), (text) => text.replace(`user:${quinn.userId}`, `user:${stranger.userId}`));
    await eventually(async () => ((await listed()).assignee?.id === stranger.userId ? true : undefined));
    expect(JSON.stringify([await single(), await listed()])).not.toContain(stranger.email);
  });

  describe('dueBy', () => {
    const names = async (query: string, who: Person = alex) => (await list(who, query)).map((task) => task.title as string).sort();
    let project: Json;

    beforeAll(async () => {
      project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Leap year' }).expect(201)).body;
      const inProject = { projectId: project.id };
      await newTask('Before', { ...inProject, due: '2028-02-28' });
      await newTask('Leap day', { ...inProject, due: '2028-02-29', assignee: `user:${dana.userId}` });
      await newTask('After', { ...inProject, due: '2028-03-01' });
      await newTask('Long ago', { ...inProject, due: '1999-12-31', status: 'done' });
      await newTask('Someday', inProject);
    });

    it('gives the tasks due on that day or before it, late ones included, and none without a date', async () => {
      const of = (query: string) => names(`?projectId=${project.id}&${query}`);
      expect(await of('dueBy=2028-02-29')).toEqual(['Before', 'Leap day', 'Long ago']);
      expect(await of('dueBy=2028-02-28')).toEqual(['Before', 'Long ago']);
      expect(await of('dueBy=2028-03-01')).toEqual(['After', 'Before', 'Leap day', 'Long ago']);
      expect(await of('dueBy=1999-12-30')).toEqual([]);
      expect(await of('dueBy=9999-12-31')).not.toContain('Someday');
    });

    it('adds to the other filters', async () => {
      const of = (query: string) => names(`?projectId=${project.id}&dueBy=2028-02-29&${query}`);
      expect(await of('status=backlog,todo,in_progress,in_review')).toEqual(['Before', 'Leap day']);
      expect(await of(`assignee=user:${dana.userId}`)).toEqual(['Leap day']);
      expect(await of('assignee=none&status=done')).toEqual(['Long ago']);
      expect(await of('q=leap')).toEqual(['Leap day']);
      // Whoever asks gets their own tasks' folders only.
      expect(await names('?dueBy=2028-02-29', dana)).toEqual(expect.arrayContaining(['Before', 'Leap day']));
      expect(await names('?dueBy=9999-12-31', casey)).toEqual([]);
    });

    it('refuses what is not a day, and never takes one near it', async () => {
      for (const wrong of ['2026-02-29', '2028-02-30', '2026-13-01', '2026-1-5', '20261227', 'tomorrow', '2026-12-27T10:00:00Z', '2026-12-27 10:00', '', "2026-12-27' OR 1=1"]) {
        const refused = await alex.agent.get(`/v1/workspaces/${ws}/tasks`).query({ dueBy: wrong }).expect(400);
        expect(refused.body.error.message).toBe('dueBy must be a date such as 2026-12-04');
      }
      await alex.agent.get(`/v1/workspaces/${ws}/tasks?dueBy=2026-12-04&dueBy=2026-12-05`).expect(400);
    });

    it("goes by the date the board shows: a file that adds a time to it says so, and keeps its last good date", async () => {
      const timed = await newTask('Timed', { projectId: project.id, due: '2028-02-10' });
      await rewrite(timed, (text) => text.replace('due: 2028-02-10', 'due: 2028-05-10 09:30'));
      const shown = (await list(alex, `?projectId=${project.id}`)).find((task) => task.id === timed.id)!;
      expect(shown).toMatchObject({ due: '2028-02-10', unreadFields: ['due'] });
      expect(await names(`?projectId=${project.id}&dueBy=2028-02-15`)).toEqual(['Long ago', 'Timed']);
      // Written by hand with a time from the start, it has no date to go by.
      const never = await newTask('Never dated', { projectId: project.id });
      await t.db.query(`UPDATE task_index SET last_good = NULL WHERE node_id = $1`, [never.nodeId]);
      await rewrite(never, (text) => text.replace('priority:', 'due: 2028-02-10T09:30:00Z\npriority:'));
      expect((await list(alex, `?projectId=${project.id}`)).find((task) => task.id === never.id)).toMatchObject({ due: null });
      expect(await names(`?projectId=${project.id}&dueBy=9999-12-31`)).not.toContain('Never dated');
    });
  });

  describe('reviewer=me', () => {
    it('gives the tasks the caller reviews, with the other filters, and never what they review in a folder they left', async () => {
      const mine = await newTask('Mine to review', { reviewer: 'me', status: 'in_review' });
      const early = await newTask('Mine, not ready', { reviewer: 'me' });
      const hers = await newTask('Hers to review', { reviewer: `user:${dana.userId}`, status: 'in_review' });
      const sold = await newTask('Hers, in Sales', { teamId: sales.id, reviewer: `user:${dana.userId}`, status: 'in_review' });
      await newTask('Nobody reviews', { status: 'in_review' });
      const ids = async (who: Person, query: string) => (await list(who, query)).map((task) => task.id as string).sort();

      expect(await ids(alex, '?reviewer=me')).toEqual([mine.id, early.id].sort());
      expect(await ids(alex, '?reviewer=me&status=in_review')).toEqual([mine.id]);
      expect(await ids(alex, `?reviewer=me&status=in_review&teamId=${sales.id}`)).toEqual([]);
      expect(await ids(dana, '?reviewer=me&status=in_review')).toEqual([hers.id]);
      expect(await ids(sam, '?reviewer=me')).toEqual([]);
      // In Sales, she sees that one too.
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: dana.userId }).expect(204);
      expect(await ids(dana, '?reviewer=me&status=in_review')).toEqual([hers.id, sold.id].sort());
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${sales.id}/members/${dana.userId}`).expect(204);
      expect(await ids(dana, '?reviewer=me&status=in_review')).toEqual([hers.id]);
    });

    it("takes only me, never someone else's reviews", async () => {
      for (const other of [`user:${dana.userId}`, `user:${alex.userId}`, 'none', 'ME', '']) {
        const refused = await alex.agent.get(`/v1/workspaces/${ws}/tasks`).query({ reviewer: other }).expect(400);
        expect(refused.body.error.message).toBe('reviewer must be "me"');
      }
    });
  });

  describe('include=designs', () => {
    const design = async (who: Person, folder: string, name: string) =>
      (await who.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder, name }).expect(201)).body as Json;
    const link = (who: Person, taskId: string, nodeId: string) => who.agent.post(`/v1/tasks/${taskId}/designs?workspaceId=${ws}`).send({ design: nodeId }).expect(201);
    /** The designs of one task on the list, as `who` reads it. */
    const seen = async (who: Person, taskId: string) => (await list(who, '?include=designs')).find((task) => task.id === taskId)?.designs as string[] | undefined;
    /** Waits until each person's list shows these designs (a move or a delete reaches the links with its event). */
    const settles = (taskId: string, expected: Array<[Person, string[]]>) =>
      eventually(async () => {
        for (const [who, designs] of expected) if (JSON.stringify(await seen(who, taskId)) !== JSON.stringify(designs)) return undefined;
        return true;
      });
    const folderIn = (who: Person, parentId: string, name: string) => storage(who, 'POST', '/v1/nodes', { parentId, name, kind: 'folder' });
    const moveTo = async (who: Person, nodeId: string, parentId: string) => {
      const { ticket } = (await who.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId, parentId }).expect(201)).body;
      await storage(who, 'PATCH', `/v1/nodes/${nodeId}`, { parentId, moveTicket: ticket });
    };

    it('adds the designs linked to each task, in the order they were linked and four at most, only when asked', async () => {
      const task = await newTask('Draft the launch posts');
      const plain = await newTask('Book the venue');
      const made: Json[] = [];
      for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) made.push(await design(alex, '/Marketing', `Launch ${name}`));
      // Linked in another order than they were made: the order of linking counts.
      const linked = [made[2]!, made[0]!, made[4]!, made[1]!, made[3]!];
      for (const each of linked) await link(alex, task.id, each.nodeId);

      const without = await list(alex);
      expect(without.length).toBeGreaterThan(1);
      for (const each of without) expect(each).not.toHaveProperty('designs');
      const withDesigns = await list(alex, '?include=designs');
      expect(withDesigns.find((each) => each.id === task.id)!.designs).toEqual(linked.slice(0, 4).map((each) => each.nodeId));
      expect(withDesigns.find((each) => each.id === plain.id)!.designs).toEqual([]);
      // Nothing else in the answer changes, and it goes with the other filters.
      expect(withDesigns.map(({ designs: _designs, ...rest }) => rest)).toEqual(without);
      expect((await list(alex, `?include=designs&teamId=${marketing.id}&q=launch%20posts`)).map((each) => [each.id, each.designs.length])).toEqual([[task.id, 4]]);
      // One unlinked, the next one takes its place.
      await alex.agent.delete(`/v1/tasks/${task.id}/designs/${linked[0]!.nodeId}?workspaceId=${ws}`).expect(200);
      expect(await seen(alex, task.id)).toEqual(linked.slice(1).map((each) => each.nodeId));
    });

    it('refuses a name it does not know, and takes none at all as nothing asked', async () => {
      const refused = await alex.agent.get(`/v1/workspaces/${ws}/tasks?include=comments`).expect(400);
      expect(refused.body.error.message).toMatch(/include takes .*designs/);
      await alex.agent.get(`/v1/workspaces/${ws}/tasks?include=designs,comments`).expect(400);
      await alex.agent.get(`/v1/workspaces/${ws}/tasks?include=designs&include=designs`).expect(400);
      expect((await list(alex, '?include='))[0]).not.toHaveProperty('designs');
      expect((await list(alex, '?include=%20designs%20,'))[0]).toHaveProperty('designs');
    });

    it("leaves out what a member of one folder can't open, without a count or a gap", async () => {
      const task = await newTask('Price the bundle');
      const theirs = await design(alex, '/Sales', 'Price sheet');
      const ours = await design(alex, '/Marketing', 'Bundle poster');
      await link(alex, task.id, theirs.nodeId);
      await link(alex, task.id, ours.nodeId);
      expect(await seen(alex, task.id)).toEqual([theirs.nodeId, ours.nodeId]);
      expect(await seen(sam, task.id)).toEqual([theirs.nodeId, ours.nodeId]);
      expect(await seen(dana, task.id)).toEqual([ours.nodeId]);
      expect(JSON.stringify(await list(dana, '?include=designs'))).not.toContain(theirs.nodeId);
      // Casey reads General only: not the task, so not its designs.
      expect(await seen(casey, task.id)).toBeUndefined();
      // In Sales from now on, she opens both.
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: dana.userId }).expect(204);
      expect(await seen(dana, task.id)).toEqual([theirs.nodeId, ours.nodeId]);
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${sales.id}/members/${dana.userId}`).expect(204);
      expect(await seen(dana, task.id)).toEqual([ours.nodeId]);
    });

    it("never shows an owner or an admin a design in someone's Private, only its person", async () => {
      const task = await newTask('Try a new logo');
      const { myFilesRootId } = await session(dana);
      const sketch = await design(dana, t.storage.pathOf(t.storage.nodes.get(myFilesRootId)!), 'Logo sketch');
      await link(dana, task.id, sketch.nodeId);
      expect(await seen(dana, task.id)).toEqual([sketch.nodeId]);
      for (const other of [alex, sam]) {
        expect(await seen(other, task.id)).toEqual([]);
        expect(JSON.stringify(await list(other, '?include=designs'))).not.toContain(sketch.nodeId);
      }
      // Her Private is open to her signed in, never to a key of hers.
      const { key } = (await dana.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body;
      const asKey = (await t.browser().get(`/v1/workspaces/${ws}/tasks?include=designs`).set('Authorization', `Bearer ${key}`).expect(200)).body as Json[];
      expect(asKey.find((each) => each.id === task.id)!.designs).toEqual([]);
    });

    it('follows a design that moves, on its own or with the folder it is in, into and out of a Private', async () => {
      const task = await newTask('Rework the banner');
      const banner = await design(alex, '/Marketing', 'Banner');
      const box = await folderIn(dana, marketing.rootId, 'Drafts');
      const inBox = await design(dana, '/Marketing/Drafts', 'Banner draft');
      await link(dana, task.id, banner.nodeId);
      await link(dana, task.id, inBox.nodeId);
      const both = [banner.nodeId, inBox.nodeId];
      await settles(task.id, [[alex, both], [dana, both]]);

      const { myFilesRootId } = await session(dana);
      // The design alone, then the folder that holds the other one: only one event names it, not the design.
      await moveTo(dana, banner.nodeId, myFilesRootId);
      await settles(task.id, [[alex, [inBox.nodeId]], [sam, [inBox.nodeId]], [dana, both]]);
      await moveTo(dana, box.id, myFilesRootId);
      await settles(task.id, [[alex, []], [sam, []], [dana, both]]);
      expect(JSON.stringify(await list(alex, '?include=designs'))).not.toContain(inBox.nodeId);

      // Back in a team folder, whoever opens that folder sees it again.
      await moveTo(dana, box.id, marketing.rootId);
      await settles(task.id, [[alex, [inBox.nodeId]], [dana, both]]);
      // Into a folder Dana doesn't open.
      await moveTo(alex, box.id, sales.rootId);
      await settles(task.id, [[alex, [inBox.nodeId]], [dana, [banner.nodeId]]]);
    });

    it('drops a design that is deleted, on its own or with its folder', async () => {
      const task = await newTask('Print the flyers');
      const flyer = await design(alex, '/Marketing', 'Flyer');
      const box = await folderIn(alex, marketing.rootId, 'Print');
      const inBox = await design(alex, '/Marketing/Print', 'Flyer back');
      await link(alex, task.id, flyer.nodeId);
      await link(alex, task.id, inBox.nodeId);
      expect(await seen(alex, task.id)).toEqual([flyer.nodeId, inBox.nodeId]);
      await storage(alex, 'DELETE', `/v1/nodes/${flyer.nodeId}`);
      await settles(task.id, [[alex, [inBox.nodeId]]]);
      await storage(alex, 'DELETE', `/v1/nodes/${box.id}`);
      await settles(task.id, [[alex, []]]);
    });

    it("gives a file that only copies a task's ID none of its designs", async () => {
      const task = await newTask('Cut the trailer');
      const poster = await design(alex, '/Marketing', 'Trailer poster');
      await link(alex, task.id, poster.nodeId);
      const file = [...t.storage.nodes.values()].find((node) => node.id === task.nodeId)!;
      const text = file.versions.at(-1)!.content.toString('utf8');
      const folder = await folderIn(alex, (await folderIn(alex, sales.rootId, 'Copies')).id, 'Tasks');
      const copied = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${folder.id}&name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${(await session(alex)).token}`, 'content-type': 'text/markdown' },
        body: text,
      });
      const copy = ((await copied.json()) as Json).node as Json;
      const row = await eventually(async () => (await list(alex, `?include=designs&teamId=${sales.id}`)).find((each) => each.nodeId === copy.id));
      expect(row).toMatchObject({ id: task.id, designs: [] });
      expect((await list(alex, `?include=designs&teamId=${marketing.id}`)).find((each) => each.nodeId === task.nodeId)!.designs).toEqual([poster.nodeId]);
    });
  });
});
