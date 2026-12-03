// Designs (contracts/design.md): POST /v1/workspaces/:id/designs, a design's activity stream, and
// the MCP design tools, with a workspace key and with a task run's token. The test plays the
// runner for the task run, as test/run-access.e2e-spec.ts does.
import { createHash, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parseArtboard, sanitizeArtboard } from '@otterflo/design';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const TOKENS = {
  format: 1,
  name: 'Acme',
  colors: [
    { id: 'indigo-600', name: 'Indigo 600', value: '#4338CA', role: 'primary' },
    { id: 'green-500', name: 'Green 500', value: '#34D399', role: 'accent' },
    { id: 'ink-900', name: 'Ink 900', value: '#14142B', role: 'text' },
    { id: 'white', name: 'White', value: '#FFFFFF', role: 'background' },
  ],
  fonts: [
    { id: 'display', name: 'Display', family: 'Fraunces', weight: 600 },
    { id: 'body', name: 'Body', family: 'DM Sans', weight: 400 },
  ],
  radii: [{ id: 'pill', name: 'Pill', value: 9999 }],
  logos: ['logos/mark.svg'],
};
const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#34D399"/></svg>';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('designs (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let key: string;
  let marketing: { id: string; rootId: string };
  let sales: { id: string; rootId: string };
  const clients: Client[] = [];
  let client: Client;

  const connect = async (path: string, token: string, name = 'claude-code') => {
    const c = new Client({ name, version: '2.1.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(c);
    return c;
  };
  const call = (c: Client, name: string, args: Json) => c.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text);
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  /** A file's latest content in the mock storage, by path. */
  const stored = (path: string) => {
    for (const node of t.storage.nodes.values()) {
      if (!node.deleted && t.storage.pathOf(node) === path) return node.versions.at(-1)?.content.toString('utf8') ?? null;
    }
    return null;
  };
  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((node) => !node.deleted && t.storage.pathOf(node) === path);
  /** A design's manifest, as stored. */
  const manifestOf = (design: string): Json => JSON.parse(stored(`${design}/design.json`)!);
  /** An artboard's file path, by its id: design.json's `files` names it. */
  const artboardPath = (design: string, id: string) => `${design}/artboards/${manifestOf(design).files[id]}`;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key;
    // A key follows its person's rules, under which writes ask: Alex allows them here.
    await allowKeyWrites(alex.agent, ws);
    client = await connect('/mcp', key);
    // The brand kit, where designs look for it.
    json(await call(client, 'write_file', { path: '/General/Company/brand/tokens.json', content: JSON.stringify(TOKENS, null, 2) }));
    json(await call(client, 'write_file', { path: '/General/Company/brand/logos/mark.svg', content: MARK }));
    json(await call(client, 'write_file', { path: '/General/Company/brand/brand.md', content: '# Voice\n\n## Do\n- Be plain.\n' }));
    json(await call(client, 'write_file', { path: '/Marketing/Spring launch/launch-plan.md', content: '# Launch\n' }));
  });
  afterAll(async () => {
    for (const c of clients) await c.close().catch(() => undefined);
    await t?.close();
  });

  describe('POST /v1/workspaces/:id/designs', () => {
    it('makes a plain folder with design.json as the caller, the template’s artboards named after them, and the kit’s logo', async () => {
      const res = await alex.agent
        .post(`/v1/workspaces/${ws}/designs`)
        .send({ folder: '/Marketing/Spring launch', name: 'Social posts', template: 'social-posts' })
        .expect(201);
      const design = '/Marketing/Spring launch/Social posts';
      expect(res.body).toMatchObject({ path: design, nodeId: expect.any(String) });
      expect(nodeAt(design)).toMatchObject({ kind: 'folder', name: 'Social posts' });
      expect(res.body.artboards.map((a: Json) => [a.name, a.preset, a.width, a.height, a.x])).toEqual([
        ['Instagram post', 'instagram-post', 1080, 1080, 0],
        ['LinkedIn post', 'linkedin-post', 1200, 627, 1200],
        ['Story', 'story', 1080, 1920, 2520],
      ]);
      const ids = res.body.artboards.map((a: Json) => a.id);
      // design.json makes it a design: the order, and each artboard's file by its id.
      expect(manifestOf(design)).toEqual({
        format: 1,
        order: ids,
        files: { [ids[0]]: 'instagram-post.html', [ids[1]]: 'linkedin-post.html', [ids[2]]: 'story.html' },
        template: 'social-posts',
        bindings: {},
      });
      for (const [index, file] of ['instagram-post.html', 'linkedin-post.html', 'story.html'].entries()) {
        const html = stored(`${design}/artboards/${file}`)!;
        expect(sanitizeArtboard(html).html).toBe(html);
        expect(html).toContain(`data-oid="${ids[index]}"`);
        expect(html).toContain('src="../assets/mark.svg"');
        expect(nodeAt(`${design}/artboards/${file}`)!.id).toBe(res.body.artboards[index].nodeId);
      }
      expect(stored(`${design}/assets/mark.svg`)).toBe(MARK);
      // Written as the person, with no agent.
      expect(nodeAt(`${design}/design.json`)!.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: null });
    });

    it('writes index.html soon after: every artboard in order, at its size, with the assets shared', async () => {
      const design = '/Marketing/Spring launch/Social posts';
      const index = await eventually(async () => stored(`${design}/index.html`) ?? undefined);
      expect(index).toMatch(/^<!doctype html>/);
      expect(index).toContain('<title>Social posts</title>');
      const order = manifestOf(design).order as string[];
      const at = order.map((id) => index.indexOf(`id="artboard-${id}"`));
      expect(at.every((position, i) => position > 0 && (i === 0 || position > at[i - 1]!))).toBe(true);
      expect(index).toContain('<figcaption>Instagram post <span>1080 × 1080</span></figcaption>');
      expect(index).toContain('src="assets/mark.svg"');
      expect(index).toContain('--brand-primary: #4338CA;');
      // Never an artboard.
      const files = (await alex.agent.get(`/v1/workspaces/${ws}/designs/${nodeAt(design)!.id}/checks`).expect(200)).body;
      expect(files.brand.byArtboard).toHaveLength(3);
    });

    it('answers 409 for a name in use, by a design or by a folder that isn’t one, 404 for a missing folder, 400 for an unknown template', async () => {
      const taken = await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing/Spring launch', name: 'Social posts' }).expect(409);
      expect(taken.body.error.message).toMatch(/already exists \(a design\)/);
      // A folder that isn't a design (it holds no design.json) keeps its name to itself.
      json(await call(client, 'write_file', { path: '/Marketing/Plans/notes.md', content: '# Notes\n' }));
      const folder = await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing', name: 'Plans' }).expect(409);
      expect(folder.body.error.message).toMatch(/already exists \(a folder\)/);
      expect(nodeAt('/Marketing/Plans/design.json')).toBeUndefined();
      await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing/Nowhere', name: 'x' }).expect(404);
      await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing', name: 'x', template: 'poster' }).expect(400);
      // Without a template: a manifest and no artboards. A `.design` ending from before is dropped.
      const empty = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing', name: 'Empty.design' }).expect(201)).body;
      expect(empty).toMatchObject({ path: '/Marketing/Empty', artboards: [] });
      expect(manifestOf('/Marketing/Empty')).toEqual({ format: 1, order: [], bindings: {} });
    });

    it("makes a design in the person's own My files, which only they reach", async () => {
      // Their storage token makes My files the first time (contracts/product-api.md, "My files and From chats").
      await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/My files', name: 'mine' }).expect(201)).body;
      expect(made).toMatchObject({ path: '/My files/mine', artboards: [] });
      await alex.agent.get(`/v1/workspaces/${ws}/designs/${made.nodeId}/checks`).expect(200);
      // A key acts for Alex but never reaches their My files.
      const viaKey = await request(t.url).post(`/v1/workspaces/${ws}/designs`).set('Authorization', `Bearer ${key}`).send({ folder: '/My files', name: 'theirs' });
      expect([403, 404]).toContain(viaKey.status);
    });

    it('is for members only', async () => {
      const stranger = await t.signUp('Casey Carter');
      const res = await stranger.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing', name: 'x' });
      expect([403, 404]).toContain(res.status);
    });
  });

  describe('the MCP design tools', () => {
    const path = '/Marketing/Campaign/Posts';
    let instagram: string;

    it('are listed beside the file tools', async () => {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const tool of ['design_create', 'design_get_info', 'design_get_layers', 'design_get_html', 'design_create_artboard', 'design_write_html', 'design_update_styles', 'design_set_text', 'design_rename_nodes', 'design_move_nodes', 'design_duplicate_nodes', 'design_delete_nodes', 'design_add_asset', 'design_check']) {
        expect(names).toContain(tool);
      }
    });

    it('make a design from a template, and read it with its kit', async () => {
      const made = json(await call(client, 'design_create', { path, template: 'social-posts' }));
      expect(made).toMatchObject({ path, brandKit: { folder: '/General/Company/brand', found: true } });
      expect(made.artboards).toHaveLength(3);
      instagram = made.artboards[0].id;

      const info = json(await call(client, 'design_get_info', { path }));
      expect(info.artboards.map((a: Json) => a.name)).toEqual(['Instagram post', 'LinkedIn post', 'Story']);
      expect(info.artboards[0]).toMatchObject({ id: instagram, file: 'artboards/instagram-post.html', preset: 'instagram-post', x: 0, y: 0, width: 1080, height: 1080, version: 1 });
      expect(info.brandKit).toMatchObject({ found: true, name: 'Acme', voice: '/General/Company/brand/brand.md' });
      expect(info.brandKit.colors[0]).toEqual({ id: 'indigo-600', name: 'Indigo 600', value: '#4338CA', role: 'primary', variable: 'var(--brand-primary)' });
      expect(info.brandKit.fonts[0]).toMatchObject({ family: 'Fraunces', variable: 'var(--brand-font-display)' });
      expect(info.assets).toEqual([{ name: 'mark.svg', size: MARK.length, src: '../assets/mark.svg' }]);
      // Written as "Claude Code for Alex Morgan".
      expect(nodeAt(`${path}/design.json`)!.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } });
    });

    it('show layers and HTML, finding an artboard by name in any case', async () => {
      const layers = await call(client, 'design_get_layers', { path, artboard: 'instagram POST' });
      expect(json(layers)).toMatchObject({ artboard: instagram, name: 'Instagram post', width: 1080, height: 1080 });
      expect(layers.content[1]!.text).toMatch(new RegExp(`^${instagram} artboard "Instagram post"\\n  [a-z0-9]{6} image "Logo"`));
      expect(layers.content[1]!.text).toMatch(/[a-z0-9]{6} text "Headline": Say the one thing that matters\./);
      const html = await call(client, 'design_get_html', { path, artboard: instagram });
      expect(html.content[1]!.text).toBe(stored(artboardPath(path, instagram)));
      expect(errorOf(await call(client, 'design_get_layers', { path, artboard: 'Poster' }))).toMatch(/No artboard "Poster"/);
    });

    it('write HTML one group at a time, reporting what the sanitizer removed and brand warnings', async () => {
      const result = json(
        await call(client, 'design_write_html', {
          path,
          artboard: instagram,
          html: '<div data-name="Badge" onclick="steal()" style="padding: 12px 20px; border-radius: var(--brand-radius-pill); background: #ff0000; position: fixed;"><span style="color: #FFFFFF;">New</span></div><script>alert(1)</script><img src="https://evil.example/x.png">',
        }),
      );
      expect(result.created).toHaveLength(3);
      const [badge] = result.created;
      expect(result.removed).toEqual([
        { what: 'attribute', name: 'onclick', oid: badge },
        { what: 'style', name: 'position', oid: badge },
        { what: 'element', name: 'script' },
        { what: 'url', name: 'https://evil.example/x.png', oid: result.created[2] },
      ]);
      expect(result.brand).toEqual([{ kind: 'off-brand-color', oid: badge, value: '#ff0000', suggestion: expect.stringMatching(/^var\(--brand-/) }]);
      const file = stored(artboardPath(path, instagram))!;
      expect(file).not.toMatch(/onclick|script|evil|fixed/);
      expect(file).toContain(`<div data-oid="${badge}" data-name="Badge" style="padding: 12px 20px; border-radius: var(--brand-radius-pill); background: #ff0000;">`);
      // Stable and readable: one element per line, sanitized as stored.
      expect(sanitizeArtboard(file).html).toBe(file);
      expect(file.split('\n').length).toBeGreaterThan(10);
    });

    it('update styles, text and names, move, duplicate and delete layers', async () => {
      const tree = parseArtboard(stored(artboardPath(path, instagram))!);
      const oidOf = (name: string): string => {
        const walk = (node: Json): string | null =>
          node.name === name ? node.oid : (node.children ?? []).filter((c: Json) => c.type === 'element').map(walk).find(Boolean) ?? null;
        return walk(tree.root)!;
      };
      const headline = oidOf('Headline');
      const copy = oidOf('Copy');
      const badge = oidOf('Badge');

      const styled = json(
        await call(client, 'design_update_styles', {
          path,
          artboard: instagram,
          updates: [
            { oid: headline, styles: { fontSize: 88, color: 'var(--brand-accent)', letterSpacing: null } },
            { oid: 'zzzzzz', styles: { opacity: 0.5 } },
          ],
        }),
      );
      expect(styled).toMatchObject({ updated: [headline], missing: ['zzzzzz'], removed: [], brand: [] });
      expect(stored(artboardPath(path, instagram))).toMatch(new RegExp(`data-oid="${headline}"[^>]*font-size: 88px;[^>]*color: var\\(--brand-accent\\);`));

      expect(json(await call(client, 'design_set_text', { path, artboard: instagram, oid: headline, text: 'Plans that grow with you.' }))).toMatchObject({ updated: headline });
      const file = nodeAt(`${path}/artboards/instagram-post.html`)!;
      expect(json(await call(client, 'design_rename_nodes', { path, artboard: instagram, names: { [badge]: 'New badge', [instagram]: 'Instagram, A' } }))).toEqual({
        updated: [badge, instagram],
        missing: [],
      });
      // The artboard's file is renamed with it, and design.json says so; its id stays.
      expect(nodeAt(`${path}/artboards/instagram-post.html`)).toBeUndefined();
      expect(nodeAt(`${path}/artboards/instagram-a.html`)!.id).toBe(file.id);
      expect(manifestOf(path).files[instagram]).toBe('instagram-a.html');
      expect(manifestOf(path).order[0]).toBe(instagram);
      expect(nodeAt(`${path}/artboards/instagram-a.html`)!.updatedBy).toMatchObject({ agent: { id: 'claude-code' } });
      expect(json(await call(client, 'design_move_nodes', { path, artboard: 'Instagram, A', oids: [badge], parent: copy, index: 0 }))).toEqual({ moved: [badge], missing: [] });
      const duplicated = json(await call(client, 'design_duplicate_nodes', { path, artboard: instagram, oids: [badge] }));
      expect(duplicated.created).toHaveLength(2);
      expect(json(await call(client, 'design_delete_nodes', { path, artboard: instagram, oids: [duplicated.created[0], 'zzzzzz'] }))).toEqual({
        deleted: [duplicated.created[0]],
        missing: ['zzzzzz'],
      });
      const after = parseArtboard(stored(artboardPath(path, instagram))!);
      expect(after.name).toBe('Instagram, A');
      const copyNode = after.root.children.find((c) => c.type === 'element' && c.oid === copy) as Json;
      expect(copyNode.children[0]).toMatchObject({ oid: badge, name: 'New badge' });
      expect(errorOf(await call(client, 'design_move_nodes', { path, artboard: instagram, oids: [instagram], parent: copy }))).toMatch(/artboard itself/);
      expect(errorOf(await call(client, 'design_set_text', { path, artboard: instagram, oid: 'zzzzzz', text: 'x' }))).toMatch(/No element zzzzzz/);
    });

    it('add artboards (beside the rightmost), copy and delete them, and add assets', async () => {
      const made = json(
        await call(client, 'design_create_artboard', { path, name: 'Story, B', preset: 'story', html: '<h1 style="font-family: var(--brand-font-display); color: var(--brand-primary);">Mar 17</h1>' }),
      );
      // The Story ends at 2520 + 1080.
      expect(made.artboard).toMatchObject({ name: 'Story, B', preset: 'story', x: 3720, y: 0, width: 1080, height: 1920 });
      expect(made.created).toHaveLength(1);
      const manifest = JSON.parse(stored(`${path}/design.json`)!);
      expect(manifest.order.at(-1)).toBe(made.artboard.id);
      // Named after the artboard.
      expect(manifest.files[made.artboard.id]).toBe('story-b.html');
      expect(stored(`${path}/artboards/story-b.html`)).toContain('Mar 17');

      const copied = json(await call(client, 'design_duplicate_nodes', { path, artboard: made.artboard.id, oids: [made.artboard.id] }));
      expect(copied.artboard).toMatch(/^[a-z0-9]{8}$/);
      expect(manifestOf(path).files[copied.artboard]).toBe('story-b-copy.html');
      const info = json(await call(client, 'design_get_info', { path }));
      expect(info.artboards.map((a: Json) => a.name)).toEqual(['Instagram, A', 'LinkedIn post', 'Story', 'Story, B', 'Story, B copy']);
      expect(info.artboards.at(-1)).toMatchObject({ x: 4920 });

      expect(json(await call(client, 'design_delete_nodes', { path, artboard: copied.artboard, oids: [copied.artboard] }))).toEqual({ deleted: [copied.artboard], missing: [] });
      expect(json(await call(client, 'design_get_info', { path })).artboards).toHaveLength(4);
      expect(JSON.parse(stored(`${path}/design.json`)!).order).not.toContain(copied.artboard);
      expect(manifestOf(path).files[copied.artboard]).toBeUndefined();
      expect(nodeAt(`${path}/artboards/story-b-copy.html`)).toBeUndefined();

      expect(json(await call(client, 'design_add_asset', { path, name: 'mark.svg', svg: MARK }))).toEqual({ src: '../assets/mark 2.svg', name: 'mark 2.svg', size: MARK.length });
      expect(json(await call(client, 'design_add_asset', { path, name: 'dot.png', base64: PNG.toString('base64') }))).toMatchObject({ src: '../assets/dot.png' });
      expect(json(await call(client, 'design_add_asset', { path, name: 'from kit.svg', from: '/General/Company/brand/logos/mark.svg' }))).toMatchObject({ src: '../assets/from kit.svg' });
      expect(stored(`${path}/assets/from kit.svg`)).toBe(MARK);
      expect(errorOf(await call(client, 'design_add_asset', { path, name: 'fake.png', svg: MARK }))).toMatch(/\.svg/);
      expect(errorOf(await call(client, 'design_add_asset', { path, name: 'fake.png', base64: Buffer.from('<html>').toString('base64') }))).toMatch(/aren't a PNG/);
    });

    it('check the brand, preset sizes and hand-written files', async () => {
      // An artboard written by hand, with something the sanitizer takes out.
      const artboard = (await call(client, 'design_get_info', { path })).content[0]!.text;
      const story = JSON.parse(artboard).artboards.find((a: Json) => a.name === 'Story').id;
      json(
        await call(client, 'write_file', {
          path: artboardPath(path, story),
          content: `<div data-artboard data-oid="${story}" data-name="Story" data-preset="story" style="width: 1000px; height: 1920px;"><p style="font-family: Georgia;" onmouseover="x()">Hi</p></div>`,
        }),
      );
      const checked = json(await call(client, 'design_check', { path, artboard: story }));
      expect(checked.artboards[0]).toMatchObject({
        id: story,
        size: { preset: 'story', expected: { width: 1080, height: 1920 }, actual: { width: 1000, height: 1920 } },
        brand: [{ kind: 'off-brand-font', value: 'Georgia', suggestion: 'var(--brand-font-body)' }],
        removed: [{ what: 'attribute', name: 'onmouseover' }],
      });
      // The next write gives it a stable, sanitized form.
      const oid = parseArtboard(stored(artboardPath(path, story))!).root.children.find((c) => c.type === 'element')! as Json;
      json(await call(client, 'design_set_text', { path, artboard: story, oid: oid.oid, text: 'Hello' }));
      const file = stored(artboardPath(path, story))!;
      expect(file).not.toContain('onmouseover');
      expect(file).toContain(`data-oid="${oid.oid}"`);
    });

    it('read again and apply again when someone saved first', async () => {
      const filePath = artboardPath(path, instagram);
      const node = nodeAt(filePath)!;
      const headline = (parseArtboard(stored(filePath)!).root.children.find((c) => c.type === 'element' && c.name === 'Copy') as Json).children.find(
        (c: Json) => c.name === 'Headline',
      ).oid as string;
      const before = node.versions.length;
      // Someone saves between the tool's read and its write, once.
      const storage = t.storage as unknown as { route: (method: string, url: URL, ...rest: unknown[]) => Promise<unknown> };
      const route = storage.route.bind(t.storage);
      let raced = false;
      storage.route = async (method, url, ...rest) => {
        if (!raced && method === 'PUT' && url.pathname === `/v1/nodes/${node.id}/content`) {
          raced = true;
          const last = node.versions.at(-1)!;
          const content = Buffer.from(last.content.toString('utf8').replace(/(data-name="Eyebrow"[^>]*>)[^<]*/, '$1Someone else'), 'utf8');
          node.versions.push({ ...last, version: last.version + 1, content, size: content.length, contentHash: createHash('sha256').update(content).digest('hex'), createdAt: new Date().toISOString() });
        }
        return route(method, url, ...rest);
      };
      try {
        json(await call(client, 'design_set_text', { path, artboard: instagram, oid: headline, text: 'After the race' }));
      } finally {
        storage.route = route;
      }
      expect(raced).toBe(true);
      const file = stored(filePath)!;
      // Both changes are there: the other person's, and the agent's applied again on top.
      expect(file).toContain('>Someone else</p>');
      expect(file).toContain('>After the race</h1>');
      expect(node.versions.length).toBe(before + 2);
    });

    it('rewrite index.html after an agent edits an artboard file itself, and rename the file when it renames the artboard', async () => {
      // Through the drive or write_file, not the design tools: Otterflo hears it on the change feed.
      const filePath = artboardPath(path, instagram);
      const node = nodeAt(filePath)!;
      const html = stored(filePath)!.replace('After the race', 'Edited by hand').replace('data-name="Instagram, A"', 'data-name="Hero"');
      json(await call(client, 'write_file', { path: filePath, content: html }));
      const index = await eventually(async () => {
        const text = stored(`${path}/index.html`);
        return text?.includes('Edited by hand') && nodeAt(`${path}/artboards/hero.html`) ? text : undefined;
      });
      expect(index).toContain('<figcaption>Hero <span>1080 × 1080</span></figcaption>');
      // The same file, renamed after its artboard, still the agent's last change for Keep and Rewind.
      const renamed = nodeAt(`${path}/artboards/hero.html`)!;
      expect(renamed.id).toBe(node.id);
      expect(renamed.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: { id: 'claude-code' } });
      expect(manifestOf(path).files[instagram]).toBe('hero.html');
      // index.html is Otterflo's, written for the person: never an artboard, never an agent's.
      expect(nodeAt(`${path}/index.html`)!.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: null });
      expect(json(await call(client, 'design_get_info', { path })).artboards.map((a: Json) => a.name)).toEqual(['Hero', 'LinkedIn post', 'Story', 'Story, B']);
    });

    it('take a hand-made .html in artboards/ as an artboard, after the named ones, and record its id', async () => {
      json(
        await call(client, 'write_file', {
          path: `${path}/artboards/promo.html`,
          content: '<div data-artboard data-name="Promo" style="width: 600px; height: 400px;"><p>Spring sale</p></div>',
        }),
      );
      const id = await eventually(async () => {
        const files = manifestOf(path).files as Record<string, string>;
        return Object.entries(files).find(([, name]) => name === 'promo.html')?.[0];
      });
      expect(id).toMatch(/^[a-z0-9]{8}$/);
      const info = json(await call(client, 'design_get_info', { path }));
      expect(info.artboards.at(-1)).toMatchObject({ id, name: 'Promo', file: 'artboards/promo.html', width: 600, height: 400 });
      expect(await eventually(async () => (stored(`${path}/index.html`)?.includes('Spring sale') ? true : undefined))).toBe(true);
      // The design tools reach it by that id.
      expect(json(await call(client, 'design_get_layers', { path, artboard: id }))).toMatchObject({ artboard: id, name: 'Promo' });
    });

    it('still open a design made before: a .design folder of <id>.html files', async () => {
      const legacy = '/Marketing/Campaign/old.design';
      json(
        await call(client, 'write_file', {
          path: `${legacy}/artboards/k3f9x2ab.html`,
          content: '<div data-artboard data-oid="k3f9x2ab" data-name="Banner" style="width: 728px; height: 90px;"><p>Old</p></div>',
        }),
      );
      const info = json(await call(client, 'design_get_info', { path: legacy }));
      expect(info.artboards).toEqual([expect.objectContaining({ id: 'k3f9x2ab', name: 'Banner', file: 'artboards/k3f9x2ab.html' })]);
      const paragraph = parseArtboard(stored(`${legacy}/artboards/k3f9x2ab.html`)!).root.children.find((c) => c.type === 'element') as Json;
      json(await call(client, 'design_set_text', { path: legacy, artboard: 'k3f9x2ab', oid: paragraph.oid, text: 'Still here' }));
      expect(stored(`${legacy}/artboards/k3f9x2ab.html`)).toContain('Still here');
      // Its index.html follows too; its <id>.html keeps its name until the one-time rename.
      expect(await eventually(async () => (stored(`${legacy}/index.html`)?.includes('Still here') ? true : undefined))).toBe(true);
      expect(nodeAt(`${legacy}/artboards/k3f9x2ab.html`)).toBeDefined();
    });

    it('refuse paths that aren’t designs', async () => {
      expect(errorOf(await call(client, 'design_get_info', { path: '/Marketing/Spring launch/launch-plan.md' }))).toMatch(/isn't a design/);
      expect(errorOf(await call(client, 'design_get_info', { path: '/Marketing/Plans' }))).toMatch(/isn't a design: a design is a folder holding design.json/);
      expect(errorOf(await call(client, 'design_get_info', { path: '/Marketing/none.design' }))).toMatch(/No design at \/Marketing\/none\.design/);
      expect(errorOf(await call(client, 'design_create', { path, template: 'blank' }))).toMatch(/already exists \(a design\)/);
      expect(errorOf(await call(client, 'design_create', { path: '/Marketing/Plans', template: 'blank' }))).toMatch(/already exists \(a folder\)/);
    });
  });

  describe("a design's activity stream", () => {
    const path = '/Marketing/Streamed';
    /** Every stream opened, stopped after each test even when it fails, so the app can close. */
    const streams: Array<{ stop: () => void }> = [];
    afterEach(() => {
      for (const stream of streams.splice(0)) stream.stop();
    });

    /** Reads a server-sent event stream into a list of events until aborted. */
    const listen = async (nodeId: string, token = key) => {
      const controller = new AbortController();
      const response = await fetch(`${t.url}/v1/workspaces/${ws}/designs/${nodeId}/activity`, {
        headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
        signal: controller.signal,
      });
      const events: Json[] = [];
      let text = '';
      if (response.ok) {
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        void (async () => {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            text += decoder.decode(value, { stream: true });
            const frames = text.split('\n\n');
            text = frames.pop()!;
            for (const frame of frames) {
              const data = frame.split('\n').find((line) => line.startsWith('data: '));
              if (data) events.push(JSON.parse(data.slice(6)));
            }
          }
        })().catch(() => undefined);
      }
      const stream = { response, events, stop: () => controller.abort() };
      streams.push(stream);
      return stream;
    };

    it('streams the design tools’ activity and changes, and replays them to a new stream', async () => {
      const made = json(await call(client, 'design_create', { path, template: 'blank' }));
      const nodeId = nodeAt(path)!.id;
      const stream = await listen(nodeId);
      streams.push(stream);
      expect(stream.response.status).toBe(200);
      expect(stream.response.headers.get('content-type')).toMatch(/^text\/event-stream/);

      const artboard = made.artboards[0].id;
      const written = json(await call(client, 'design_write_html', { path, artboard, html: '<p data-name="Hello">Hello</p>' }));
      const fileId = nodeAt(artboardPath(path, artboard))!.id;
      const activity = await eventually(async () => {
        const done = stream.events.find((e) => e.type === 'design.activity' && e.tool === 'design_write_html' && e.status === 'done');
        // The replay brings design_create's change too: wait for the write's own.
        return done && stream.events.some((e) => e.type === 'design.changed' && e.nodeIds.length === 1 && e.nodeIds[0] === fileId) ? stream.events : undefined;
      });
      const mine = activity.filter((e) => e.tool === 'design_write_html');
      expect(mine.map((e) => e.status)).toEqual(['started', 'done']);
      expect(mine[1]).toMatchObject({
        designNodeId: nodeId,
        artboard,
        oids: written.created,
        agent: { id: 'claude-code', name: 'Claude Code' },
        person: { id: alex.userId, name: 'Alex Morgan' },
        runId: null,
        at: expect.any(String),
      });
      expect(activity.filter((e) => e.type === 'design.changed').at(-1)).toMatchObject({ designNodeId: nodeId, nodeIds: [fileId] });

      // A comment event published on the channel by the comments module is relayed as it is.
      await t.redis.publish(`design:${ws}:${nodeId}`, JSON.stringify({ type: 'design.comment', commentId: 'c1', threadId: 'c1', action: 'created', at: new Date().toISOString() }));
      await eventually(async () => (stream.events.some((e) => e.type === 'design.comment') ? true : undefined));
      stream.stop();

      // A new stream replays the last 2 minutes.
      const late = await listen(nodeId);
      streams.push(late);
      const replayed = await eventually(async () => (late.events.some((e) => e.type === 'design.changed') ? late.events : undefined));
      expect(replayed.filter((e) => e.tool === 'design_write_html').map((e) => e.status)).toEqual(['started', 'done']);
      late.stop();
    });

    it('relays and replays comments; add_comment pins to an artboard by its name', async () => {
      const nodeId = nodeAt(path)!.id;
      const artboard = JSON.parse(stored(`${path}/design.json`)!).order[0] as string;
      const live = await listen(nodeId);
      const added = json(await call(client, 'add_comment', { path, text: 'Can the headline be bigger?', artboard: 'BLANK' }));
      const row = (await t.db.query(`SELECT anchor FROM file_comments WHERE id = $1`, [added.comment.id])).rows[0];
      expect(row.anchor).toMatchObject({ artboard, x: 0, y: 0 });
      const heard = await eventually(async () => live.events.find((e) => e.type === 'design.comment' && e.commentId === added.comment.id));
      expect(heard).toMatchObject({ threadId: added.comment.id, action: 'created', id: expect.any(String), at: expect.any(String) });
      live.stop();
      // Published through the design module, so a stream opened later replays it.
      const late = await listen(nodeId);
      const replayed = await eventually(async () => late.events.find((e) => e.type === 'design.comment' && e.commentId === added.comment.id));
      expect(replayed.id).toBe(heard.id);
      expect(errorOf(await call(client, 'add_comment', { path, text: 'x', artboard: 'Nope' }))).toMatch(/No artboard "Nope"/);
    });

    it('answers 404 for a design the caller can’t see, and for anything that isn’t a design', async () => {
      const sneak = await t.signUp('Reese Brooks');
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sneak.userId]);
      const sneakKey = (await sneak.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key;
      // Reese isn't in Marketing, so she can't see its designs.
      const hidden = await listen(nodeAt(path)!.id, sneakKey);
      expect(hidden.response.status).toBe(404);
      const notDesign = await listen(nodeAt('/Marketing/Spring launch/launch-plan.md')!.id);
      expect(notDesign.response.status).toBe(404);
      expect((await listen(randomUUID())).response.status).toBe(404);
    });
  });

  describe('a task run', () => {
    const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));

    it('reaches the designs in its task’s team only, and records its run on the activity', async () => {
      json(await call(client, 'design_create', { path: '/Sales/Deck', template: 'blank' }));
      const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Design the posts' }).expect(201)).body.id;
      const created = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
      await emit(created.id, 'run.started', { run: created });
      await eventually(async () => ((await alex.agent.get(`/v1/runs/${created.id}`).expect(200)).body.status === 'running' ? true : undefined));
      const context = (await (await fetch(`${t.url}/internal/runs/${created.id}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      const agent = await connect('/internal/mcp', context.mcp.token, 'opencode');

      expect(errorOf(await call(agent, 'design_get_info', { path: '/Sales/Deck' }))).toMatch(/No design at \/Sales\/Deck/);
      expect(errorOf(await call(agent, 'design_create', { path: '/Sales/Mine' }))).toBeTruthy();
      const made = json(await call(agent, 'design_create', { path: '/Marketing/Run/Posts', template: 'blank' }));
      // Otterflo's own upkeep reads in the background too, as the person: look at the run's own access.
      expect(t.storage.seenAccess.filter((access) => access.author.runId === created.id).at(-1)!.roots).toEqual({ [marketing.rootId]: ['list', 'read', 'write'] });
      // The kit lives in General, which a Marketing task run can't reach: no kit, and it says why.
      expect(made.brandKit).toMatchObject({ found: false });
      const written = json(await call(agent, 'design_write_html', { path: '/Marketing/Run/Posts', artboard: made.artboards[0].id, html: '<p>From the run</p>' }));
      expect(written.created).toHaveLength(1);
      const file = nodeAt(artboardPath('/Marketing/Run/Posts', made.artboards[0].id))!;
      expect(file.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: { id: 'otterflo' }, runId: created.id });
      // Sales stayed out of reach.
      expect(sales.rootId).not.toBe(marketing.rootId);
    });
  });
});
