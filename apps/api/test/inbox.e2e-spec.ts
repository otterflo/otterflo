// The Inbox's reviews: a person's runs that changed files (and task runs that put their task in
// review), with how many files they kept or rewound, the lines changed, and their "done" state.
// The test plays the runner, and saves files through the MCP server with the run's token,
// as the built-in agent does.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('the Inbox reviews (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let sam: Awaited<ReturnType<TestApp['signUp']>>;
  let general: Json;
  const clients: Client[] = [];

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const reviews = async (query = '', person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/inbox/reviews${query}`).expect(200)).body as Json[];
  const review = async (runId: string, query = '') => (await reviews(query)).find((item) => item.runId === runId);
  /** Waits for the run's changes to be counted (a run-ended listener does it). */
  const counted = (runId: string) => eventually(async () => {
    const item = await review(runId);
    return item && item.kept !== null ? item : undefined;
  });

  /** A chat run with the built-in agent that saves files through the MCP server, then ends. */
  const agentSaves = async (writes: Array<{ path: string; content: string; baseVersion?: number }>, changedFiles: string[]) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write the report', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    const nodes: Record<string, string> = {};
    for (const write of writes) {
      const result = (await client.callTool({ name: 'write_file', arguments: write })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBeFalsy();
      const saved = JSON.parse(result.content[0]!.text) as { path: string };
      nodes[saved.path] = saved.path;
    }
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Saved.', usage: ZERO, changedFiles });
    await waitForStatus(runId, 'finished');
    return { runId, chatId };
  };
  const nodeAt = async (path: string) => {
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/resolve?path=${encodeURIComponent(path)}`, { headers: { authorization: `Bearer ${token}` } });
    return ((await res.json()) as Json).id as string;
  };
  const keep = (nodeId: string, version: number, decision: 'kept' | 'rewound' = 'kept') =>
    alex.agent.put(`/v1/workspaces/${ws}/file-reviews/${nodeId}`).send({ version, decision }).expect(200);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    // The agent saves without asking, so no approval card holds its calls.
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'allowed', personal: true }).expect(200);
    // A file Alex wrote herself, before the run changes it.
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${general.rootId}&name=notes.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: 'x\ny\n',
    });
    expect(res.status).toBe(201);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it("lists a run's changes with the lines it changed, and how many files the person kept or rewound", async () => {
    const { runId, chatId } = await agentSaves(
      [
        { path: '/General/report.md', content: 'a\nb\n' },
        { path: '/General/report.md', content: 'a\nB\nc\n', baseVersion: 1 },
        { path: '/General/notes.md', content: 'x\nz\n', baseVersion: 1 },
      ],
      ['/General/report.md', '/General/notes.md', '/General/gone.md'],
    );
    // report.md: created by the run (3 lines); notes.md: one line changed. gone.md was never saved.
    expect(await counted(runId)).toEqual({
      runId,
      kind: 'chat',
      taskId: null,
      chatId,
      // The chat has no title yet (test/inbox-titles.e2e-spec.ts has the rest).
      title: null,
      path: null,
      agent: { id: 'otterflo', name: 'Otterflo' },
      status: 'finished',
      finishedAt: expect.any(String),
      files: 3,
      kept: 0,
      rewound: 0,
      lines: { added: 4, removed: 1 },
      doneAt: null,
      reviewedAt: null,
      handledAt: null,
      routine: null,
    });
    const report = await nodeAt('/General/report.md');
    const notes = await nodeAt('/General/notes.md');
    // An older version reviewed doesn't count for this run's version.
    await keep(report, 1);
    expect(await review(runId)).toMatchObject({ kept: 0, rewound: 0 });
    await keep(report, 2);
    await keep(notes, 2, 'rewound');
    expect(await review(runId)).toMatchObject({ kept: 1, rewound: 1, reviewedAt: null, handledAt: null });
    // A file the run lists but never saved can't be reviewed: it stays open until marked done.
    expect((await reviews('?status=open')).map((item) => item.runId)).toContain(runId);
    expect((await reviews('?status=handled')).map((item) => item.runId)).not.toContain(runId);

    // Done, per person: only Alex marks her own.
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [runId] }).expect(200)).body).toEqual({ runIds: [] });
    await sam.agent.delete(`/v1/workspaces/${ws}/inbox/done/${runId}`).expect(404);
    expect(await reviews('', sam)).toEqual([]);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [runId, runId] }).expect(200)).body).toEqual({ runIds: [runId] });
    expect((await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: [runId] }).expect(200)).body).toEqual({ runIds: [] });
    const done = (await review(runId, '?status=handled'))!;
    expect(done.doneAt).toEqual(expect.any(String));
    expect(done.handledAt).toBe(done.doneAt);
    expect((await reviews('?status=open')).map((item) => item.runId)).not.toContain(runId);
    // Handled today, and not yet tomorrow.
    expect((await reviews(`?status=handled&since=${new Date(Date.now() - 60_000).toISOString()}`)).map((item) => item.runId)).toContain(runId);
    expect(await reviews(`?status=handled&since=${new Date(Date.now() + 60_000).toISOString()}`)).toEqual([]);
    // Undo puts it back.
    await alex.agent.delete(`/v1/workspaces/${ws}/inbox/done/${runId}`).expect(204);
    expect(await review(runId)).toMatchObject({ doneAt: null, handledAt: null });

    // Validation.
    await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({}).expect(400);
    await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ runIds: ['nope'] }).expect(400);
    await alex.agent.get(`/v1/workspaces/${ws}/inbox/reviews?status=bogus`).expect(400);
    await alex.agent.get(`/v1/workspaces/${ws}/inbox/reviews?limit=201`).expect(400);
    await alex.agent.delete(`/v1/workspaces/${ws}/inbox/done/nope`).expect(404);
  });

  it('counts a review as handled once every file is kept or rewound, and Mark all done takes the rest', async () => {
    const solo = await agentSaves([{ path: '/General/solo.md', content: 'one\n' }], ['/General/solo.md']);
    expect(await counted(solo.runId)).toMatchObject({ files: 1, kept: 0, lines: { added: 1, removed: 0 }, handledAt: null });
    await keep(await nodeAt('/General/solo.md'), 1);
    const handled = (await review(solo.runId))!;
    expect(handled).toMatchObject({ kept: 1, doneAt: null, reviewedAt: expect.any(String) });
    expect(handled.handledAt).toBe(handled.reviewedAt);

    // A task run that put its task in review, with no file changed: a review too.
    const team = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body as Json;
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, title: 'Plan the launch' }).expect(201)).body.id as string;
    const taskRun = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body as Json;
    await emit(taskRun.id, 'run.started', {});
    await emit(taskRun.id, 'run.finished', { status: 'finished', summary: 'Planned.', usage: ZERO, changedFiles: [] });
    await waitForStatus(taskRun.id, 'finished');
    expect(await review(taskRun.id)).toMatchObject({ kind: 'task', taskId, files: 0, kept: null, lines: null, handledAt: null });

    // Mark all done: every review still open, and none already handled.
    const open = (await reviews('?status=open')).map((item) => item.runId);
    expect(open).toContain(taskRun.id);
    expect(open).not.toContain(solo.runId);
    const marked = (await alex.agent.post(`/v1/workspaces/${ws}/inbox/done`).send({ all: true }).expect(200)).body.runIds as string[];
    expect(marked.sort()).toEqual(open.sort());
    expect(await reviews('?status=open')).toEqual([]);
    expect((await review(solo.runId))!.doneAt).toBeNull();
  });

  it('counts only the versions a run saved, when another run of the same person and agent overlaps it', async () => {
    // Two chat runs with the built-in agent for Alex, going at once, both saving shared.md.
    const start = async () => {
      const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
      const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write it', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const { mcp } = await contextOf(runId);
      await emit(runId, 'run.started', {});
      await waitForStatus(runId, 'running');
      const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
      const write = async (content: string, baseVersion?: number) => {
        const result = (await client.callTool({ name: 'write_file', arguments: { path: '/General/shared.md', content, baseVersion } })) as { isError?: boolean };
        expect(result.isError).toBeFalsy();
      };
      return { runId, write };
    };
    const first = await start();
    const second = await start();
    await first.write('one\n');
    await second.write('one\ntwo\nthree\n', 1);
    // Each version names the run whose token saved it.
    const versions = t.storage.nodes.get(await nodeAt('/General/shared.md'))!.versions;
    expect(versions.map((version) => version.createdBy.runId)).toEqual([first.runId, second.runId]);

    for (const { runId } of [first, second]) {
      await emit(runId, 'run.finished', { status: 'finished', summary: 'Saved.', usage: ZERO, changedFiles: ['/General/shared.md'] });
      await waitForStatus(runId, 'finished');
    }
    const changes = async (runId: string) => {
      await counted(runId);
      return (await t.db.query(`SELECT file_changes FROM runs WHERE id = $1`, [runId])).rows[0].file_changes as Json;
    };
    // Same person, same agent, same minutes: only the run id tells them apart.
    expect((await changes(first.runId)).files).toEqual([expect.objectContaining({ path: '/General/shared.md', version: 1, baseVersion: 0, added: 1, removed: 0 })]);
    expect((await changes(second.runId)).files).toEqual([expect.objectContaining({ path: '/General/shared.md', version: 2, baseVersion: 1, added: 2, removed: 0 })]);
  });
});
