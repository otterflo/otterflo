// What a run loads of memory at its start (contracts/memory.md, "Run start", "Which scopes a run
// reads"): "What Otterflo remembers" in the run's AGENTS.md, after the instructions and before the
// map, and the workspace's MEMORY.md beside it; personal memories only in a chat nobody else
// reads, hidden ones never at a run's start; a task run its task's teamspace and project only;
// a person's own AGENTS.md (the desktop app's) with theirs, hidden ones included; never a secret,
// past or forgotten fact; the budget; memory off; what a run loaded, and the roots it drew on as
// used from its start. Acme Studio: Alex (owner), Dana (Fernway, Coppervale), Jordan (Fernway's
// client), Casey (Coppervale's client). The test plays the runner; no model is called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const SECTION = '## What Otterflo remembers';

describe('memory at a run start (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let dana: Person;
  let jordan: Person;
  let casey: Person;
  let fernway: Json;
  let coppervale: Json;
  let spring: { id: string; path: string; nodeId: string };
  let alexPrivate: string;
  const nodes = new Map<string, { id: string; version: number }>();

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const join = async (person: Person, teams: Json[]) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    for (const team of teams) await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
  };
  const sessionToken = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as { token: string; myFilesRootId: string | null };
  /** Writes a file as `person`: made the first time, a new version after. */
  const write = async (person: Person, parentId: string, name: string, content: string) => {
    const { token } = await sessionToken(person);
    const key = `${parentId}/${name}`;
    const known = nodes.get(key);
    const res = known
      ? await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${known.id}/content?baseVersion=${known.version}`, { method: 'PUT', headers: { ...bearer(token), 'content-type': 'text/markdown' }, body: content })
      : await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'text/markdown' }, body: content });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const body = (await res.json()) as Json;
    nodes.set(key, { id: body.node.id, version: body.version.version });
    return body.node as Json;
  };
  /** Waits until the memory index holds a fact (or no longer does). */
  const indexed = (text: string, present = true) =>
    eventually(async () => {
      const rows = await t.db.query(`SELECT 1 FROM memory_facts WHERE workspace_id = $1 AND text = $2`, [ws, text]);
      return (rows.rowCount! > 0) === present ? true : undefined;
    }, 15_000);
  const contextOf = async (runId: string): Promise<Json> => (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: bearer(AGENTS_TOKEN) })).json()) as Json;
  const fileOf = (context: Json, path: string): string | null => ((context.agentFiles?.files ?? []) as Json[]).find((file) => file.path === path)?.content ?? null;
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const finish = async (person: Person, runId: string) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await person.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
  };
  /** A chat of `person`'s, shared with `others`, and its first run's AGENTS.md (the run is finished after). */
  const chatRun = async (person: Person, content: string, others: Person[] = []) => {
    const chat = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Memory' }).expect(201)).body.id as string;
    if (others.length) await person.agent.put(`/v1/chats/${chat}/members`).send({ people: others.map((other) => ({ userId: other.userId, access: 'reply' })) }).expect(200);
    const runId = (await person.agent.post(`/v1/chats/${chat}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const context = await contextOf(runId);
    await finish(person, runId);
    return { runId, context, agents: fileOf(context, 'AGENTS.md') ?? '', chat };
  };
  const deviceFiles = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/agent-files`).expect(200)).body.files as Json[];
  const sectionOf = (agents: string) => {
    const start = agents.indexOf(SECTION);
    if (start < 0) return '';
    const end = agents.indexOf('\n## ', start + SECTION.length);
    return agents.slice(start, end < 0 ? undefined : end);
  };

  const FERNWAY = (alexId: string) =>
    [
      '# What Otterflo remembers',
      '',
      '- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 kind=date replaces=m_9d1x7e4t2b -->',
      `- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. <!-- id=m_8f3k2q9x0a since=2026-11-20 confirmedBy=user:${alexId} kind=routine -->`,
      '- The admin password is Tr4il-Launch-99.',
      '- Paid social pushes Trail, billed yearly.',
      '',
      '## Past',
      '',
      '- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 until=2026-12-08 kind=date -->',
      '',
    ].join('\n');
  const COPPERVALE = ['# What Otterflo remembers', '', '- Captions use sentence case, never Title Case. <!-- id=m_3k8d2q7w1z since=2026-12-01 kind=preference -->', '- Coppervale invoices go out on the 15th.', ''].join('\n');
  const PROJECT = '# What Otterflo remembers\n\n- Jordan Carter approves anything public before it goes out. <!-- id=m_2c7w5n1r8e since=2026-11-04 kind=routine -->\n';
  const PRIVATE = [
    '# What Otterflo remembers',
    '',
    '- Alex wants weekly updates as three bullets, no tables. <!-- id=m_4hd8s0v3ka since=2026-12-02 kind=preference -->',
    "- Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only. <!-- id=m_5nx1c7h2pe since=2026-12-05 kind=routine hidden=1 -->",
    '',
  ].join('\n');
  const WORKSPACE = '# What Otterflo remembers\n\n- Acme Studio invoices client work on the 1st of each month. <!-- id=m_1r4v6n8c2t since=2026-10-01 kind=routine -->\n';

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    fernway = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Fernway', color: 'violet' }).expect(201)).body;
    coppervale = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Coppervale', color: 'red' }).expect(201)).body;
    dana = await t.signUp('Dana Brooks');
    jordan = await t.signUp('Jordan Carter');
    casey = await t.signUp('Casey Foster');
    await join(dana, [fernway, coppervale]);
    await join(jordan, [fernway]);
    await join(casey, [coppervale]);
    spring = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: fernway.id, name: 'Spring launch' }).expect(201)).body;
    alexPrivate = (await sessionToken(alex)).myFilesRootId!;

    await write(alex, fernway.rootId, 'MEMORY.md', FERNWAY(alex.userId));
    await write(alex, coppervale.rootId, 'MEMORY.md', COPPERVALE);
    await write(alex, spring.nodeId, 'MEMORY.md', PROJECT);
    await write(alex, alexPrivate, 'MEMORY.md', PRIVATE);
    const { MemoryFilesService } = await import('../src/memory/services/memory-files.service.js');
    await t.app.get(MemoryFilesService).saveWorkspace(ws, WORKSPACE, 0, { userId: alex.userId, name: 'Alex Morgan', agent: null }, null);
    for (const text of [
      'Launch day is December 29, 2026.',
      'Captions use sentence case, never Title Case.',
      'Jordan Carter approves anything public before it goes out.',
      'Alex wants weekly updates as three bullets, no tables.',
      'Acme Studio invoices client work on the 1st of each month.',
    ]) {
      await indexed(text);
    }
    // The project's file is a project's: its project.md is beside it.
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM memory_files WHERE workspace_id = $1 AND scope = 'project' AND project_id = $2`, [ws, spring.id])).rowCount ? true : undefined), 15_000);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("loads a private chat's teamspaces, the workspace's and its person's own, never a secret, past or hidden fact", async () => {
    const { runId, context, agents } = await chatRun(alex, 'Write the Fernway update for Friday.');
    const section = sectionOf(agents);
    expect(section).toContain('### Fernway\n');
    expect(section).toContain('- Launch day is December 29, 2026. (since 2026-12-08) [m_7q2x9k4d1w]');
    expect(section).toContain('- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. (since 2026-11-20, confirmed) [m_8f3k2q9x0a]');
    expect(section).toContain('### Coppervale\n');
    expect(section).toContain('### Acme Studio\n- Acme Studio invoices client work on the 1st of each month.');
    expect(section).toContain('### Just for you\n- Alex wants weekly updates as three bullets, no tables.');
    expect(section).toContain('For more, or for what used to be true, use recall; to save something new, use remember.');
    // After the instructions, before the map.
    expect(agents.indexOf(SECTION)).toBeLessThan(agents.indexOf('## The workspace map'));
    expect(agents.indexOf('## Your access')).toBeLessThan(agents.indexOf(SECTION));
    // Never a secret, a past fact, a hidden one; a project's only when the words match.
    for (const never of ['Tr4il-Launch-99', 'December 15', 'assistant books', 'approves anything public']) expect(agents).not.toContain(never);
    // The workspace's MEMORY.md beside it, read only, and the CLAUDE.md line.
    expect(fileOf(context, 'MEMORY.md')).toContain('Acme Studio invoices client work on the 1st of each month.');
    expect(fileOf(context, 'MEMORY.md')!.startsWith('<!-- Generated by Otterflo.')).toBe(true);
    expect(fileOf(context, 'CLAUDE.md')).toContain('Facts Otterflo remembers are in AGENTS.md; save new ones with remember, never by editing a MEMORY.md.');

    // What it loaded, and the folders it drew on as used from its start (not Alex's Private: personal memories count as nothing).
    const loaded = (await t.db.query(`SELECT memory_ids, chars, hidden FROM run_memories WHERE run_id = $1`, [runId])).rows[0] as Json;
    expect(loaded.memory_ids).toEqual(expect.arrayContaining(['m_7q2x9k4d1w', 'm_4hd8s0v3ka', 'm_1r4v6n8c2t']));
    expect(loaded.memory_ids).not.toContain('m_5nx1c7h2pe');
    expect(loaded.hidden).toBe(false);
    const roots = (await t.db.query(`SELECT seq, ref, roots FROM run_roots WHERE run_id = $1 ORDER BY seq`, [runId])).rows as Json[];
    const memoryRow = roots.find((row) => row.ref === 'memory')!;
    expect(memoryRow.seq).toBe(-1);
    expect([...memoryRow.roots].sort()).toEqual([fernway.rootId, coppervale.rootId].sort());
    expect(roots.find((row) => row.seq === 0)!.roots).toEqual(expect.arrayContaining([fernway.rootId, coppervale.rootId]));
    for (const row of roots) expect(row.roots).not.toContain(alexPrivate);
  });

  it("loads a project's memories in a chat when they match its words", async () => {
    const { agents } = await chatRun(alex, 'Who approves anything public for the launch?');
    expect(sectionOf(agents)).toContain('### Fernway · Spring launch\n- Jordan Carter approves anything public before it goes out.');
  });

  it("loads nothing personal in a chat others read, Alex's own run included (leak cases 3 and 4)", async () => {
    const { agents } = await chatRun(alex, 'Write the Fernway update for Friday.', [dana]);
    const section = sectionOf(agents);
    expect(section).toContain('Launch day is December 29, 2026.');
    expect(section).not.toContain('Just for you');
    expect(agents).not.toContain('three bullets');
    expect(agents).not.toContain('assistant books');
  });

  it("loads only a task run's teamspace and project, never its person's, and its sandbox has no /Private (leak case 21)", async () => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: fernway.id, projectId: spring.id, title: 'Write the launch announcement' }).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const context = await contextOf(runId);
    const section = sectionOf(fileOf(context, 'AGENTS.md') ?? '');
    expect(section).toContain('### Fernway\n');
    expect(section).toContain('### Fernway · Spring launch\n- Jordan Carter approves anything public before it goes out.');
    expect(section).toContain('### Acme Studio\n');
    for (const never of ['Coppervale', 'Captions use sentence case', 'Just for you', 'three bullets', 'assistant books']) expect(section).not.toContain(never);
    const token = (await (await fetch(`${t.url}/internal/runs/${runId}/storage-token`, { method: 'POST', headers: bearer(AGENTS_TOKEN) })).json()) as Json;
    const claims = JSON.parse(Buffer.from((token.token as string).split('.')[1]!, 'base64url').toString('utf8')) as Json;
    expect(Object.keys(claims.roots)).not.toContain(alexPrivate);
    await finish(alex, runId);
  });

  it("keeps each client to their own teamspace's memories (leak cases 1 and 2)", async () => {
    const caseyRun = await chatRun(casey, "When is Fernway's launch day?");
    expect(sectionOf(caseyRun.agents)).toContain('Captions use sentence case, never Title Case.');
    for (const never of ['Launch day', 'December 29', 'Dana Brooks reviews', 'approves anything public']) expect(caseyRun.agents).not.toContain(never);
    const caseyDevice = (await deviceFiles(casey)).find((file) => file.path === 'AGENTS.md')!.content as string;
    expect(caseyDevice).not.toContain('Launch day');

    const jordanRun = await chatRun(jordan, 'What caption style does Coppervale use? Who approves anything public?');
    expect(sectionOf(jordanRun.agents)).toContain('Jordan Carter approves anything public before it goes out.');
    for (const never of ['sentence case', 'Coppervale invoices', 'three bullets']) expect(jordanRun.agents).not.toContain(never);
  });

  it("gives a person's own AGENTS.md their memories, hidden ones included, and says where the memory files are", async () => {
    const files = await deviceFiles(alex);
    const agents = files.find((file) => file.path === 'AGENTS.md')!.content as string;
    const section = sectionOf(agents);
    expect(section).toContain('### Just for you\n');
    expect(section).toContain("Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.");
    expect(section).toContain('Memory files: /MEMORY.md (the workspace\'s), /<teamspace>/MEMORY.md');
    // Projects aren't inline on a Mac: their files are on disk.
    expect(section).not.toContain('Spring launch');
    expect(files.map((file) => file.path)).toContain('MEMORY.md');
    // Dana sees no one's personal memories.
    const danas = (await deviceFiles(dana)).find((file) => file.path === 'AGENTS.md')!.content as string;
    expect(danas).not.toContain('three bullets');
    expect(danas).not.toContain('assistant books');
  });

  it('stops loading a fact once its line is gone from the file (forgotten)', async () => {
    await write(alex, coppervale.rootId, 'MEMORY.md', COPPERVALE.replace('- Coppervale invoices go out on the 15th.\n', ''));
    await indexed('Coppervale invoices go out on the 15th.', false);
    const { agents } = await chatRun(casey, 'Write three captions for the landing page.');
    expect(agents).toContain('Captions use sentence case, never Title Case.');
    expect(agents).not.toContain('Coppervale invoices go out on the 15th.');
  });

  it('keeps to the budget, saying how many more recall finds', async () => {
    const many = Array.from({ length: 140 }, (_, i) => `- Coppervale note ${i}: the landing page keeps its hero copy under twelve words, says the brand book on page ${i}.`).join('\n');
    await write(alex, coppervale.rootId, 'MEMORY.md', `${COPPERVALE.replace('- Coppervale invoices go out on the 15th.\n', '')}${many}\n`);
    await indexed('Coppervale note 139: the landing page keeps its hero copy under twelve words, says the brand book on page 139.');
    const { agents } = await chatRun(casey, 'Write three captions for the landing page.');
    const section = sectionOf(agents);
    expect(section).toMatch(/\n\d+ more in these places: recall finds them\.\n?$/);
    expect(section.length).toBeLessThanOrEqual(8_000);
    // Restore Coppervale's file for what follows.
    await write(alex, coppervale.rootId, 'MEMORY.md', COPPERVALE);
    await indexed('Coppervale note 139: the landing page keeps its hero copy under twelve words, says the brand book on page 139.', false);
  });

  it("moves a project's memories with it to another teamspace (leak case 20)", async () => {
    const ticket = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: spring.nodeId, parentId: coppervale.rootId }).expect(201)).body.ticket as string;
    const { token } = await sessionToken(alex);
    const moved = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${spring.nodeId}`, {
      method: 'PATCH',
      headers: { ...bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ parentId: coppervale.rootId, moveTicket: ticket }),
    });
    expect(moved.status, await moved.clone().text()).toBe(200);
    await eventually(async () => {
      const rows = await t.db.query(`SELECT f.root_id FROM memory_files f JOIN memory_facts m ON m.file_id = f.id WHERE f.workspace_id = $1 AND m.memory_id = 'm_2c7w5n1r8e' AND f.scope = 'project'`, [ws]);
      return rows.rows[0]?.root_id === coppervale.rootId ? true : undefined;
    }, 20_000);
    const jordanRun = await chatRun(jordan, 'Who approves anything public?');
    expect(jordanRun.agents).not.toContain('approves anything public before it goes out');
    const caseyRun = await chatRun(casey, 'Who approves anything public?');
    expect(sectionOf(caseyRun.agents)).toContain('### Coppervale · Spring launch\n- Jordan Carter approves anything public before it goes out.');
  });

  it("takes a team folder's memories out of every run at once when its rows go (leak case 19)", async () => {
    const { MemoryIndexService } = await import('../src/memory/services/memory-index.service.js');
    await t.app.get(MemoryIndexService).removeRoot(ws, coppervale.rootId);
    const { agents } = await chatRun(casey, 'Write three captions for the landing page.');
    expect(agents).not.toContain('sentence case');
    expect(agents).not.toContain('approves anything public');
    // A reindex reads them again from the files.
    await t.app.get(MemoryIndexService).reindex(ws);
    await indexed('Captions use sentence case, never Title Case.');
  });

  it('loads nothing, and makes no MEMORY.md, while memory is off', async () => {
    const { MemorySettingsService } = await import('../src/memory/services/memory-settings.service.js');
    const settings = t.app.get(MemorySettingsService);
    await settings.apply(ws, alex.userId, { enabled: false });
    try {
      const { context, agents } = await chatRun(alex, 'Write the Fernway update for Friday.');
      expect(agents).not.toContain(SECTION);
      expect(fileOf(context, 'MEMORY.md')).toBeNull();
      expect(fileOf(context, 'CLAUDE.md')).not.toContain('remember');
      const device = await deviceFiles(alex);
      expect(device.map((file) => file.path)).not.toContain('MEMORY.md');
      expect(device.find((file) => file.path === 'AGENTS.md')!.content).not.toContain(SECTION);
    } finally {
      await settings.apply(ws, alex.userId, { enabled: true });
    }
  });
});
