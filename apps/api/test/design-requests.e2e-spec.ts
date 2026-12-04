// Design requests (contracts/design.md, "Design requests"; contracts/tasks-api.md): the task keys
// `reviewer` and `design` through REST, MCP and the files themselves, read forgivingly; and the
// design checks endpoint, the task page's "Before you approve" rows.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

process.env.AGENTS_SERVICE_TOKEN = 'e2e-agents-service-token';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const DESIGN = '/Marketing/Spring launch/social-posts.design';

describe('design requests (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  let marketing: Json;
  let client: Client;

  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);
  const textAt = (path: string) => nodeAt(path)?.versions.at(-1)?.content.toString('utf8');
  const task = async (id: string) => (await alex.agent.get(`/v1/tasks/${id}?workspaceId=${ws}`).expect(200)).body as Json;
  const listed = async (id: string) => ((await alex.agent.get(`/v1/workspaces/${ws}/tasks?teamId=${marketing.id}`).expect(200)).body as Json[]).find((item) => item.id === id)!;

  /** Calls the storage service as Alex, the way her desktop app or editor would. */
  async function storage(method: string, path: string, body?: string | Json) {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': typeof body === 'string' ? 'text/markdown' : 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json()) as Json;
  }
  /** Saves a new version by hand, and waits for the index to read it. */
  async function saveByHand(path: string, text: string) {
    const node = nodeAt(path)!;
    const saved = await storage('PUT', `/v1/nodes/${node.id}/content?baseVersion=${node.versions.at(-1)!.version}`, text);
    const version = saved.version.version as number;
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT version FROM task_index WHERE node_id = $1`, [node.id]);
      return rows[0]?.version === version ? true : undefined;
    });
    return version;
  }
  const call = async (name: string, args: Json) => (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Software')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: dana.userId }).expect(204);
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    // A key follows its person's rules, under which writes ask: Alex allows them here.
    await allowKeyWrites(alex.agent, ws);
    client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  });
  afterAll(async () => {
    await client?.close();
    await t?.close();
  });

  describe('the task keys reviewer and design', () => {
    let id: string;
    let path: string;

    it('round-trips them through REST, the file and the board', async () => {
      const created = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/tasks`)
          .send({ teamId: marketing.id, title: 'Spring launch social posts', labels: ['design'], reviewer: 'me', design: DESIGN })
          .expect(201)
      ).body;
      id = created.id;
      path = created.path;
      expect(created).toMatchObject({ reviewer: { type: 'user', id: alex.userId, name: 'Alex Morgan' }, design: DESIGN, unreadFields: [], error: null });
      expect(textAt(path)).toBe(
        `---\nid: ${id}\ntitle: Spring launch social posts\nstatus: todo\npriority: none\nreviewer: user:${alex.userId}\nlabels: [design]\ndesign: ${DESIGN}\nrank: a0\n---\n`,
      );
      expect(await listed(id)).toMatchObject({ reviewer: { type: 'user', id: alex.userId, name: 'Alex Morgan' }, design: DESIGN });
      expect(await task(id)).toMatchObject({ reviewer: { id: alex.userId }, design: DESIGN });

      // Changing them edits only their lines; null clears them.
      const changed = (await alex.agent.patch(`/v1/tasks/${id}?workspaceId=${ws}`).send({ reviewer: `user:${dana.userId}`, design: '/Marketing/Spring launch/ads.design' }).expect(200)).body;
      expect(changed).toMatchObject({ reviewer: { type: 'user', id: dana.userId, name: 'Dana Brooks' }, design: '/Marketing/Spring launch/ads.design' });
      expect(textAt(path)).toContain(`reviewer: user:${dana.userId}\n`);
      expect(textAt(path)).toContain('design: /Marketing/Spring launch/ads.design\n');
      // The activity says what changed, with people's names.
      const activity = (await alex.agent.get(`/v1/tasks/${id}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
      expect(activity.at(-1)!.changes).toEqual([
        { field: 'reviewer', from: { type: 'user', id: alex.userId, name: 'Alex Morgan' }, to: { type: 'user', id: dana.userId, name: 'Dana Brooks' } },
        { field: 'design', from: DESIGN, to: '/Marketing/Spring launch/ads.design' },
      ]);
      const cleared = (await alex.agent.patch(`/v1/tasks/${id}?workspaceId=${ws}`).send({ reviewer: null, design: null }).expect(200)).body;
      expect(cleared).toMatchObject({ reviewer: null, design: null });
      expect(textAt(path)).not.toMatch(/reviewer:|design:/);
      expect(await listed(id)).toMatchObject({ reviewer: null, design: null });
      await alex.agent.patch(`/v1/tasks/${id}?workspaceId=${ws}`).send({ reviewer: 'me', design: DESIGN }).expect(200);
    });

    it('refuses a reviewer who is not a person in the workspace, and a design that is not a folder path below a team folder', async () => {
      const stranger = await t.signUp('Peyton Mills');
      const body = { teamId: marketing.id, title: 'x' };
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ ...body, reviewer: 'agent:claude-code' }).expect(400);
      expect((await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ ...body, reviewer: `user:${stranger.userId}` }).expect(400)).body.error.message).toMatch(/not a member/);
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ ...body, design: '/Marketing' }).expect(400);
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ ...body, design: 'social-posts.design' }).expect(400);
      await alex.agent.patch(`/v1/tasks/${id}?workspaceId=${ws}`).send({ design: '/Marketing/../x.design' }).expect(400);
      expect(await listed(id)).toMatchObject({ reviewer: { id: alex.userId }, design: DESIGN });
    });

    it('reads a bad value as unread, from the last good read, without breaking the file', async () => {
      const text = textAt(path)!.replace(`reviewer: user:${alex.userId}`, 'reviewer: alex').replace(`design: ${DESIGN}`, 'design: the spring posts');
      await saveByHand(path, text);
      const shown = await listed(id);
      expect(shown).toMatchObject({ title: 'Spring launch social posts', status: 'todo', reviewer: { id: alex.userId }, design: DESIGN, unreadFields: ['design', 'reviewer'] });
      expect(shown.error).toMatch(/the reviewer "alex"/);
      expect(shown.error).toMatch(/"the spring posts" isn't the path of a design/);
      // Slips people make in paths are forgiven.
      await saveByHand(path, textAt(path)!.replace('reviewer: alex', `reviewer: user:${dana.userId}`).replace('design: the spring posts', 'design: Marketing/Spring launch//social-posts.design/'));
      expect(await listed(id)).toMatchObject({ reviewer: { id: dana.userId }, design: DESIGN, unreadFields: [], error: null });
      // The check reads them as the index would.
      const checked = (await alex.agent.post(`/v1/workspaces/${ws}/tasks/check`).send({ path, text: textAt(path) }).expect(200)).body;
      expect(checked.fields).toMatchObject({ reviewer: `user:${dana.userId}`, design: DESIGN });
    });

    it('takes them in create_task and update_task over MCP', async () => {
      const made = json(await call('create_task', { team: 'Marketing', title: 'Ad set for the launch', reviewer: `user:${dana.userId}`, design: '/Marketing/ads.design' }));
      expect(made).toMatchObject({ reviewer: { id: `user:${dana.userId}`, name: 'Dana Brooks' }, design: '/Marketing/ads.design' });
      expect((await task(made.id)).reviewer).toEqual({ type: 'user', id: dana.userId, name: 'Dana Brooks' });
      const updated = json(await call('update_task', { id: made.id, reviewer: null, design: '/Marketing/Spring launch/ads.design' }));
      expect(updated.reviewer).toBeUndefined();
      expect(updated.design).toBe('/Marketing/Spring launch/ads.design');
      // A design made since 2026-12-03 is a plain folder (contracts/design.md, "Marked by design.json").
      expect(json(await call('update_task', { id: made.id, design: '/Marketing/Spring launch/Ad set' })).design).toBe('/Marketing/Spring launch/Ad set');
      const refused = await call('update_task', { id: made.id, reviewer: 'agent:claude-code' });
      expect(refused.isError).toBe(true);
      expect((await call('update_task', { id: made.id, design: '/Marketing/../ads' })).isError).toBe(true);
    });
  });

  describe('the checks before approving', () => {
    let designId: string;
    const folder = async (parentId: string, name: string) => (await storage('POST', '/v1/nodes', { parentId, name, kind: 'folder' })) as Json;
    const file = async (parentId: string, name: string, text: string) =>
      ((await storage('POST', `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, text)) as Json).node as Json;
    const checks = (person: Person, nodeId: string, status = 200) => person.agent.get(`/v1/workspaces/${ws}/designs/${nodeId}/checks`).expect(status);

    beforeAll(async () => {
      // The brand kit, as onboarding and the kit view write it.
      const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
      const brand = await folder((await folder(general.rootId, 'Company')).id, 'brand');
      await file(brand.id, 'tokens.json', JSON.stringify({ format: 1, name: 'Acme', colors: [{ id: 'indigo-600', name: 'Indigo 600', value: '#4338CA', role: 'primary' }], fonts: [], radii: [], logos: [] }));
      // A design with two artboards: an off-brand headline, and a story that lost its height.
      const spring = await folder(marketing.rootId, 'Spring launch');
      const design = await folder(spring.id, 'social-posts.design');
      designId = design.id;
      await file(design.id, 'design.json', JSON.stringify({ format: 1, order: ['k3f9x2ab', 'p0q1r2cd'] }));
      const artboards = await folder(design.id, 'artboards');
      await file(
        artboards.id,
        'k3f9x2ab.html',
        '<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="instagram-post" style="width: 1080px; height: 1080px; background: var(--brand-primary);">' +
          '<h1 data-oid="d4e5f6" data-name="Headline" style="color: #3B82F6;">Plans that grow with you.</h1></div>',
      );
      await file(artboards.id, 'p0q1r2cd.html', '<div data-artboard data-oid="p0q1r2cd" data-name="Story" data-preset="story" style="width: 1080px; height: 1600px;"></div>');
      const first = (await alex.agent.post(`/v1/workspaces/${ws}/files/${design.id}/comments`).send({ body: 'Drop the mark lower.' }).expect(201)).body;
      await alex.agent.post(`/v1/workspaces/${ws}/files/${design.id}/comments`).send({ body: 'The date reads small.' }).expect(201);
      await dana.agent.patch(`/v1/comments/${first.id}`).send({ resolved: true }).expect(200);
    });

    it("answers the brand warnings, the preset sizes and the design's comments", async () => {
      const body = (await checks(dana, designId)).body;
      expect(body).toEqual({
        brand: {
          kit: { folder: '/General/Company/brand', found: true, problem: null },
          warnings: 1,
          byArtboard: [
            { artboard: 'k3f9x2ab', name: 'Instagram post', warnings: [{ kind: 'off-brand-color', oid: 'd4e5f6', value: '#3B82F6', suggestion: expect.any(String) }] },
            { artboard: 'p0q1r2cd', name: 'Story', warnings: [] },
          ],
        },
        sizes: {
          ok: 1,
          total: 2,
          mismatches: [{ artboard: 'p0q1r2cd', name: 'Story', preset: 'story', expected: { width: 1080, height: 1920 }, actual: { width: 1080, height: 1600 } }],
        },
        comments: { open: 1, resolved: 1 },
      });
    });

    it('has no brand checks without a kit, and answers 404 for what is not a design the caller sees', async () => {
      const manifest = nodeAt(`${DESIGN}/design.json`)!;
      await storage('PUT', `/v1/nodes/${manifest.id}/content?baseVersion=${manifest.versions.at(-1)!.version}`, JSON.stringify({ format: 1, brandKit: '/General/Nowhere' }));
      const body = (await checks(alex, designId)).body;
      expect(body.brand).toMatchObject({ kit: { folder: '/General/Nowhere', found: false, problem: expect.any(String) }, warnings: 0 });
      expect(body.sizes).toMatchObject({ ok: 1, total: 2 });

      const sam = await t.signUp('Sam Taylor');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
      expect((await checks(sam, designId, 404)).body.error.message).toBe('Design not found.');
      await checks(sam, 'not-a-node', 404);
      await checks(alex, nodeAt('/Marketing/Spring launch')!.id, 404);
      await checks(await t.signUp('Peyton Mills'), designId, 404);
    });
  });
});
