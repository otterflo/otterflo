// What a run changed, file by file (`fileChanges` on GET /v1/runs/:runId, contracts/agent-runs.md,
// "Run"): null until it is counted, then each file with its versions and lines. A reader of the
// run's chat gets the files they can open now and numbers for those alone, with nothing that says
// something was left out; a task's run is whole for everyone who sees it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isApplied } from '../src/search/lib/grep-watermark.js';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

describe('what a run changed, file by file (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  /** Owner: opens every team folder. */
  let alex: Person;
  /** Member of General and Marketing. */
  let sam: Person;
  /** Member of General only. */
  let dana: Person;
  /** Admin: opens every team folder, and no chat is shared with them. */
  let casey: Person;
  let general: Json;
  let marketing: Json;
  let finance: Json;

  const newChat = async (title: string, people: Person[] = []) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
    if (people.length) await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map((person) => ({ userId: person.userId, access: 'view' })) }).expect(200);
    return chatId;
  };
  const read = async (person: Person, runId: string) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const changesOf = async (person: Person, runId: string) => (await read(person, runId)).fileChanges as Json | null;
  /** The parts of a run that say what it changed. */
  const said = ({ changedFiles, conflicts, fileChanges }: Json) => ({ changedFiles, conflicts, fileChanges });
  const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
  const withKey = async (key: string, runId: string) => (await (await fetch(`${t.url}/v1/runs/${runId}`, { headers: { authorization: `Bearer ${key}` } })).json()) as Json;
  const storage = async (person: Person, method: string, path: string, body?: Json) => {
    const { token } = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    expect(res.ok, text).toBe(true);
    return (text ? JSON.parse(text) : null) as Json | null;
  };
  /** Alex's Private. */
  const privateRoot = async () => (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
  const move = async (node: Json, parentId: string) => {
    const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: node.id, parentId }).expect(201)).body;
    await storage(alex, 'PATCH', `/v1/nodes/${node.id}`, { parentId, moveTicket: ticket });
  };
  /** Where the search index has a file, or null once it has it no more. */
  const indexedAt = (node: Json, path: string | null) =>
    eventually(async () => {
      const { rows } = await t.db.query(`SELECT path FROM search_documents WHERE node_id = $1 AND kind IN ('file', 'task') AND part = 0`, [node.id]);
      return (rows[0]?.path ?? null) === path ? true : undefined;
    });
  /** A run of Alex's in a chat that saved these files, each new, and ended. */
  const wrote = async (chatId: string, files: Record<string, string>) => {
    const runId = await work.ask(alex, chatId);
    const nodes: Json[] = [];
    for (const [path, content] of Object.entries(files)) nodes.push(await work.save(runId, path, content));
    await Promise.all(nodes.map((node) => indexedAt(node, node.path)));
    await work.end(runId, Object.keys(files));
    return { runId, nodes };
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    casey = await t.signUp('Casey Reed');
    for (const [person, role] of [[sam, 'member'], [dana, 'member'], [casey, 'admin']] as const) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    }
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    work = new AgentWork(t, ws, alex);
    await work.start([]);
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  it('says which files a run changed, from which version to which, and how many lines, once it is counted', async () => {
    const chatId = await newChat('Spring plan');
    const { nodes: [plan] } = await wrote(chatId, { '/General/Plan.md': 'one\ntwo\nthree\n' });
    const runId = await work.ask(alex, chatId);
    expect((await read(alex, runId)).fileChanges).toBeNull();
    await work.save(runId, '/General/Plan.md', 'one\n2\nthree\n', 1);
    await work.save(runId, '/General/Plan.md', 'one\n2\nthree\nfour\n', 2);
    const brief = await work.save(runId, '/Marketing/Brief.md', 'one\ntwo\n');
    await work.end(runId, ['/General/Plan.md', '/Marketing/Brief.md']);
    const run = await read(alex, runId);
    expect(run.fileChanges).toEqual({
      files: [
        { nodeId: plan!.id, path: '/General/Plan.md', version: 3, baseVersion: 1, added: 2, removed: 1 },
        { nodeId: brief.id, path: '/Marketing/Brief.md', version: 1, baseVersion: 0, added: 2, removed: 0 },
      ],
      added: 4,
      removed: 1,
      countedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
    expect(run.changedFiles).toEqual(['/General/Plan.md', '/Marketing/Brief.md']);

    // A run that changed nothing never gets any, and the list of runs stays as light as it was.
    const quiet = await work.ask(alex, chatId);
    await work.end(quiet);
    expect(await changesOf(alex, quiet)).toBeNull();
    const list = (await alex.agent.get(`/v1/workspaces/${ws}/runs`).expect(200)).body as Json[];
    expect(list.length).toBeGreaterThan(2);
    for (const each of list) expect(each).not.toHaveProperty('fileChanges');
  });

  it('gives a reader of the chat the files they can open, and no sign of the others', async () => {
    const chatId = await newChat('Margins by customer', [sam]);
    const { runId, nodes: [salaries, notes] } = await wrote(chatId, { '/Finance/Salaries.csv': 'a\nb\nc\nd\ne\nf\ng\n', '/General/Margins.md': 'one\ntwo\n' });
    expect(await changesOf(alex, runId)).toMatchObject({ files: [{ nodeId: salaries!.id }, { nodeId: notes!.id }], added: 9, removed: 0 });
    const shown = await read(sam, runId);
    expect(shown.fileChanges).toEqual({
      files: [{ nodeId: notes!.id, path: '/General/Margins.md', version: 1, baseVersion: 0, added: 2, removed: 0 }],
      added: 2,
      removed: 0,
      countedAt: expect.any(String),
    });
    expect(shown.changedFiles).toEqual(['/General/Margins.md']);
    for (const word of ['Salaries', 'Finance', finance.id, finance.rootId, salaries!.id]) expect(JSON.stringify(shown)).not.toContain(word);
    // The same with a key of theirs.
    expect((await withKey(await keyOf(sam), runId)).fileChanges).toEqual(shown.fileChanges);
    expect((await withKey(await keyOf(alex), runId)).fileChanges).toEqual(await changesOf(alex, runId));

    // Nothing in it for them: word for word what a run that changed nothing says.
    const { runId: hidden } = await wrote(chatId, { '/Finance/Payroll.csv': 'one\n' });
    const quiet = await work.ask(alex, chatId);
    await work.end(quiet);
    expect(said(await read(sam, hidden))).toEqual(said(await read(sam, quiet)));
    expect(said(await read(sam, hidden))).toEqual({ changedFiles: [], conflicts: [], fileChanges: null });
    // And nothing for a file whose lines can't be compared, though the total on record has the other one's.
    await t.db.query(`UPDATE runs SET file_changes = jsonb_set(file_changes, '{files,1}', file_changes #> '{files,1}' || '{"added": null, "removed": null}') WHERE id = $1`, [runId]);
    expect(await changesOf(sam, runId)).toMatchObject({ files: [{ nodeId: notes!.id, added: null, removed: null }], added: null, removed: null });
  });

  it('goes by where a file is now', async () => {
    const chatId = await newChat('Pricing', [sam]);
    const { runId, nodes: [prices, note] } = await wrote(chatId, { '/Marketing/Prices.md': 'one\ntwo\nthree\n', '/General/Prices note.md': 'one\n' });
    const both = await changesOf(alex, runId);
    expect(both).toMatchObject({ added: 4, removed: 0 });
    expect(await changesOf(sam, runId)).toEqual(both);

    // Moved into a folder Sam can't open: gone for them, there for Alex. Then back.
    await move(prices!, finance.rootId);
    await indexedAt(prices!, '/Finance/Prices.md');
    const left = await changesOf(sam, runId);
    expect(left).toMatchObject({ files: [{ nodeId: note!.id }], added: 1, removed: 0 });
    expect(JSON.stringify(left)).not.toContain(prices!.id);
    expect(await changesOf(alex, runId)).toEqual(both);
    await move(prices!, marketing.rootId);
    await indexedAt(prices!, '/Marketing/Prices.md');
    expect(await changesOf(sam, runId)).toEqual(both);

    // Renamed: still the file the run changed, by the path `changedFiles` has.
    await storage(alex, 'PATCH', `/v1/nodes/${prices!.id}`, { name: 'Prices 2027.md' });
    await indexedAt(prices!, '/Marketing/Prices 2027.md');
    expect(await changesOf(sam, runId)).toEqual(both);

    // Its team folder renamed: the old path names no folder anymore, so where it is now.
    await alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ name: 'Growth' }).expect(200);
    await indexedAt(prices!, '/Growth/Prices 2027.md');
    for (const person of [alex, sam]) expect((await changesOf(person, runId))!.files.map((file: Json) => file.path)).toEqual(['/Growth/Prices 2027.md', '/General/Prices note.md']);
    await alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ name: 'Marketing' }).expect(200);
    await indexedAt(prices!, '/Marketing/Prices 2027.md');

    // Out of the team, or the file in Alex's Private, or deleted: nothing of it.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect((await changesOf(sam, runId))!.files).toEqual([expect.objectContaining({ nodeId: note!.id })]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    expect((await changesOf(sam, runId))!.files).toHaveLength(2);
    // The index forgets both, and so does every answer, the next one already.
    await move(prices!, await privateRoot());
    await storage(alex, 'DELETE', `/v1/nodes/${note!.id}`);
    await Promise.all([indexedAt(prices!, null), indexedAt(note!, null)]);
    for (const person of [alex, sam]) expect(await changesOf(person, runId)).toBeNull();
  });

  it("drops a file that went into someone's Private with its folder", async () => {
    const chatId = await newChat('Pay', [sam]);
    const folder = await storage(alex, 'POST', '/v1/nodes', { parentId: marketing.rootId, name: 'Pay', kind: 'folder' });
    const { runId, nodes: [list, note] } = await wrote(chatId, { '/Marketing/Pay/Raises.md': 'one\ntwo\nthree\n', '/General/Pay day.md': 'one\n' });
    expect(await changesOf(sam, runId)).toMatchObject({ files: [{ nodeId: list!.id }, { nodeId: note!.id }], added: 4 });
    await move(folder!, await privateRoot());
    await indexedAt(list!, null);
    for (const person of [alex, sam]) expect(await changesOf(person, runId)).toMatchObject({ files: [{ nodeId: note!.id }], added: 1, removed: 0 });
  });

  it("goes by a new file's path until the index is as far as the count", async () => {
    const chatId = await newChat('Names', [sam]);
    const { runId, nodes: [names, salaries] } = await wrote(chatId, { '/General/Names.md': 'one\ntwo\n', '/Finance/Names and salaries.md': 'one\n' });
    const files = (person: Person) => changesOf(person, runId).then((changes) => (changes?.files ?? []).map((file: Json) => file.nodeId));
    const { cursor } = (await t.db.query(`SELECT file_changes FROM runs WHERE id = $1`, [runId])).rows[0].file_changes as Json;
    /** What the index says of itself: the last change it has, and the format of its last backfill (0: its first isn't over). */
    const indexAt = (seq: number | null, done: number[][] = [], format = 1) =>
      t.db.query(`UPDATE search_state SET grep_seq = $2, grep_done = $3::jsonb, index_version = $4 WHERE workspace_id = $1`, [ws, seq, JSON.stringify(done), format]);
    // The index is done with these files before the test plays one that isn't.
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT grep_seq, grep_done FROM search_state WHERE workspace_id = $1`, [ws]);
      return isApplied({ seq: rows[0].grep_seq === null ? null : Number(rows[0].grep_seq), done: rows[0].grep_done }, cursor) ? true : undefined;
    });
    await t.db.query(`DELETE FROM search_documents WHERE node_id = ANY($1::uuid[])`, [[names!.id, salaries!.id]]);

    for (const late of [[null], [cursor - 1], [null, [[1, cursor - 1]]], [cursor, [], 0]] as Array<Parameters<typeof indexAt>>) {
      await indexAt(...late);
      expect(await files(alex), JSON.stringify(late)).toEqual([names!.id, salaries!.id]);
      // Never by a path in a folder they can't open.
      expect(await files(sam), JSON.stringify(late)).toEqual([names!.id]);
    }
    for (const there of [[cursor], [null, [[1, cursor]]]] as Array<Parameters<typeof indexAt>>) {
      await indexAt(...there);
      expect(await files(alex), JSON.stringify(there)).toEqual([]);
      expect(await changesOf(sam, runId), JSON.stringify(there)).toBeNull();
    }
    // An index that never gets there: ten minutes at most.
    await indexAt(null);
    expect(await files(sam)).toEqual([names!.id]);
    await t.db.query(`UPDATE runs SET file_changes = jsonb_set(file_changes, '{countedAt}', to_jsonb((now() - interval '11 minutes')::text)) WHERE id = $1`, [runId]);
    for (const person of [alex, sam]) expect(await changesOf(person, runId)).toBeNull();
    // How far the workspace was is nobody's to read.
    expect(JSON.stringify(await read(alex, runId))).not.toContain('cursor');
  });

  it("answers nobody outside the chat, and says nothing of it to an admin who isn't in it", async () => {
    const chatId = await newChat('Launch', [sam]);
    const { runId } = await wrote(chatId, { '/General/Launch.md': 'one\n' });
    expect(await changesOf(sam, runId)).toMatchObject({ added: 1 });
    // In the workspace, opens the folder, but not in the chat.
    expect((await dana.agent.get(`/v1/runs/${runId}`).expect(404)).body.error.code).toBe('not_found');
    expect(await read(casey, runId)).toMatchObject({ contentHidden: true, changedFiles: [], fileChanges: null });
    // Taken out of the chat a moment ago: with the next request, and with a key.
    const key = await keyOf(sam);
    expect((await withKey(key, runId)).fileChanges).toMatchObject({ added: 1 });
    await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    await sam.agent.get(`/v1/runs/${runId}`).expect(404);
    expect((await withKey(key, runId)).error.code).toBe('not_found');
    // A deleted chat's run is nobody's.
    await alex.agent.delete(`/v1/chats/${chatId}`).expect((res) => expect([200, 204]).toContain(res.status));
    await alex.agent.get(`/v1/runs/${runId}`).expect(404);
  });

  it("leaves out what went into someone's Private since, for everyone but the one the run worked for", async () => {
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Write the reviews' }).expect(201)).body as Json;
    const chatId = await newChat('Reviews', [sam]);
    const paths = (name: string) => [`/Marketing/${name}/Raise.md`, `/Marketing/${name} bonus.md`, `/Marketing/${name} plan.md`, `/Marketing/${name} old.md`];
    const save = async (runId: string, name: string) => {
      const nodes: Json[] = [];
      for (const path of paths(name)) nodes.push(await work.save(runId, path, 'one\n'));
      await Promise.all(nodes.map((node) => indexedAt(node, node.path)));
      await work.end(runId, paths(name));
      return nodes;
    };
    const runs = { task: await work.startTask(alex, task.id), chat: '' };
    const ofTask = await save(runs.task, 'Task');
    runs.chat = await work.ask(alex, chatId);
    const ofChat = await save(runs.chat, 'Chat');
    for (const runId of Object.values(runs)) expect((await read(sam, runId)).changedFiles).toHaveLength(4);

    // One file goes by itself, one with its folder, and one is deleted.
    for (const [raise, bonus, , old] of [ofTask, ofChat] as Json[][]) {
      await storage(alex, 'DELETE', `/v1/nodes/${old!.id}`);
      await move(bonus!, await privateRoot());
      await move({ id: raise!.parentId }, await privateRoot());
      for (const node of [raise, bonus, old]) await indexedAt(node!, null);
    }

    const [, , plan, old] = paths('Task');
    for (const person of [sam, casey]) {
      const run = await read(person, runs.task);
      expect(run.changedFiles).toEqual([plan, old]);
      expect(run.fileChanges).toMatchObject({ files: [{ path: plan }, { path: old }], added: 2, removed: 0 });
    }
    const listed = ((await casey.agent.get(`/v1/workspaces/${ws}/runs`).expect(200)).body as Json[]).find((run) => run.id === runs.task)!;
    expect(listed.changedFiles).toEqual([plan, old]);
    const activityOf = async (person: Person) => ((await person.agent.get(`/v1/tasks/${task.id}/activity?workspaceId=${ws}`).expect(200)).body as Json[]).find((item) => item.type === 'run')!.run as Json;
    expect((await activityOf(sam)).changedFiles).toEqual([plan, old]);
    expect((await read(sam, runs.chat)).changedFiles).toEqual(paths('Chat').slice(2));
    const ended = async (person: Person, runId: string) => {
      const { text } = await person.agent.get(`/v1/runs/${runId}/events`).expect(200);
      return JSON.parse(text.split('\n').findLast((line: string) => line.startsWith('data:') && line.includes('"changedFiles"'))!.slice(5)) as Json;
    };
    expect((await ended(sam, runs.task)).changedFiles).toEqual([plan, old]);
    expect((await ended(sam, runs.chat)).changedFiles).toEqual(paths('Chat').slice(2));

    // Alex, whose runs they were, still reads all they did.
    for (const [name, runId] of [['Task', runs.task], ['Chat', runs.chat]] as const) expect((await read(alex, runId)).changedFiles).toEqual(paths(name));
    expect((await activityOf(alex)).changedFiles).toEqual(paths('Task'));
    expect((await ended(alex, runs.task)).changedFiles).toEqual(paths('Task'));
  });

  it('leaves out what went there while the run still worked, too', async () => {
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Write the offers' }).expect(201)).body as Json;
    const runId = await work.startTask(alex, task.id);
    const paths = ['/Marketing/Offers/Salary.md', '/Marketing/Offer bonus.md', '/Marketing/Offer plan.md', '/Marketing/Offer old.md'];
    const nodes: Json[] = [];
    for (const path of paths) nodes.push(await work.save(runId, path, 'one\n'));
    await Promise.all(nodes.map((node) => indexedAt(node, node.path)));
    const [salary, bonus, plan, old] = nodes as [Json, Json, Json, Json];
    await storage(alex, 'DELETE', `/v1/nodes/${old.id}`);
    await storage(alex, 'PATCH', `/v1/nodes/${plan.id}`, { name: 'Offer plan, final.md' });
    await move(bonus, await privateRoot());
    await move({ id: salary.parentId }, await privateRoot());
    for (const node of [salary, bonus, old]) await indexedAt(node, null);
    await indexedAt(plan, '/Marketing/Offer plan, final.md');
    await work.end(runId, paths);

    for (const person of [sam, casey]) expect((await read(person, runId)).changedFiles).toEqual(paths.slice(2));
    expect((await read(alex, runId)).changedFiles).toEqual(paths);
  });

  it("stays whole for a task's run, whoever sees it, though the team folder has another name since", async () => {
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Draft the launch emails' }).expect(201)).body as Json;
    const runId = await work.startTask(alex, task.id);
    const first = await work.save(runId, '/Marketing/Launch email.md', 'one\ntwo\n');
    const second = await work.save(runId, '/Marketing/Follow-up.md', 'one\n');
    await work.end(runId, ['/Marketing/Launch email.md', '/Marketing/Follow-up.md']);
    const whole = await changesOf(alex, runId);
    expect(whole).toMatchObject({ files: [{ nodeId: first.id, path: '/Marketing/Launch email.md' }, { nodeId: second.id }], added: 3, removed: 0 });
    for (const person of [sam, casey]) expect(await changesOf(person, runId)).toEqual(whole);
    await dana.agent.get(`/v1/runs/${runId}`).expect(404);

    await alex.agent.patch(`/v1/workspaces/${ws}/teams/${marketing.id}`).send({ name: 'Growth' }).expect(200);
    await indexedAt(first, '/Growth/Launch email.md');
    for (const person of [alex, sam, casey]) {
      const run = await read(person, runId);
      expect(run.fileChanges).toEqual(whole);
      expect(run.changedFiles).toEqual(['/Marketing/Launch email.md', '/Marketing/Follow-up.md']);
    }
  });
});
