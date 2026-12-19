// remember and recall (contracts/memory.md, "MCP tools"): the scope a caller names, within its reach;
// the audience rule as a run's evidence decides it (a private chat, a shared chat, someone's own
// account, a local session); Ask first; Never stored; recall as the person within the run's reach,
// with task runs' summaries in history and `recall.used` recorded for hidden parts; the file tools
// refusing memory files. The suite plays the runner (runs' events, and MCP calls on run tokens) and
// local sessions (API keys). No model is called.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; _meta?: Json };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('remember and recall (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner. */
  let alex: Person;
  /** Admin. */
  let sam: Person;
  /** Fernway and Coppervale. */
  let dana: Person;
  /** Fernway only. */
  let jordan: Person;
  /** Coppervale only. */
  let casey: Person;
  let fernway: Json;
  let coppervale: Json;
  let hearth: Json;
  let project: Json;
  let fernTask: string;
  let hearthTask: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const statusOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status as string;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  /** A run going, with an MCP client on its run token, as the runner would have. */
  const started = async (runId: string): Promise<Client> => {
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await statusOf(runId)) === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    return client;
  };
  /** A local session: the person's API key on the public MCP server. */
  const local = async (person: Person): Promise<Client> => {
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${person.key}` } } }));
    return client;
  };
  /** A chat (shared before its run starts when `share` is given) and a run of the built-in agent in it. */
  const chatRun = async (person: Person, content: string, share?: Person[]) => {
    const chatId = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    if (share) {
      await person.agent
        .put(`/v1/chats/${chatId}/members`)
        .send({ people: share.map((who) => ({ userId: who.userId, access: 'reply' })) })
        .expect(200);
    }
    const runId = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    return { chatId, runId, client: await started(runId) };
  };
  const taskRun = async (person: Person, taskId: string) => {
    const runId = (await person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    return { runId, client: await started(runId) };
  };
  const call = async (client: Client, name: string, args: Json) => (await client.callTool({ name, arguments: args })) as ToolResult;
  const ok = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const failed = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBe(true);
    return result.content[0]!.text;
  };
  const toolNames = async (client: Client) => (await client.listTools()).tools.map((tool) => tool.name);
  /** A file's text as storage has it now, or null; in one share root when given (each person's Private is "/Private"). */
  const fileText = (path: string, rootId?: string): string | null => {
    const node = [...t.storage.nodes.values()].find(
      (n) => n.workspaceId === ws && !n.deleted && n.kind === 'file' && (!rootId || n.rootId === rootId) && t.storage.pathOf(n).toLowerCase() === path.toLowerCase(),
    );
    return node ? node.versions.at(-1)!.content.toString('utf8') : null;
  };
  const privateRootOf = async (person: Person) => (await t.db.query(`SELECT root_id FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [ws, person.userId])).rows[0]?.root_id as string;
  const notes = async (memoryId: string) => (await t.db.query(`SELECT * FROM memory_notes WHERE memory_id = $1`, [memoryId])).rows as Json[];

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme Studio')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'admin');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    jordan = await join(await t.signUp('Jordan Carter'), 'member');
    casey = await join(await t.signUp('Casey Foster'), 'member');
    const team = async (name: string, color: string, people: Person[]) => {
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
      for (const person of people) await alex.agent.post(`/v1/workspaces/${ws}/teams/${made.id}/members`).send({ userId: person.userId }).expect(204);
      return made;
    };
    fernway = await team('Fernway', 'indigo', [dana, jordan]);
    coppervale = await team('Coppervale', 'orange', [dana, casey]);
    hearth = await team('Hearth & Co.', 'red', []);
    // Runs need a model to start; none is called.
    await alex.agent
      .post(`/v1/workspaces/${ws}/model-providers`)
      .send({ provider: 'openai-compatible', label: 'Scripted', baseUrl: 'http://127.0.0.1:9999/v1', models: ['scripted-model'] })
      .expect(201);
    project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: fernway.id, name: 'Spring launch' }).expect(201)).body;
    fernTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: fernway.id, projectId: project.id, title: 'Write the launch announcement' }).expect(201)).body.id;
    hearthTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: hearth.id, title: 'Schedule the holiday drop emails' }).expect(201)).body.id;
    // Hearth & Co. asks first (contracts/memory.md, "Ask first").
    await t.db.query(`INSERT INTO team_memory_settings (team_id, workspace_id, mode) VALUES ($1, $2, 'ask')`, [hearth.id, ws]);
    // Every person's Private, as their first storage token makes it.
    for (const person of [alex, sam, dana, jordan, casey]) await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    // The file tools write and restore without asking, so their refusals show.
    await allowKeyWrites(alex.agent, ws, ['write_file', 'restore_version']);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  let launch: string;
  let fernRun: { runId: string; client: Client };

  it('lists remember and recall while memory is on, and no forget tool', async () => {
    fernRun = await taskRun(alex, fernTask);
    const names = await toolNames(fernRun.client);
    expect(names).toEqual(expect.arrayContaining(['remember', 'recall']));
    expect(names.some((name) => /forget|memory_settings/.test(name))).toBe(false);
    // Memory off: neither tool is listed.
    await t.db.query(`INSERT INTO memory_settings (workspace_id, enabled) VALUES ($1, false)`, [ws]);
    expect(await toolNames(fernRun.client)).not.toContain('remember');
    expect(await toolNames(fernRun.client)).not.toContain('recall');
    await t.db.query(`DELETE FROM memory_settings WHERE workspace_id = $1`, [ws]);
    expect(await toolNames(fernRun.client)).toContain('remember');
  });

  it("saves a task run's fact to its teamspace and its project, with a note on the task, and knows it the second time", async () => {
    const saved = ok(await call(fernRun.client, 'remember', { text: 'Launch day is December 15, 2026.', scope: 'team', kind: 'date', reason: 'The plan says so.' }));
    expect(saved).toMatchObject({ status: 'saved', memory: { text: 'Launch day is December 15, 2026.', scope: 'team', where: 'Fernway', kind: 'date' } });
    expect(saved.memory.url).toContain(`/guide#memory-${saved.memory.id}`);
    launch = saved.memory.id;
    expect(fileText('/Fernway/MEMORY.md')).toContain(`- Launch day is December 15, 2026. <!-- id=${launch} since=`);
    expect(fileText('/Fernway/MEMORY.md')).toContain(`source=run:${fernRun.runId}`);
    expect(await notes(launch)).toEqual([expect.objectContaining({ action: 'saved', task_id: fernTask, run_id: fernRun.runId, user_id: alex.userId, scope: 'team' })]);
    // The same fact again is known, not saved twice.
    expect(ok(await call(fernRun.client, 'remember', { text: 'Launch day is December 15, 2026.', scope: 'team' }))).toMatchObject({ status: 'known', memory: { id: launch } });
    // The task's project, when the call names none.
    const inProject = ok(await call(fernRun.client, 'remember', { text: 'Jordan Carter approves anything public before it goes out.', scope: 'project', kind: 'routine' }));
    expect(inProject).toMatchObject({ status: 'saved', memory: { scope: 'project', where: 'Fernway · Spring launch' } });
    const folder = (await t.db.query(`SELECT path FROM project_index WHERE id = $1`, [project.id])).rows[0].path as string;
    expect(fileText(`${folder}/MEMORY.md`)).toContain('Jordan Carter approves anything public');
  });

  it('moves a changed fact to Past with replaces', async () => {
    const changed = ok(await call(fernRun.client, 'remember', { text: 'Launch day is December 29, 2026.', scope: 'team', kind: 'date', replaces: launch }));
    expect(changed.status).toBe('saved');
    const text = fileText('/Fernway/MEMORY.md')!;
    expect(text).toMatch(/## Past\n\n- Launch day is December 15, 2026\. <!-- id=m_\w+ since=\d{4}-\d{2}-\d{2} until=/);
    expect(text).toContain(`replaces=${launch}`);
    expect((await notes(changed.memory.id))[0]).toMatchObject({ action: 'replaced', was: 'Launch day is December 15, 2026.' });
    launch = changed.memory.id;
    // A replaces that isn't a current memory there is refused.
    expect(failed(await call(fernRun.client, 'remember', { text: 'Launch day is December 30, 2026.', scope: 'team', replaces: 'm_0000000000' }))).toContain("isn't a current memory");
  });

  it("keeps a task run to its task's place: no other teamspace, nothing personal", async () => {
    expect(failed(await call(fernRun.client, 'remember', { text: 'Captions use sentence case.', scope: 'team', team: 'Coppervale' }))).toBe(
      "This run works in Fernway, so it can't remember things for Coppervale.",
    );
    expect(failed(await call(fernRun.client, 'remember', { text: 'Alex likes short answers.', scope: 'personal' }))).toContain("A task run's work is Fernway's");
  });

  it('never stores a secret, and never returns a key a person pasted into a memory file', async () => {
    const refused = await call(fernRun.client, 'remember', { text: 'The deploy token is ghp_abcdefghijklmnopqrstuvwxyz0123456789.', scope: 'team' });
    expect(failed(refused)).toBe("That looks like a password or key, so Otterflo won't remember it. Keep secrets in Settings › Secrets.");
    expect(refused._meta).toMatchObject({ otterflo: { error: 'memory_refused' } });
    expect(fileText('/Fernway/MEMORY.md')).not.toContain('ghp_');
    expect(failed(await call(fernRun.client, 'remember', { text: 'Dana Brooks was diagnosed with the flu.', scope: 'team' }))).toBe(
      "Otterflo doesn't remember health, money or HR details about people.",
    );
    // A person pastes a key into the file by hand: indexed as secret, never returned to an agent.
    const node = [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === '/Fernway/MEMORY.md')!;
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${node.id}/content?baseVersion=${node.versions.at(-1)!.version}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: fileText('/Fernway/MEMORY.md')!.replace('## Past', '- Staging password: Tr0ub4dor-Launch-77x\n\n## Past'),
    });
    expect(res.status).toBeLessThan(300);
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM memory_facts WHERE secret AND text LIKE 'Staging password%'`)).rowCount ? true : undefined));
    const recalled = ok(await call(fernRun.client, 'recall', { query: 'staging password', in: ['memories'] }));
    expect(JSON.stringify(recalled)).not.toContain('Tr0ub4dor');
  });

  it('suggests where the teamspace asks first', async () => {
    const run = await taskRun(alex, hearthTask);
    const suggested = ok(await call(run.client, 'remember', { text: 'Holiday drop emails go out before 9 a.m. Eastern.', scope: 'team', kind: 'decision' }));
    expect(suggested).toEqual({ status: 'suggested', suggestionId: expect.any(String), message: 'Hearth & Co. asks first: someone there adds it or not. Carry on.' });
    expect((await t.db.query(`SELECT status, "from", scope_key, asker_id FROM memory_suggestions WHERE id = $1`, [suggested.suggestionId])).rows[0]).toEqual({
      status: 'pending',
      from: 'remember',
      scope_key: `team:${hearth.id}`,
      asker_id: alex.userId,
    });
    expect(fileText('/Hearth & Co./MEMORY.md')).toBeNull();
    await emit(run.runId, 'run.finished', { status: 'finished', summary: 'Scheduled.', usage: ZERO, changedFiles: [] });
  });

  let weekly: string;

  it('keeps a fact from a private chat personal, with Share; personal scope saves to Private', async () => {
    const chat = await chatRun(alex, 'Keep my weekly updates short');
    const kept = ok(await call(chat.client, 'remember', { text: 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.', scope: 'team', team: 'Fernway', kind: 'routine' }));
    expect(kept).toMatchObject({ status: 'saved_for_person', memory: { scope: 'personal', where: 'Just for you' } });
    expect(kept.message).toBe('Saved for Alex Morgan only: this chat is private. Alex can share it with Fernway.');
    expect(fileText('/Fernway/MEMORY.md') ?? '').not.toContain('Dana Brooks reviews');
    const own = fileText('/Private/MEMORY.md', await privateRootOf(alex))!;
    expect(own).toContain(`shareTo=team:${fernway.id}`);
    expect((await notes(kept.memory.id))[0]).toMatchObject({ action: 'kept_personal', chat_id: chat.chatId, share_to: `team:${fernway.id}` });
    const personal = ok(await call(chat.client, 'remember', { text: 'Alex wants weekly updates as three bullets, no tables.', scope: 'personal', kind: 'preference' }));
    expect(personal).toMatchObject({ status: 'saved', memory: { scope: 'personal', where: 'Just for you' } });
    weekly = personal.memory.id;
    // The person's own memories are recalled in their private chat.
    const recalled = ok(await call(chat.client, 'recall', { query: 'weekly updates', in: ['memories'] }));
    expect(recalled.memories.map((memory: Json) => memory.id)).toContain(weekly);
  });

  it("keeps what came from someone's own account theirs for good, without Share, even in a shared chat", async () => {
    const chat = await chatRun(alex, 'Check my mail for the Fernway calls', [sam]);
    // The run used Alex's own mail account (as `plugin.used` records it).
    const account = (
      await t.db.query(
        `INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES (gen_random_uuid(), $1, 'gmail', 'direct', 'person', $2, 'alex@acme.example', 'Alex''s Gmail') RETURNING id`,
        [ws, alex.userId],
      )
    ).rows[0].id as string;
    await t.db.query(`INSERT INTO run_roots (run_id, seq, kind, ref, roots, plugins) VALUES ($1, 90, 'step', 'plugin', '{}', ARRAY[$2]::uuid[])`, [chat.runId, account]);
    const kept = ok(await call(chat.client, 'remember', { text: "Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.", scope: 'team', team: 'Fernway' }));
    expect(kept.status).toBe('saved_for_person');
    expect(kept.message).toBe('Saved for Alex Morgan only: it came from something only they can see.');
    const line = fileText('/Private/MEMORY.md', await privateRootOf(alex))!.split('\n').find((l) => l.includes("Jordan Carter's assistant"))!;
    expect(line).toContain('hidden=1');
    expect(line).not.toContain('shareTo=');
    expect((await notes(kept.memory.id))[0]).toMatchObject({ user_id: alex.userId, hidden: true });
    // A shared chat keeps nothing personal: not by name, not by recall.
    expect(failed(await call(chat.client, 'remember', { text: 'Alex likes short answers.', scope: 'personal' }))).toContain('Other people read this chat');
    const recalled = ok(await call(chat.client, 'recall', { query: 'weekly updates bullets', in: ['memories'] }));
    expect(recalled.memories).toEqual([]);
  });

  it("keeps a local session's team facts its person's, with Share", async () => {
    const client = await local(alex);
    const kept = ok(await call(client, 'remember', { text: 'Paid social pushes Trail, billed yearly.', scope: 'team', team: 'Fernway' }));
    expect(kept.status).toBe('saved_for_person');
    expect(kept.message).toBe('Saved for Alex Morgan only: this conversation is theirs alone. Alex can share it with Fernway.');
    expect(fileText('/Fernway/MEMORY.md') ?? '').not.toContain('Paid social pushes Trail');
  });

  it('recalls memories and history as the person, within reach, and records what it returned', async () => {
    // Fernway's task run ends with a summary: search finds it as a run (contracts/memory.md, "recall").
    await emit(fernRun.runId, 'message.completed', { text: 'Done.' });
    await emit(fernRun.runId, 'run.finished', { status: 'finished', summary: 'Moved launch day and every date after it to December 29.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM search_documents WHERE kind = 'run' AND source_id = $1`, [fernRun.runId])).rowCount ? true : undefined), 15_000);

    const jordanChat = await chatRun(jordan, 'When is launch day?');
    const found = ok(await call(jordanChat.client, 'recall', { query: 'When is launch day?' }));
    expect(found.memories[0]).toMatchObject({ id: launch, text: 'Launch day is December 29, 2026.', where: 'Fernway', until: null });
    expect(found.memories[0].source.title).toContain(`run on ${fernTask}`);
    expect(found.memories.some((memory: Json) => memory.text.includes('December 15'))).toBe(false);
    expect(found.history).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'run', taskId: fernTask, title: expect.stringContaining(`run on ${fernTask}`) })]));
    expect(found.history.find((item: Json) => item.kind === 'run').passage).toContain('December 29');
    expect(found.note).toBe('Link what you use with its url.');
    // What it returned counts as used: a step named recall with Fernway's folder.
    await eventually(async () => {
      const rows = (await t.db.query(`SELECT roots FROM run_roots WHERE run_id = $1 AND ref = 'recall'`, [jordanChat.runId])).rows;
      return rows.some((row) => row.roots.includes(fernway.root_id ?? fernway.rootId)) ? true : undefined;
    });
    // Past facts only when asked, with their until.
    const past = ok(await call(jordanChat.client, 'recall', { query: 'launch day', in: ['memories'], past: true }));
    expect(past.memories.find((memory: Json) => memory.text.includes('December 15'))).toMatchObject({ until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    // Jordan can't reach Coppervale.
    expect(failed(await call(jordanChat.client, 'recall', { query: 'captions', team: 'Coppervale' }))).toContain("can't remember things for Coppervale");
  });

  it("never recalls a teamspace's memories for someone outside it, nor another person's", async () => {
    // Casey (Coppervale only) asks for Fernway's launch day: nothing.
    const caseyChat = await chatRun(casey, 'When is the launch?');
    const found = ok(await call(caseyChat.client, 'recall', { query: 'launch day December' }));
    expect(found.memories).toEqual([]);
    expect(JSON.stringify(found)).not.toContain('December 29');
    // Sam (an admin, every folder) in his own private chat: none of Alex's personal memories.
    const samChat = await chatRun(sam, 'What do you remember about Alex?');
    const sams = ok(await call(samChat.client, 'recall', { query: 'Alex weekly updates bullets tables', in: ['memories'] }));
    expect(sams.memories.map((memory: Json) => memory.id)).not.toContain(weekly);
  });

  it("records the person's root when a private chat's recall returns a hidden memory", async () => {
    const chat = await chatRun(alex, 'Who books the Fernway calls?');
    const found = ok(await call(chat.client, 'recall', { query: "Jordan's assistant books calls", in: ['memories'] }));
    expect(found.memories.some((memory: Json) => memory.text.includes("Jordan Carter's assistant"))).toBe(true);
    const root = await privateRootOf(alex);
    await eventually(async () => {
      const rows = (await t.db.query(`SELECT roots FROM run_roots WHERE run_id = $1 AND ref = 'recall'`, [chat.runId])).rows;
      return rows.some((row) => row.roots.includes(root)) ? true : undefined;
    });
  });

  it('forgets for good: a forgotten fact is neither recalled nor learned again', async () => {
    const { MemoryFilesService } = await import('../src/memory/services/memory-files.service.js');
    const { MemoryIndexService } = await import('../src/memory/services/memory-index.service.js');
    const files = t.app.get(MemoryFilesService);
    const index = t.app.get(MemoryIndexService);
    const run = await taskRun(alex, fernTask);
    const text = 'Fernway ships builds on Wednesdays.';
    const saved = ok(await call(run.client, 'remember', { text, scope: 'team' }));
    // Forget, as a person's Forget does: the line out of the file, a tombstone with its fingerprint.
    const target = await files.target(ws, { scope: 'team', teamId: fernway.id, projectId: null, userId: null });
    const before = await files.read(target);
    await files.write(target, [{ op: 'remove', id: saved.memory.id }], { userId: alex.userId, name: 'Alex Morgan', agent: null });
    await t.db.query(
      `INSERT INTO memory_forgotten (workspace_id, scope_key, node_id, memory_id, fingerprint, section, version_before, forgotten_by) VALUES ($1, $2, $3, $4, $5, 'current', $6, $7)`,
      [ws, `team:${fernway.id}`, before.nodeId, saved.memory.id, index.fingerprint(text), before.version, alex.userId],
    );
    expect(ok(await call(run.client, 'recall', { query: 'ships builds Wednesdays', in: ['memories'] })).memories).toEqual([]);
    expect(failed(await call(run.client, 'remember', { text, scope: 'team' }))).toContain('Someone forgot that');
    expect(fileText('/Fernway/MEMORY.md')).not.toContain('ships builds on Wednesdays');
    await emit(run.runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
  });

  it('refuses memory files to the file tools, and leaves any other MEMORY.md alone', async () => {
    const chat = await chatRun(alex, 'Tidy the Fernway notes');
    expect(failed(await call(chat.client, 'write_file', { path: '/Fernway/MEMORY.md', content: '- Launch day is never.\n' }))).toBe(
      '/Fernway/MEMORY.md is what Otterflo remembers for Fernway. Suggest a change with remember.',
    );
    const folder = (await t.db.query(`SELECT path FROM project_index WHERE id = $1`, [project.id])).rows[0].path as string;
    expect(failed(await call(chat.client, 'write_file', { path: `${folder}/MEMORY.md`, content: 'x' }))).toContain('remembers for Spring launch');
    expect(failed(await call(chat.client, 'write_file', { path: '/Private/MEMORY.md', content: 'x' }))).toContain('remembers for you');
    expect(failed(await call(chat.client, 'restore_version', { path: '/Fernway/MEMORY.md', version: 1 }))).toContain('Suggest a change with remember');
    expect(fileText('/Fernway/MEMORY.md')).toContain('Launch day is December 29, 2026.');
    ok(await call(chat.client, 'write_file', { path: '/Fernway/Notes/MEMORY.md', content: '- Just notes.\n' }));
    expect(fileText('/Fernway/Notes/MEMORY.md')).toBe('- Just notes.\n');
    // An ordinary MEMORY.md is no memory.
    expect((await t.db.query(`SELECT 1 FROM memory_files WHERE path = '/Fernway/Notes/MEMORY.md'`)).rowCount).toBe(0);
  });

  it('lists no tools when memory is off on the server', async () => {
    // Settings › Memory off for the workspace: the tools go from a local session too.
    const client = await local(dana);
    expect(await toolNames(client)).toEqual(expect.arrayContaining(['remember', 'recall']));
    await t.db.query(`INSERT INTO memory_settings (workspace_id, enabled) VALUES ($1, false)`, [ws]);
    expect(await toolNames(client)).not.toContain('recall');
    await t.db.query(`DELETE FROM memory_settings WHERE workspace_id = $1`, [ws]);
  });
});
