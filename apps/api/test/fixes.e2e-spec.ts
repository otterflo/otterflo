// Fix with agent (contracts/agent-runs.md, "Fix with agent"): a run of the built-in agent that
// repairs one file that reads as broken, for the person who asked, kept to that file. The run is
// driven here the way the runner drives one: its context, its MCP token and its events, with the
// scripted model's provider only named (no model is called).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('Fix with agent (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let robin: Person;
  let ws: string;
  let marketing: Json;

  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);
  const textAt = (path: string) => nodeAt(path)?.versions.at(-1)?.content.toString('utf8');
  const fix = (person: Person, path: string) => person.agent.post(`/v1/workspaces/${ws}/fixes`).send({ path });
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const runOf = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;

  /** Calls the storage service as Alex, the way her editor would. */
  async function storage(method: string, path: string, body?: string, type = 'text/markdown') {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': type }, body });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json()) as Json;
  }
  /** Saves a new version by hand. With `indexed`, waits for the task index to read it. */
  async function saveByHand(path: string, text: string, options: { type?: string; indexed?: boolean } = {}) {
    const node = nodeAt(path)!;
    const saved = await storage('PUT', `/v1/nodes/${node.id}/content?baseVersion=${node.versions.at(-1)!.version}`, text, options.type);
    const version = saved.version.version as number;
    if (options.indexed) {
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT version FROM task_index WHERE node_id = $1`, [node.id]);
        return rows[0]?.version === version ? true : undefined;
      });
    }
    return version;
  }
  /** A run's MCP client, with its token, as the built-in agent connects. */
  async function runClient(context: Json): Promise<Client> {
    const client = new Client({ name: 'otterflo-agent', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    return client;
  }
  const finish = async (runId: string, summary: string, changedFiles: string[]) => {
    await emit(runId, 'run.started');
    await emit(runId, 'message.completed', { text: summary });
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: { inputTokens: 300, outputTokens: 20, costCents: 0 }, changedFiles });
    await eventually(async () => ((await runOf(runId)).status === 'finished' ? true : undefined));
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    // Sam is a member outside Marketing: he can't see its files.
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    robin = await t.signUp('Robin Carter');
    await alex.agent
      .post(`/v1/workspaces/${ws}/model-providers`)
      .send({ provider: 'openai-compatible', label: 'Scripted', baseUrl: 'http://127.0.0.1:9999/v1', models: ['scripted-model'] })
      .expect(201);
  });
  afterAll(async () => {
    await t?.close();
  });

  const PATH = '/Marketing/Tasks/MKT-1 Draft launch emails.md';
  const BROKEN = '---\nid: MKT-1\ntitle: Draft launch emails\nstatus: doing!\npriority: high\n---\n\nThree emails.\n';
  let runId: string;

  describe('a broken task file', () => {
    it('starts a fix run: the built-in agent, for the person, in Accept edits, kept to the file, for 2 minutes', async () => {
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft launch emails', status: 'in_progress', description: 'Three emails.' }).expect(201);
      await saveByHand(PATH, BROKEN, { indexed: true });

      const res = await fix(alex, PATH).expect(201);
      runId = res.body.runId;
      expect(Object.keys(res.body)).toEqual(['runId']);
      expect(await runOf(runId)).toMatchObject({
        kind: 'fix',
        chatId: null,
        taskId: null,
        agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
        model: { provider: 'openai-compatible', id: 'scripted-model' },
        startedBy: { userId: alex.userId, name: 'Alex Morgan' },
        status: 'queued',
        mode: 'accept_edits',
        budget: { maxMinutes: 2 },
        posts: false,
        sessionId: null,
        path: PATH,
      });
      const node = nodeAt(PATH)!;
      const { rows } = await t.db.query(`SELECT write_scope FROM runs WHERE id = $1`, [runId]);
      expect(rows[0].write_scope).toEqual({ rootId: marketing.rootId, path: PATH, file: true, nodeId: node.id });
      // In the person's runs.
      const mine = (await alex.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me`).expect(200)).body as Json[];
      expect(mine.map((run) => run.id)).toContain(runId);
    });

    it('answers 409 with the run while a fix runs on the file', async () => {
      const busy = await fix(alex, PATH).expect(409);
      expect(busy.body.error).toMatchObject({ code: 'conflict', runId, message: expect.stringContaining(`Otterflo is already fixing ${PATH} for Alex Morgan`) });
    });

    it("gives the run the problem, the format's rules and the last good version, and rules that keep it to the file", async () => {
      const context = await contextOf(runId);
      expect(context.run).toMatchObject({ kind: 'fix', mode: 'accept_edits' });
      expect(context.history).toEqual([]);
      expect(context.folder).toBeNull();
      expect(context.instruction).toContain(`Fix the file ${PATH}.`);
      expect(context.instruction).toContain('The status "doing!" isn\'t one Otterflo knows.');
      expect(context.instruction).toContain('status (backlog, todo, in_progress, in_review, done or canceled)');
      expect(context.instruction).toContain('Its last version that read cleanly was version 1:');
      expect(context.instruction).toContain('status: in_progress');
      expect(context.instruction).toContain("Keep what the person meant. Change nothing that isn't broken.");
      expect(context.rules).toMatchObject({
        write_file: 'allowed',
        webfetch: 'off',
        post_message: 'off',
        query_source: 'off',
        run_plugin_api: 'off',
        create_task: 'off',
        update_task: 'off',
        create_routine: 'off',
      });
    });

    it('lets the run change that file only; its save is an agent edit with the run on it, and the activity says it fixed the file', async () => {
      const context = await contextOf(runId);
      const client = await runClient(context);
      try {
        const tools = (await client.listTools()).tools.map((tool) => tool.name);
        expect(tools).toEqual(expect.arrayContaining(['read_file', 'write_file']));
        for (const off of ['post_message', 'create_task', 'update_task', 'query_source']) expect(tools).not.toContain(off);
        for (const path of ['/Marketing/Tasks/MKT-2.md', '/Marketing/notes.md', '/Marketing/Tasks']) {
          const refused = (await client.callTool({ name: 'write_file', arguments: { path, content: 'Injected.' } })) as ToolResult;
          expect(refused.isError, path).toBe(true);
          expect(refused.content[0]!.text, path).toBe(`This run can only change ${PATH}.`);
        }
        const node = nodeAt(PATH)!;
        const fixed = BROKEN.replace('status: doing!', 'status: in_progress');
        const wrote = (await client.callTool({ name: 'write_file', arguments: { path: PATH, content: fixed, baseVersion: node.versions.at(-1)!.version } })) as ToolResult;
        expect(wrote.isError, wrote.content[0]?.text).toBeFalsy();
        expect(textAt(PATH)).toBe(fixed);
        expect(nodeAt(PATH)!.versions.at(-1)!.createdBy).toMatchObject({ userId: alex.userId, agent: { id: 'otterflo', name: 'Otterflo' }, runId });
      } finally {
        await client.close();
      }
      // Its storage token writes the file's share root only.
      const access = t.storage.seenAccess.filter((seen) => seen.author.runId === runId).at(-1)!;
      expect(access.roots[marketing.rootId]).toEqual(expect.arrayContaining(['write']));
      expect(Object.entries(access.roots).filter(([, actions]) => (actions as string[]).includes('write')).map(([root]) => root)).toEqual([marketing.rootId]);

      await finish(runId, 'Set the status back to In progress.', [PATH]);
      expect(await runOf(runId)).toMatchObject({ status: 'finished', summary: 'Set the status back to In progress.', changedFiles: [PATH] });
      const version = nodeAt(PATH)!.versions.at(-1)!.version;
      const activity = (await alex.agent.get('/v1/tasks/MKT-1/activity').expect(200)).body as Json[];
      expect(activity.find((item) => item.type === 'version' && item.version === version)).toMatchObject({
        fixed: true,
        by: { userId: alex.userId, name: 'Alex Morgan', agent: { id: 'otterflo', name: 'Otterflo' } },
      });
      expect(activity.filter((item) => item.type === 'version' && item.version !== version).every((item) => item.fixed === undefined)).toBe(true);
      // Its edit waits for Keep or Rewind on the file, and in the Inbox as a review of its own: no chat
      // or task, its file instead (the web app opens the run in its run sheet).
      const review = await eventually(async () => {
        const reviews = (await alex.agent.get(`/v1/workspaces/${ws}/inbox/reviews?status=open`).expect(200)).body as Json[];
        return reviews.find((item) => item.runId === runId && item.kept !== null);
      });
      expect(review).toMatchObject({ kind: 'fix', chatId: null, taskId: null, path: PATH, files: 1, kept: 0, rewound: 0, handledAt: null });
      expect((await runOf(runId)).path).toBe(PATH);
    });

    it('answers 400 for a file that reads cleanly, once fixed or never broken', async () => {
      await eventually(async () => {
        const { rows } = await t.db.query(`SELECT error FROM task_index WHERE node_id = $1`, [nodeAt(PATH)!.id]);
        return rows[0] && rows[0].error === null ? true : undefined;
      });
      expect((await fix(alex, PATH).expect(400)).body.error.message).toBe(`${PATH} reads cleanly: there is nothing for Otterflo to fix.`);
      await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Clean task' }).expect(201);
      await fix(alex, '/Marketing/Tasks/MKT-2 Clean task.md').expect(400);
    });

    it('ends a run that could not fix the file with its one sentence, and changes nothing', async () => {
      await saveByHand(PATH, '---\nid: MKT-1\ntitle: Draft launch emails\nstatus: ???\n---\n\nThree emails.\n', { indexed: true });
      const failed = (await fix(alex, PATH).expect(201)).body.runId as string;
      const before = textAt(PATH);
      await finish(failed, "I can't tell which status you meant, so I left the file as it is.", []);
      expect(await runOf(failed)).toMatchObject({ kind: 'fix', status: 'finished', summary: "I can't tell which status you meant, so I left the file as it is.", changedFiles: [] });
      expect(textAt(PATH)).toBe(before);
    });
  });

  describe('who may fix what', () => {
    it("answers 404 to a member who can't see the file, and to someone outside the workspace", async () => {
      await fix(sam, PATH).expect(404);
      await fix(robin, PATH).expect(404);
      await fix(alex, '/Marketing/Tasks/Nothing here.md').expect(404);
    });

    it('answers 400 for a folder and for a file Otterflo reads as it is', async () => {
      await fix(alex, '/Marketing/Tasks').expect(400);
      await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
      const folder = nodeAt('/Marketing')!;
      await storage('POST', `/v1/files?parentId=${folder.id}&name=notes.md`, '# Notes\n');
      expect((await fix(alex, '/Marketing/notes.md').expect(400)).body.error.message).toMatch(/Fix with agent repairs task files, project\.md, design\.json and artboards/);
      await fix(alex, '').expect(400);
    });

    it("answers 403 while the workspace turns fix_file Off, and takes only Allowed or Off for it", async () => {
      // Allowed with no rule: the tool rules list it in the write group.
      const listed = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as Json;
      expect(listed.tools.find((tool: Json) => tool.tool === 'fix_file')).toMatchObject({ group: { id: 'write' }, default: 'allowed', takes: ['allowed', 'off'] });
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'fix_file', rule: 'ask' }).expect(400);
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'fix_file', rule: 'off' }).expect(200);
      expect((await fix(alex, PATH).expect(403)).body.error.message).toBe('Fix with agent is turned off in this workspace.');
      await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/fix_file`).expect(204);
    });
  });

  describe('project.md and designs', () => {
    it("fixes a project.md whose status can't be read", async () => {
      await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201);
      // Projects live in the team's projects/ folder (contracts/tasks-api.md, "The projects folder").
      const path = '/Marketing/Projects/Spring launch/project.md';
      await saveByHand(path, '---\nname: Spring launch\nstatus: sometime\n---\n');
      // A workspace that lets runs go only to Ask before changes: the fix runs in it, and its one
      // save still makes no card, since the button was the ask.
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'ask_before_changes' }).expect(200);
      const started = (await fix(alex, path).expect(201)).body.runId as string;
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: null }).expect(200);
      const context = await contextOf(started);
      expect(context.run).toMatchObject({ kind: 'fix', mode: 'ask_before_changes' });
      expect(context.rules).toMatchObject({ write_file: 'allowed', post_message: 'off' });
      expect(context.instruction).toContain('The status "sometime" isn\'t one Otterflo knows.');
      expect(context.instruction).toContain('target_date');
      expect(context.instruction).toMatch(/Its last version that read cleanly was version \d+:/);
      await finish(started, 'Set the status to Planned.', []);
    });

    it("fixes a design whose design.json won't read, and an artboard the cleanup had to strip", async () => {
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Marketing', name: 'social-posts', template: 'social-posts' }).expect(201)).body as Json;
      const manifest = `${made.path}/design.json`;
      // A design that reads cleanly has nothing to fix.
      await fix(alex, manifest).expect(400);
      await saveByHand(manifest, '{"format": 1, "order": [', { type: 'application/json' });
      const manifestRun = (await fix(alex, manifest).expect(201)).body.runId as string;
      const manifestContext = await contextOf(manifestRun);
      expect(manifestContext.instruction).toMatch(/design\.json isn't valid JSON \(.+\), so Otterflo reads the design as if it had none\./);
      expect(manifestContext.instruction).toContain('design.json is one JSON object');
      // Making a design writes design.json more than once (contracts/design.md, "Marked by design.json"), so the version varies.
      expect(manifestContext.instruction).toMatch(/Its last version that read cleanly was version \d+:/);
      await finish(manifestRun, 'Closed the order list.', []);

      // Artboard files are named after their artboards now: find the file by its node.
      const artboard = t.storage.pathOf(t.storage.nodes.get(made.artboards[0].nodeId)!);
      await fix(alex, artboard).expect(400);
      const html = textAt(artboard)!;
      await saveByHand(artboard, html.replace(/<\/div>\s*$/, '<script>alert(1)</script></div>'), { type: 'text/html' });
      const artboardRun = (await fix(alex, artboard).expect(201)).body.runId as string;
      const artboardContext = await contextOf(artboardRun);
      expect(artboardContext.instruction).toContain('The cleanup took out the <script> element');
      expect(artboardContext.instruction).toContain('exactly one root element');
      await finish(artboardRun, 'Took out the script.', []);
    });
  });
});
