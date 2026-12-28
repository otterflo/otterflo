// Agents reading a mounted repo (contracts/github.md, "Agents' file tools in a repo folder" and "Repo info";
// contracts/workspace-map.md, "Repository folders"): the founder's first dogfooding bug, an agent that saw
// empty repo folders. list_files, read_file and grep_files inside a repo folder read the repo through Reads,
// read only, with the Files screen's check; describe_folder and the map show what the mount keeps from
// GitHub; the summary fills itself unless someone set it. The fake provider stands in for GitHub, and no
// runner reads mirrors, so every read takes the REST path.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, takeBackKeyWrites, type TestApp } from './setup/test-app.js';

const INSTALLATION = '9003';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key?: string };
type Json = Record<string, any>;

describe('agents reading a mounted repo (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let web: Json;
  let docs: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;
  const clients: Client[] = [];

  const keyFor = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key as string;
  const mcp = async (key: string) => {
    const client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    clients.push(client);
    return {
      call: async (name: string, args: Json) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> },
      /** read_file answers its details as JSON, then the text as a second block. */
      read: async (args: Json) => {
        const result = (await client.callTool({ name: 'read_file', arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
        if (result.isError) throw new Error(`read_file: ${result.content[0]?.text}`);
        return { meta: JSON.parse(result.content[0]!.text) as Json, text: result.content[1]?.text ?? null };
      },
      json: async (name: string, args: Json) => {
        const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
        if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
        return JSON.parse(result.content[0]!.text) as Json;
      },
    };
  };
  const mountOf = async (id: string) => (await alex.agent.get(`/v1/plugins/repos/${id}`).expect(200)).body as Json;

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    const engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;

    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/web', {
      description: 'The storefront and checkout',
      language: 'TypeScript',
      languages: { TypeScript: 90_000, CSS: 4_000, Shell: 300 },
      files: {
        'README.md': '[![CI](https://ci.acme.example/badge.svg)](https://ci.acme.example)\n\n# Web\n\nThe storefront for Acme.\n\n## Setup\n\npnpm install\n',
        'package.json': '{ "name": "web" }\n',
        'src/orders.ts': 'export const total = 1;\nexport function tax() {}\n',
        'src/cart/rounding.ts': 'export const round = (n: number) => Math.round(n);\n',
        'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d]),
      },
    });
    fake.addRepo(INSTALLATION, 'acme/docs', { files: { 'README.md': '# Docs\n\nGuides for **Acme** customers, in [Markdown](https://commonmark.org).\n' } });
    fake.pushBranch('acme/web', 'sam/cart-rounding', { ahead: 1 });
    fake.addPull('acme/web', { title: 'Fix rounding in the cart total', head: 'sam/cart-rounding', author: 'sam-taylor' });

    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    web = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/web', path: '/Engineering/web' }).expect(201)).body;
    docs = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/docs', path: '/General/docs' }).expect(201)).body;
    expect(engineering.isGeneral).toBe(false);
    alex.key = await keyFor(alex);
    sam.key = await keyFor(sam);
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it("fills a mount's info from GitHub when it's mounted: the summary automatic, from the description, else the README", async () => {
    expect(web).toMatchObject({ summary: 'The storefront and checkout', summarySource: 'auto', description: 'The storefront and checkout', languages: ['TypeScript'] });
    await eventually(async () => ((await mountOf(web.id)).infoAt ? true : undefined));
    expect(await mountOf(web.id)).toMatchObject({
      summary: 'The storefront and checkout',
      summarySource: 'auto',
      languages: ['TypeScript', 'CSS', 'Shell'],
      readme: { file: 'README.md', lines: ['# Web', '', 'The storefront for Acme.', '', '## Setup', '', 'pnpm install'] },
      openPullRequests: 1,
    });
    await eventually(async () => ((await mountOf(docs.id)).infoAt ? true : undefined));
    expect(await mountOf(docs.id)).toMatchObject({ summary: 'Guides for Acme customers, in Markdown.', summarySource: 'auto', description: null });
  });

  it('keeps a summary set by hand through refreshes, and goes back to automatic when it is cleared', async () => {
    await sam.agent.patch(`/v1/plugins/repos/${docs.id}`).send({ summary: 'Mine' }).expect(403);
    expect((await alex.agent.patch(`/v1/plugins/repos/${docs.id}`).send({ summary: '  Customer guides,   published nightly. ' }).expect(200)).body).toMatchObject({
      summary: 'Customer guides, published nightly.',
      summarySource: 'manual',
    });
    await alex.agent.patch(`/v1/plugins/repos/${docs.id}`).send({ summary: 'x'.repeat(281) }).expect(400);
    fake.repos.get('acme/docs')!.description = 'The docs site';
    expect((await sam.agent.post(`/v1/plugins/repos/${docs.id}/refresh`).expect(200)).body).toMatchObject({ summary: 'Customer guides, published nightly.', summarySource: 'manual', description: 'The docs site' });
    expect((await alex.agent.patch(`/v1/plugins/repos/${docs.id}`).send({ summary: null }).expect(200)).body).toMatchObject({ summary: 'The docs site', summarySource: 'auto' });
  });

  it("lists, reads and greps a repo folder's files, read only, as the Files screen reads them", async () => {
    const agent = await mcp(alex.key!);
    const listed = await agent.json('list_files', { path: '/Engineering/web', depth: 2 });
    expect(listed).toMatchObject({ path: '/Engineering/web', repo: { repo: 'acme/web', ref: 'main' }, truncated: false });
    expect(listed.entries.map((entry: Json) => entry.path)).toEqual([
      '/Engineering/web/logo.png',
      '/Engineering/web/package.json',
      '/Engineering/web/README.md',
      '/Engineering/web/src',
      '/Engineering/web/src/cart',
      '/Engineering/web/src/orders.ts',
    ]);
    expect((await agent.json('list_files', { path: '/Engineering/web/src/orders.ts' })).entries).toEqual([{ path: '/Engineering/web/src/orders.ts', kind: 'file', size: 49 }]);

    expect(await agent.read({ path: '/Engineering/web/src/orders.ts' })).toEqual({
      meta: { path: '/Engineering/web/src/orders.ts', repo: 'acme/web', ref: 'main', sha: expect.any(String), size: 49 },
      text: 'export const total = 1;\nexport function tax() {}\n',
    });
    expect(await agent.read({ path: '/Engineering/web/logo.png' })).toMatchObject({ meta: { note: 'Binary file: only its details are shown.' }, text: null });
    expect((await agent.call('read_file', { path: '/Engineering/web/src/orders.ts', version: 2 })).content[0]!.text).toBe(
      'Files in the GitHub repo acme/web have no Otterflo versions. Leave out version to read it at main.',
    );
    expect((await agent.call('read_file', { path: '/Engineering/web/src/nope.ts' })).isError).toBe(true);

    const grep = await agent.json('grep_files', { pattern: 'export (const|function) \\w+', path: '/Engineering/web/src' });
    expect(grep).toMatchObject({ index: 'repo', repo: { repo: 'acme/web', ref: 'main' }, truncated: false, filesSearched: 2 });
    expect(grep.matches.map((match: Json) => [match.path, match.line])).toEqual([
      ['/Engineering/web/src/cart/rounding.ts', 1],
      ['/Engineering/web/src/orders.ts', 1],
      ['/Engineering/web/src/orders.ts', 2],
    ]);
    expect((await agent.call('grep_files', { pattern: '(a)\\1', path: '/Engineering/web' })).content[0]!.text).toMatch(/isn't a regular expression this search reads/);

    // A folder that holds repo folders says which they are (grep naming the repos it didn't search: unit tested).
    const engineering = await agent.json('list_files', { path: '/Engineering' });
    expect(engineering.entries.find((entry: Json) => entry.path === '/Engineering/web')).toMatchObject({ kind: 'folder', repo: 'acme/web' });

    // Writes stay refused there (a key allowed to write, so no card waits).
    await allowKeyWrites(alex.agent, ws, ['write_file']);
    try {
      expect((await agent.call('write_file', { path: '/Engineering/web/notes.md', content: 'x' })).content[0]!.text).toMatch(/^\/Engineering\/web is the GitHub repo acme\/web/);
    } finally {
      await takeBackKeyWrites(alex.agent, ws, ['write_file']);
    }
  });

  it("keeps a repo in a folder the person can't read out of reach, as any folder", async () => {
    const agent = await mcp(sam.key!);
    const tools: Array<[string, Json]> = [
      ['list_files', {}],
      ['read_file', {}],
      ['read_file', { version: 2 }],
      ['read_file', { as: 'base64' }],
      ['read_file', { as: 'base64', version: 2 }],
      ['grep_files', { pattern: 'x' }],
      ['write_file', { content: 'x' }],
      ['restore_version', { version: 1 }],
    ];
    await allowKeyWrites(sam.agent, ws, ['write_file', 'restore_version']);
    try {
      for (const [name, args] of tools) {
        const said = async (path: string) => {
          const answer = await agent.call(name, { ...args, path });
          return [answer.isError, answer.content[0]!.text.split(path).join('<path>')];
        };
        // The words any path there gives them: no name, and nothing that says a repo is there.
        const nothing = await said('/Engineering/nothing');
        expect(nothing[0]).toBe(true);
        for (const path of ['/Engineering/web', '/Engineering/WEB', '/Engineering/web/README.md', '/Engineering/web/src/nope.ts']) expect(await said(path)).toEqual(nothing);
      }
    } finally {
      await takeBackKeyWrites(sam.agent, ws, ['write_file', 'restore_version']);
    }
    // A repo in General, which every member reads, reads for them.
    expect((await agent.read({ path: '/General/docs/README.md' })).text).toContain('# Docs');
  });

  it('describes a repo folder with what GitHub says, and the map shows it', async () => {
    const agent = await mcp(alex.key!);
    const described = await agent.json('describe_folder', { path: '/Engineering/web' });
    expect(described).toMatchObject({
      kind: 'repo',
      repo: { repo: 'acme/web', defaultBranch: 'main', summary: 'The storefront and checkout', description: 'The storefront and checkout', languages: ['TypeScript', 'CSS', 'Shell'], openPullRequests: 1 },
      note: { file: 'README.md', lines: expect.arrayContaining(['# Web', 'The storefront for Acme.']) },
    });
    const map = (await agent.call('workspace_map', { path: '/Engineering' })).content[0]!.text;
    expect(map).toContain('repo acme/web (main) · TypeScript, CSS, Shell');
    expect(map).toContain('summary: The storefront and checkout');
  });
});
