// Run tokens with the person's roots (contracts/access-token.md, "Run tokens"): a run's storage
// token reads what its person can open and writes only a task run's folder's root, narrowed at
// the start of a task run to what its team can open, and of a run in a chat already shared. And the workspace view's reads (`view.roots`,
// contracts/workspace-view.md, "Reporting reads"), which hide what came after them from readers
// who can't open those folders. The test plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('run tokens and the workspace view (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General and Marketing. */
  let sam: Person;
  /** Member of General and Finance. */
  let reese: Person;
  let general: Json;
  let marketing: Json;
  let finance: Json;
  let project: Json;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const internal = (runId: string, path: string, method = 'POST') =>
    fetch(`${t.url}/internal/runs/${runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  /** The run's storage token's roots, as the runner gets them. */
  const tokenRoots = async (runId: string): Promise<Json> => {
    const res = await internal(runId, '/storage-token');
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    expect(claims.run).toBe(runId);
    return claims.roots;
  };
  const readContext = async (runId: string) => expect((await internal(runId, '/context', 'GET')).status).toBe(200);
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const finish = async (runId: string, person: Person, summary = 'Done.') => {
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId, person)).status === 'finished' ? true : undefined));
  };
  const newChat = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body as Json;
  const share = (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const ask = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  const sseEvents = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return (await res.text())
      .split('\n\n')
      .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
      .filter((lines) => lines.length)
      .map((lines) => ({ event: lines.find((l) => l.startsWith('event: '))!.slice(7), data: JSON.parse(lines.find((l) => l.startsWith('data: '))!.slice(6)) as Json }));
  };
  const READ = ['list', 'read'];
  const WRITE = ['list', 'read', 'write'];

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Riley Hayes'), 'member');
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: reese.userId }).expect(204);
    project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201)).body;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("gives a task run every root its person can open to read, and its folder's root to write", async () => {
    const taskId = (await sam.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: project.id, title: 'Draft the launch email' }).expect(201))
      .body.id as string;
    const created = (await sam.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    expect(await tokenRoots(created.id)).toEqual({ [general.rootId]: READ, [marketing.rootId]: WRITE });
    // A view's reads are recorded for task runs too.
    await emit(created.id, 'view.roots', { roots: [general.rootId, 'not-a-root'] });
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT kind, ref, roots FROM run_roots WHERE run_id = $1`, [created.id]);
      return rows.length ? rows : undefined;
    }).then((rows) => expect(rows).toEqual([{ kind: 'step', ref: 'workspace-view', roots: [general.rootId] }]));
    // Off the team: the run can't reach its folder, so it gets no token.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect((await internal(created.id, '/storage-token')).status).toBe(403);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await finish(created.id, sam);
    expect((await internal(created.id, '/storage-token')).status).toBe(409);
  });

  it('narrows a task run to what every member of its team could open at its start', async () => {
    // Riley joins Marketing: its members are Sam (General, Marketing) and Riley (General, Marketing, Finance).
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: reese.userId }).expect(204);
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the launch budget' }).expect(201)).body.id as string;
    const created = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    await readContext(created.id);
    // Alex opens every folder, but Sam can't open Finance: the run reads General and Marketing only.
    expect(await tokenRoots(created.id)).toEqual({ [general.rootId]: READ, [marketing.rootId]: WRITE });
    const { rows } = await t.db.query(`SELECT shared, roots FROM run_storage_scopes WHERE run_id = $1`, [created.id]);
    expect(rows).toEqual([{ shared: true, roots: [general.rootId, marketing.rootId].sort() }]);
    // Sam leaving the team during the run widens nothing: the start decides.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect(await tokenRoots(created.id)).toEqual({ [general.rootId]: READ, [marketing.rootId]: WRITE });
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await finish(created.id, alex);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${reese.userId}`).expect(204);

    // A team of owners and admins only narrows nothing: the run reads every folder its person can.
    const leadership = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Leadership', color: 'saffron' }).expect(201)).body;
    const ownTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: leadership.id, title: 'Review the quarter' }).expect(201)).body.id as string;
    const ownRun = (await alex.agent.post(`/v1/tasks/${ownTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    expect(await tokenRoots(ownRun.id)).toEqual({ '*': READ, [leadership.rootId]: WRITE });
    await finish(ownRun.id, alex);

    // A task in General: every member of the workspace is on its team, so it reads General only.
    const generalTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Tidy the handbook' }).expect(201)).body.id as string;
    const generalRun = (await alex.agent.post(`/v1/tasks/${generalTask}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    expect(await tokenRoots(generalRun.id)).toEqual({ [general.rootId]: WRITE });
    await finish(generalRun.id, alex);
  });

  it('gives a chat only its person reads every root they can open, to read only, as their access is now', async () => {
    const chat = await newChat(sam);
    const runId = await ask(sam, chat.id, 'What is in the launch plan?');
    await readContext(runId);
    expect(await tokenRoots(runId)).toEqual({ [general.rootId]: READ, [marketing.rootId]: READ });
    // A root the person lost is gone from the next token.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect(await tokenRoots(runId)).toEqual({ [general.rootId]: READ });
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await finish(runId, sam);

    // An owner's private chat: every root, to read.
    const own = await newChat(alex);
    const ownRun = await ask(alex, own.id, 'Anything new?');
    expect(await tokenRoots(ownRun)).toEqual({ '*': READ });
    // Shared during the run: the narrowing was settled at its start, so nothing changes.
    await share(own.id, [[reese, 'view']]);
    expect(await tokenRoots(ownRun)).toEqual({ '*': READ });
    await finish(ownRun, alex);
  });

  it('narrows a run in a chat already shared to what every reader could open at its start', async () => {
    const chat = await newChat(alex);
    await share(chat.id, [
      [sam, 'reply'],
      [reese, 'view'],
    ]);
    const runId = await ask(alex, chat.id, 'Summarize what we all have');
    await readContext(runId);
    // Sam opens General and Marketing, Riley General and Finance: General only.
    expect(await tokenRoots(runId)).toEqual({ [general.rootId]: READ });
    const { rows } = await t.db.query(`SELECT shared, roots FROM run_storage_scopes WHERE run_id = $1`, [runId]);
    expect(rows).toEqual([{ shared: true, roots: [general.rootId] }]);
    // Taking a reader off during the run widens nothing: the start decides.
    await alex.agent.delete(`/v1/chats/${chat.id}/members/${reese.userId}`).expect(204);
    expect(await tokenRoots(runId)).toEqual({ [general.rootId]: READ });
    await finish(runId, alex);

    // A message from a member: the run acts for them, narrowed to what every reader opens.
    const samRun = await ask(sam, chat.id, 'And the launch?');
    expect(await tokenRoots(samRun)).toEqual({ [general.rootId]: READ, [marketing.rootId]: READ });
    await finish(samRun, sam);
  });

  it("hides what came after the view read a folder from a reader added later who can't open it", async () => {
    const chat = await newChat(alex);
    const runId = await ask(alex, chat.id, 'How did Q4 go?');
    // No context read, so no workspace map at seq 0: only the view's reads count here.
    await emit(runId, 'run.started', { run: await run(runId) });
    await emit(runId, 'message.completed', { text: 'Looking in the workspace.' });
    await emit(runId, 'view.roots', { roots: [finance.rootId] });
    await emit(runId, 'message.completed', { text: 'Revenue was 12.' });
    await finish(runId, alex, 'Revenue was 12.');

    const { rows } = await t.db.query(`SELECT seq, kind, ref, roots FROM run_roots WHERE run_id = $1`, [runId]);
    expect(rows).toEqual([{ seq: expect.any(Number), kind: 'step', ref: 'workspace-view', roots: [finance.rootId] }]);

    await share(chat.id, [
      [sam, 'view'],
      [reese, 'view'],
    ]);
    // Sam can't open Finance: the answer after the read is hidden, naming the folder.
    expect((await messages(sam, chat.id)).map((m) => [m.content, m.hidden ?? false, m.sources ?? null])).toEqual([
      ['How did Q4 go?', false, null],
      ['Looking in the workspace.', false, null],
      ['', true, ['Finance']],
    ]);
    expect((await messages(reese, chat.id)).map((m) => m.content)).toEqual(['How did Q4 go?', 'Looking in the workspace.', 'Revenue was 12.']);
    expect(await run(runId, sam)).toMatchObject({ summary: null });
    expect(await run(runId, reese)).toMatchObject({ summary: 'Revenue was 12.' });

    // The events: `view.roots` reaches no client, and what follows it is hidden from Sam.
    const forSam = await sseEvents(sam, runId);
    expect(forSam.map((e) => e.event)).toEqual(['run.started', 'message.completed', 'message.completed', 'run.finished']);
    expect(forSam[2]!.data).toMatchObject({ hidden: true, sources: ['Finance'] });
    expect(forSam[3]!.data).toMatchObject({ summary: null, hidden: true, sources: ['Finance'] });
    const forAlex = await sseEvents(alex, runId);
    expect(forAlex.map((e) => e.event)).not.toContain('view.roots');
    expect(forAlex.map((e) => e.data.seq)).toEqual([1, 2, 4, 5]);
  });
});
