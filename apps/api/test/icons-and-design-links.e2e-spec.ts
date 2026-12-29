// Icons for anything and task design links (contracts/icons-and-design-links.md): where an icon is
// saved (a task file, project.md, design.json, the team, else item_icons), uploads kept outside the
// files, people only; links by task ID and design node id that follow renames and go on delete;
// and the MCP tools' part.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/** A 1×1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('icons and design links (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  let marketing: Json;
  let sales: Json;
  let project: Json;
  let client: Client;
  let key: string;

  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);
  const textAt = (path: string) => nodeAt(path)?.versions.at(-1)?.content.toString('utf8');
  const icons = async (who: Person = alex) =>
    new Map(((await who.agent.get(`/v1/workspaces/${ws}/icons`).expect(200)).body.icons as Json[]).map((row) => [row.nodeId as string, row.icon as string]));

  /** Calls the storage service as Alex, the way her desktop app or editor would. */
  async function storage(method: string, path: string, body?: Json) {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return res.status === 204 ? {} : ((await res.json()) as Json);
  }
  async function file(parentPath: string, name: string, text: string) {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const parent = nodeAt(parentPath)!;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${parent.id}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      body: text,
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return ((await res.json()) as Json).node as Json;
  }
  const call = async (name: string, args: Json) => (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: dana.userId }).expect(204);
    project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Holiday drop' }).expect(201)).body;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    await allowKeyWrites(alex.agent, ws);
    client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  });
  afterAll(async () => {
    await client?.close();
    await t?.close();
  });

  describe('teamspace icons', () => {
    it('any member of the team sets one, shown on the team and in the icons list; agents and keys never', async () => {
      const set = (await dana.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ customIcon: '📣' }).expect(200)).body;
      expect(set).toMatchObject({ id: marketing.id, customIcon: '📣', name: 'Marketing' });
      const listed = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
      expect(listed.find((team) => team.id === marketing.id)).toMatchObject({ customIcon: '📣' });
      expect(listed.find((team) => team.id === sales.id)).toMatchObject({ customIcon: null });
      expect((await icons(dana)).get(marketing.rootId)).toBe('📣');
      // Dana isn't in Sales: she can't open it, so she can't change it; nor its other settings.
      await dana.agent.patch(`/v1/workspaces/${ws}/teams/${sales.id}`).send({ customIcon: '💼' }).expect(403);
      await dana.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ customIcon: '💼', color: 'red' }).expect(403);
      // A key never sets one.
      await t.browser().patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).set('Authorization', `Bearer ${key}`).send({ customIcon: '💼' }).expect(403);
      // Only icons this server knows.
      await alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ customIcon: 'icon:spaceship:red' }).expect(400);
      // The team folder's root node is the teamspace too; renaming the team keeps it.
      expect((await alex.agent.put(`/v1/workspaces/${ws}/icons/${sales.rootId}`).send({ icon: 'icon:chart:teal' }).expect(200)).body).toMatchObject({ savedIn: 'team', icon: 'icon:chart:teal' });
      await alex.agent.patch(`/v1/workspaces/${ws}/teams/${sales.id}`).send({ name: 'Revenue' }).expect(200);
      expect(((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.id === sales.id)).toMatchObject({ name: 'Revenue', customIcon: 'icon:chart:teal' });
      await alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ customIcon: null }).expect(200);
      expect((await icons()).has(marketing.rootId)).toBe(false);
    });
  });

  describe('item icons', () => {
    it("saves a task's icon in its front matter, a project's in project.md and shows them in lists", async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: project.id, title: 'Gift guide email' }).expect(201)).body;
      expect(task.icon).toBeNull();
      const saved = (await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: '💌' }).expect(200)).body;
      expect(saved).toEqual({ nodeId: task.nodeId, icon: '💌', savedIn: 'task' });
      expect(textAt(task.path)).toContain('icon: 💌\n');
      const listed = ((await alex.agent.get(`/v1/workspaces/${ws}/tasks?teamId=${marketing.id}`).expect(200)).body as Json[]).find((row) => row.id === task.id);
      expect(listed).toMatchObject({ icon: '💌' });
      expect((await alex.agent.get(`/v1/tasks/${task.id}?workspaceId=${ws}`).expect(200)).body).toMatchObject({ icon: '💌' });

      expect((await alex.agent.put(`/v1/workspaces/${ws}/icons/${project.nodeId}`).send({ icon: 'icon:leaf:teal' }).expect(200)).body.savedIn).toBe('project');
      expect(textAt(`${project.path}/project.md`)).toContain('icon: icon:leaf:teal\n');
      expect((await alex.agent.get(`/v1/projects/${project.id}`).expect(200)).body).toMatchObject({ icon: 'icon:leaf:teal' });
      const all = await icons(dana);
      expect(all.get(task.nodeId)).toBe('💌');
      expect(all.get(project.nodeId)).toBe('icon:leaf:teal');

      // Clearing removes the line.
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: null }).expect(200);
      expect(textAt(task.path)).not.toContain('icon:');
    });

    it("saves a design's icon in design.json, and keeps a copy for lists", async () => {
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: project.path, name: 'Gift tags' }).expect(201)).body;
      expect((await alex.agent.put(`/v1/workspaces/${ws}/icons/${made.nodeId}`).send({ icon: '🎄' }).expect(200)).body.savedIn).toBe('design');
      expect(JSON.parse(textAt(`${made.path}/design.json`)!)).toMatchObject({ icon: '🎄' });
      expect((await icons()).get(made.nodeId)).toBe('🎄');
    });

    it('keeps uploads outside the files, PNG, JPEG and GIF only, and uses them on any folder', async () => {
      const before = t.storage.nodes.size;
      const upload = (await alex.agent.post(`/v1/workspaces/${ws}/icons/uploads`).send({ mediaType: 'image/png', data: PNG }).expect(201)).body;
      expect(upload).toMatchObject({ mediaType: 'image/png', createdBy: { userId: alex.userId, name: 'Alex Morgan' } });
      expect(upload.url).toBe(`http://api.otterflo.test/v1/workspaces/${ws}/icons/uploads/${upload.id}`);
      // Never a file: storage saw nothing.
      expect(t.storage.nodes.size).toBe(before);
      const image = await dana.agent.get(`/v1/workspaces/${ws}/icons/uploads/${upload.id}`).expect(200);
      expect(image.headers['content-type']).toBe('image/png');
      expect(image.headers['content-security-policy']).toMatch(/sandbox/);
      expect(Buffer.from(image.body).toString('base64')).toBe(PNG);
      expect(((await dana.agent.get(`/v1/workspaces/${ws}/icons/uploads`).expect(200)).body.uploads as Json[]).map((u) => u.id)).toEqual([upload.id]);

      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
      await alex.agent.post(`/v1/workspaces/${ws}/icons/uploads`).send({ mediaType: 'image/svg+xml', data: svg }).expect(400);
      await alex.agent.post(`/v1/workspaces/${ws}/icons/uploads`).send({ mediaType: 'image/png', data: svg }).expect(400);
      await t.browser().post(`/v1/workspaces/${ws}/icons/uploads`).set('Authorization', `Bearer ${key}`).send({ mediaType: 'image/png', data: PNG }).expect(403);

      // A plain folder keeps its icon in item_icons, by node id.
      const folder = await storage('POST', '/v1/nodes', { parentId: nodeAt('/Marketing')!.id, name: 'Briefs', kind: 'folder' });
      const set = (await alex.agent.put(`/v1/workspaces/${ws}/icons/${folder.id}`).send({ icon: `upload:${upload.id}` }).expect(200)).body;
      expect(set).toMatchObject({ savedIn: 'table', icon: `upload:${upload.id}` });
      expect((await icons(dana)).get(folder.id)).toBe(`upload:${upload.id}`);
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${folder.id}`).send({ icon: 'upload:00000000-0000-4000-8000-000000000000' }).expect(400);
    });

    it('follows renames and moves, and goes with a delete', async () => {
      const outer = await storage('POST', '/v1/nodes', { parentId: nodeAt('/Marketing')!.id, name: 'Archive', kind: 'folder' });
      const inner = await storage('POST', '/v1/nodes', { parentId: outer.id, name: 'Notes', kind: 'folder' });
      const plan = await file('/Marketing/Archive/Notes', 'plan.md', '# Plan');
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${plan.id}`).send({ icon: '🗓️' }).expect(200);
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${inner.id}`).send({ icon: '📦' }).expect(200);
      const pathOf = async (nodeId: string) => (await t.db.query(`SELECT path FROM item_icons WHERE workspace_id = $1 AND node_id = $2`, [ws, nodeId])).rows[0]?.path;

      await storage('PATCH', `/v1/nodes/${outer.id}`, { name: 'Old work' });
      await eventually(async () => ((await pathOf(plan.id)) === '/Marketing/Old work/Notes/plan.md' ? true : undefined));
      expect(await pathOf(inner.id)).toBe('/Marketing/Old work/Notes');
      expect((await icons()).get(plan.id)).toBe('🗓️');

      await storage('DELETE', `/v1/nodes/${outer.id}`);
      await eventually(async () => ((await pathOf(plan.id)) === undefined && (await pathOf(inner.id)) === undefined ? true : undefined));
    });

    it("lists no icon of what went into someone's Private with its folder, but to them", async () => {
      const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
      const box = await storage('POST', '/v1/nodes', { parentId: nodeAt('/Marketing')!.id, name: 'Ideas', kind: 'folder' });
      const stays = await file('/Marketing', 'ideas.md', '# Ideas');
      const goes = await file('/Marketing/Ideas', 'names.md', '# Names');
      for (const node of [stays, goes]) await alex.agent.put(`/v1/workspaces/${ws}/icons/${node.id}`).send({ icon: '💡' }).expect(200);
      expect((await icons(dana)).get(goes.id)).toBe('💡');
      const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: box.id, parentId: token.myFilesRootId }).expect(201)).body;
      await storage('PATCH', `/v1/nodes/${box.id}`, { parentId: token.myFilesRootId, moveTicket: ticket });
      await eventually(async () => ((await icons(dana)).has(goes.id) ? undefined : true));
      expect((await icons(dana)).get(stays.id)).toBe('💡');
    });

    it("keeps the icon line when an agent's write_file changes or adds one, and says so", async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Holiday copy' }).expect(201)).body;
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: '🎄' }).expect(200);
      const rewritten = textAt(task.path)!.replace('icon: 🎄', 'icon: 🔥').replace('status: todo', 'status: in_progress');
      const saved = json(await call('write_file', { path: task.path, content: rewritten }));
      expect(saved.note).toMatch(/Icons are set by people/);
      expect(textAt(task.path)).toContain('icon: 🎄\n');
      expect(textAt(task.path)).toContain('status: in_progress\n');
      // A new task file written by an agent doesn't bring one (in the team's Tasks folder, where the task above is).
      const path = `${task.path.slice(0, task.path.lastIndexOf('/'))}/MKT-900 By an agent.md`;
      json(await call('write_file', { path, content: '---\nid: MKT-900\ntitle: By an agent\nicon: icon:star:red\n---\n' }));
      expect(textAt(path)).toBe('---\nid: MKT-900\ntitle: By an agent\n---\n');
    });

    it('refuses keys, people who cannot change the item, and values that are not icons', async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Price sheet' }).expect(201)).body;
      await t.browser().put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).set('Authorization', `Bearer ${key}`).send({ icon: '💼' }).expect(403);
      // Dana can't see Sales.
      await dana.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: '💼' }).expect(404);
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: 'hello' }).expect(400);
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({}).expect(400);
      // And Dana's list never names it.
      await alex.agent.put(`/v1/workspaces/${ws}/icons/${task.nodeId}`).send({ icon: '💼' }).expect(200);
      expect((await icons(dana)).has(task.nodeId)).toBe(false);
      expect((await icons()).get(task.nodeId)).toBe('💼');
    });
  });

  describe('task design links', () => {
    let task: Json;
    let carousel: Json;
    let frames: Json;
    const designsOf = async (id: string, who: Person = alex) => (await who.agent.get(`/v1/tasks/${id}/designs?workspaceId=${ws}`).expect(200)).body.designs as Json[];
    const tasksOf = async (nodeId: string, who: Person = alex) => (await who.agent.get(`/v1/workspaces/${ws}/designs/${nodeId}/tasks`).expect(200)).body.tasks as Json[];

    beforeAll(async () => {
      task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: project.id, title: 'Draft holiday captions' }).expect(201)).body;
      carousel = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: project.path, name: 'Carousel' }).expect(201)).body;
      frames = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: project.path, name: 'Story frames' }).expect(201)).body;
    });

    it('links designs by path or id, both ways, once each', async () => {
      const linked = (await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: carousel.path }).expect(201)).body.designs;
      expect(linked).toEqual([{ nodeId: carousel.nodeId, path: carousel.path, name: 'Carousel', kind: 'link' }]);
      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: frames.nodeId }).expect(201);
      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: carousel.nodeId }).expect(201);
      expect((await designsOf(task.id)).map((d) => d.name)).toEqual(['Carousel', 'Story frames']);
      expect(await tasksOf(carousel.nodeId, dana)).toEqual([{ id: task.id, title: 'Draft holiday captions', status: 'todo', nodeId: task.nodeId, path: task.path, icon: null }]);

      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: project.path }).expect(400);
      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: `${project.path}/Nowhere` }).expect(404);
    });

    it('keeps links when a design is renamed or moved, and when the task is renamed', async () => {
      await storage('PATCH', `/v1/nodes/${carousel.nodeId}`, { name: 'Holiday carousel' });
      await alex.agent.patch(`/v1/tasks/${task.id}?workspaceId=${ws}`).send({ title: 'Draft the holiday captions' }).expect(200);
      expect((await designsOf(task.id)).map((d) => d.path)).toEqual([`${project.path}/Holiday carousel`, frames.path]);
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT design_path FROM task_design_links WHERE design_node_id = $1`, [carousel.nodeId]);
        return rows[0]?.design_path === `${project.path}/Holiday carousel` ? true : undefined;
      });
      expect((await tasksOf(carousel.nodeId))[0]).toMatchObject({ id: task.id, title: 'Draft the holiday captions' });
    });

    it('makes a new design at the root of the project folder, linked', async () => {
      const made = (await alex.agent.post(`/v1/tasks/${task.id}/designs/new?workspaceId=${ws}`).send({ name: 'Gift guide header' }).expect(201)).body;
      expect(made.design).toMatchObject({ path: `${project.path}/Gift guide header`, name: 'Gift guide header', kind: 'link' });
      expect(textAt(`${project.path}/Gift guide header/design.json`)).toBeDefined();
      expect(made.designs.map((d: Json) => d.name)).toEqual(['Holiday carousel', 'Story frames', 'Gift guide header']);
      // Without a project, at the root of the team folder.
      const loose = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Brand sheet' }).expect(201)).body;
      const sheet = (await alex.agent.post(`/v1/tasks/${loose.id}/designs/new?workspaceId=${ws}`).send({ name: 'Brand sheet' }).expect(201)).body;
      expect(sheet.design.path).toBe('/Marketing/Brand sheet');
    });

    it("counts the front matter's design as a link, and unlinking it clears that line", async () => {
      const request = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Review frames', design: frames.path }).expect(201)).body;
      expect(await designsOf(request.id)).toEqual([{ nodeId: frames.nodeId, path: frames.path, name: 'Story frames', kind: 'request' }]);
      expect((await tasksOf(frames.nodeId)).map((row) => row.id).sort()).toEqual([task.id, request.id].sort());
      await alex.agent.delete(`/v1/tasks/${request.id}/designs/${frames.nodeId}?workspaceId=${ws}`).expect(200);
      expect(textAt(request.path)).not.toContain('design:');
      expect(await designsOf(request.id)).toEqual([]);
    });

    it('works for agents through get_task, update_task and design_get_info', async () => {
      const got = json(await call('get_task', { id: task.id }));
      expect(got.designs).toEqual([`${project.path}/Holiday carousel`, frames.path, `${project.path}/Gift guide header`]);
      json(await call('update_task', { id: task.id, unlinkDesigns: [frames.path] }));
      expect(json(await call('get_task', { id: task.id })).designs).not.toContain(frames.path);
      const failed = await call('update_task', { id: task.id, linkDesigns: [frames.path, `${project.path}/Nowhere`] });
      expect(failed.isError).toBe(true);
      expect((await designsOf(task.id)).map((d) => d.path)).not.toContain(frames.path);
      json(await call('update_task', { id: task.id, linkDesigns: [frames.path] }));
      const info = json(await call('design_get_info', { path: frames.path }));
      expect(info.tasks).toEqual([{ id: task.id, title: 'Draft the holiday captions', status: 'todo' }]);
    });

    it('drops links when a design is deleted, and when the task is deleted', async () => {
      await storage('DELETE', `/v1/nodes/${frames.nodeId}`);
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT 1 FROM task_design_links WHERE design_node_id = $1`, [frames.nodeId]);
        return rows.length ? undefined : true;
      });
      expect((await designsOf(task.id)).map((d) => d.name)).toEqual(['Holiday carousel', 'Gift guide header']);
      await storage('DELETE', `/v1/nodes/${task.nodeId}`);
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT 1 FROM task_design_links WHERE workspace_id = $1 AND task_id = $2`, [ws, task.id]);
        return rows.length ? undefined : true;
      });
    });
  });

  // Lead review: linked designs reach only readers who can open them, people and agents alike,
  // and never as a count; an agent's answers name only what its step's readers can open.
  describe('who sees linked designs', () => {
    const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
    let sam: Person & { key: string };
    let danaKey: string;
    let mine: Json;
    let theirs: Json;
    let task: Json;
    let salesTask: Json;
    const designsOf = async (id: string, who: Person) => (await who.agent.get(`/v1/tasks/${id}/designs?workspaceId=${ws}`).expect(200)).body.designs as Json[];

    beforeAll(async () => {
      const signed = await t.signUp('Sam Taylor');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, signed.userId]);
      sam = { ...signed, key: (await signed.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
      danaKey = (await dana.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key;
      // A Marketing task linked to a Marketing design and to one in Sales (renamed Revenue above).
      mine = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: project.path, name: 'Launch posters' }).expect(201)).body;
      theirs = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Revenue', name: 'Pricing one-pager' }).expect(201)).body;
      task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the launch' }).expect(201)).body;
      salesTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Quote the launch' }).expect(201)).body;
      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: mine.path }).expect(201);
      await alex.agent.post(`/v1/tasks/${task.id}/designs?workspaceId=${ws}`).send({ design: theirs.path }).expect(201);
      await alex.agent.post(`/v1/tasks/${salesTask.id}/designs?workspaceId=${ws}`).send({ design: mine.path }).expect(201);
    });

    it('shows an owner every linked design they can open', async () => {
      expect((await designsOf(task.id, alex)).map((d) => d.path)).toEqual([mine.path, theirs.path]);
      expect((await alex.agent.get(`/v1/workspaces/${ws}/designs/${mine.nodeId}/tasks`).expect(200)).body.tasks.map((row: Json) => row.id).sort()).toEqual(
        [task.id, salesTask.id].sort(),
      );
    });

    it("leaves out, without a count, what a member of another team can't open, and never unlinks it for them", async () => {
      const seen = await designsOf(task.id, dana);
      expect(seen).toEqual([{ nodeId: mine.nodeId, path: mine.path, name: 'Launch posters', kind: 'link' }]);
      expect(JSON.stringify(seen)).not.toContain('Pricing');
      // The Sales design isn't hers to open, nor its tasks; Marketing's design lists only Marketing's task for her.
      await dana.agent.get(`/v1/workspaces/${ws}/designs/${theirs.nodeId}/tasks`).expect(404);
      expect((await dana.agent.get(`/v1/workspaces/${ws}/designs/${mine.nodeId}/tasks`).expect(200)).body.tasks.map((row: Json) => row.id)).toEqual([task.id]);
      // Unlinking a design she can't see does nothing.
      await dana.agent.delete(`/v1/tasks/${task.id}/designs/${theirs.nodeId}?workspaceId=${ws}`).expect(200);
      expect((await designsOf(task.id, alex)).map((d) => d.path)).toEqual([mine.path, theirs.path]);
      // Her agent sees what she does.
      const danaClient = new Client({ name: 'claude-code', version: '2.1.0' });
      await danaClient.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${danaKey}` } } }));
      try {
        const got = json((await danaClient.callTool({ name: 'get_task', arguments: { id: task.id } })) as ToolResult);
        expect(got.designs).toEqual([mine.path]);
        expect(JSON.stringify(got)).not.toContain('Pricing');
      } finally {
        await danaClient.close();
      }
    });

    it("tells an agent only of designs and tasks in the step's own team folder, so a shared chat's readers can open what it names", async () => {
      // Alex opens Sales too, but get_task works in Marketing: a Sales design isn't named there.
      const got = json(await call('get_task', { id: task.id }));
      expect(got.designs).toEqual([mine.path]);
      const info = json(await call('design_get_info', { path: mine.path }));
      expect(info.tasks.map((row: Json) => row.id)).toEqual([task.id]);

      // In a chat Alex shares, the get_task step is hidden from Sam (General only), who can't open Marketing.
      const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch' }).expect(201)).body;
      await alex.agent
        .put(`/v1/chats/${chat.id}/members`)
        .send({ people: [{ userId: sam.userId, access: 'view' }, { userId: dana.userId, access: 'view' }] })
        .expect(200);
      const runId = (await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'What is the launch plan?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const emit = (type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
      await emit('run.started', {});
      await emit('step.started', { stepId: 'g1', tool: { name: 'get_task', server: 'otterflo' }, title: `Read ${task.id}`, input: { id: task.id } });
      await emit('step.finished', { stepId: 'g1', status: 'ok', summary: 'Launch posters' });
      await emit('message.completed', { text: 'It links Launch posters.' });
      await emit('run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
      await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
      const contents = async (person: Person) => ((await person.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[]).map((m) => [m.content, m.hidden ?? false]);
      expect(await contents(sam)).toEqual([
        ['What is the launch plan?', false],
        ['', true],
      ]);
      expect(await contents(dana)).toEqual([
        ['What is the launch plan?', false],
        ['It links Launch posters.', false],
      ]);
    });
  });
});
