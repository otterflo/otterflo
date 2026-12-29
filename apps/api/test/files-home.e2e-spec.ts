// Files Home (contracts/product-api.md, "Files Home"): Jump back in and Since you were here, each
// person only in the folders they can open now, comments only on files they can see, an agent
// run's row with where its review stands, and visits that keep "since you were here" in place for
// a whole visit. Files are written through the mock storage service, whose change events reach
// the activity log as the real one's do; an agent's change and a move come in on the same stream.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('Files Home (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every team folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  let general: Json;
  /** A team Sam isn't in. */
  let design: Json;
  /** /General/plan.md, by Alex. */
  let plan: Json;
  /** /Design/secret.md, by Alex: Sam can't open Design. */
  let secret: Json;
  /** /General/notes.md, by Sam. */
  let notes: Json;

  const tokenOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const upload = async (person: Person, parentId: string, name: string, content: string) => {
    const res = await fetch(`${storageUrl}/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await tokenOf(person)}`, 'content-type': 'text/markdown' },
      body: content,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const home = async (person: Person, include?: string) =>
    (await person.agent.get(`/v1/workspaces/${ws}/files-home${include === undefined ? '' : `?include=${include}`}`).expect(200)).body as Json;
  const seen = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/files-home/seen`).expect(200)).body as Json;
  const stored = (nodeId: string, count = 1) =>
    eventually(async () => {
      const rows = await t.db.query(`SELECT 1 FROM activity WHERE workspace_id = $1 AND event->>'nodeId' = $2`, [ws, nodeId]);
      return rows.rowCount! >= count ? true : undefined;
    });
  /** A change event on the stream, numbered after the mock storage's own, as the storage service sends it. */
  const changeEvent = async (event: Json) => {
    const counter = t.storage.workspaces.get(ws)!;
    counter.seq += 1;
    const full = { seq: counter.seq, workspaceId: ws, fromRootId: null, size: 10, mediaType: 'text/markdown', at: new Date().toISOString(), ...event };
    await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(full));
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM activity WHERE workspace_id = $1 AND seq = $2`, [ws, full.seq])).rowCount ? true : undefined));
    return full;
  };
  const paths = (items: Json[]) => items.map((item) => item.path).sort();

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    design = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Design', color: 'violet' }).expect(201)).body;

    plan = await upload(alex, general.rootId, 'plan.md', '# Plan');
    secret = await upload(alex, design.rootId, 'secret.md', '# Secret');
    notes = await upload(sam, general.rootId, 'notes.md', '# Notes');
    await Promise.all([stored(plan.id), stored(secret.id), stored(notes.id)]);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("shows each person the changes in folders they can open, others' only, and what they edited themselves", async () => {
    const forSam = await home(sam);
    expect(forSam.since).toBeNull();
    expect(forSam.more).toBe(false);
    // Alex's change in General; not Design's, which Sam can't open, nor Sam's own.
    expect(paths(forSam.changes)).toEqual(['/General/plan.md']);
    expect(forSam.changes[0]).toMatchObject({
      nodeId: plan.id,
      rootId: general.rootId,
      kind: 'create',
      nodeKind: 'file',
      name: 'plan.md',
      version: 1,
      by: { userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null },
    });
    expect(forSam.suggestions).toEqual([
      expect.objectContaining({ nodeId: notes.id, path: '/General/notes.md', reason: 'edited', by: null, runId: null }),
    ]);

    const forAlex = await home(alex);
    expect(paths(forAlex.changes)).toEqual(['/General/notes.md']);
    expect(paths(forAlex.suggestions)).toEqual(['/Design/secret.md', '/General/plan.md']);
    expect(forAlex.suggestions.every((suggestion: Json) => suggestion.reason === 'edited')).toBe(true);
  });

  it('shows comments only on files the person can see, never their own', async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/files/${plan.id}/comments`).send({ body: `Can we move launch to the 25th? <@user:${sam.userId}>` }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/files/${secret.id}/comments`).send({ body: 'Not for everyone yet.' }).expect(201);

    const forSam = await home(sam);
    expect(forSam.comments).toEqual([
      {
        id: expect.any(String),
        threadId: expect.any(String),
        nodeId: plan.id,
        rootId: general.rootId,
        name: 'plan.md',
        path: '/General/plan.md',
        nodeKind: 'file',
        mediaType: 'text/markdown',
        body: 'Can we move launch to the 25th? @Sam Taylor',
        author: { userId: alex.userId, name: 'Alex Morgan' },
        agent: null,
        at: expect.any(String),
      },
    ]);
    expect(forSam.comments[0].threadId).toBe(forSam.comments[0].id);
    // The comment comes first in Jump back in: it's newer than Sam's own edit.
    expect(forSam.suggestions.map((suggestion: Json) => [suggestion.path, suggestion.reason])).toEqual([
      ['/General/plan.md', 'commented'],
      ['/General/notes.md', 'edited'],
    ]);
    expect(forSam.suggestions[0].by).toEqual({ userId: alex.userId, name: 'Alex Morgan', agent: null });

    expect((await home(alex)).comments).toEqual([]);
  });

  it("gives an agent's run one entry with where its review stands, and puts its file first for its person", async () => {
    const fileChanges = {
      files: [{ path: '/General/notes.md', nodeId: notes.id, version: 2, baseVersion: 1, added: 1, removed: 0 }],
      missing: [],
      added: 1,
      removed: 0,
      countedAt: new Date().toISOString(),
    };
    const runId = (
      await t.db.query<{ id: string }>(
        `INSERT INTO runs (kind, agent, model, status, budget, instruction, workspace_id, started_by, started_at, finished_at, ended_hook_at, changed_files, file_changes)
         VALUES ('chat', $1, $2, 'finished', $3, 'Tidy the notes', $4, $5, now(), now(), now(), $6, $7) RETURNING id`,
        [
          JSON.stringify({ id: 'claude-code', name: 'Claude Code', harness: 'claude-code' }),
          JSON.stringify({ provider: 'anthropic', id: 'scripted' }),
          JSON.stringify({ maxCostCents: 500, maxMinutes: 30 }),
          ws,
          sam.userId,
          JSON.stringify(['/General/notes.md']),
          JSON.stringify(fileChanges),
        ],
      )
    ).rows[0]!.id;
    await changeEvent({
      nodeId: notes.id,
      rootId: general.rootId,
      parentId: general.rootId,
      kind: 'update',
      nodeKind: 'file',
      name: 'notes.md',
      path: '/General/notes.md',
      version: 2,
      by: { userId: sam.userId, name: 'Sam Taylor', agent: { id: 'claude-code', name: 'Claude Code' }, runId, device: null },
    });

    const forSam = await home(sam);
    // An agent's change for Sam is news to Sam, unlike Sam's own.
    expect(forSam.changes.find((change: Json) => change.by.runId === runId)).toMatchObject({ nodeId: notes.id, version: 2 });
    expect(forSam.runs).toEqual([
      {
        id: runId,
        status: 'finished',
        state: 'open',
        agent: { id: 'claude-code', name: 'Claude Code' },
        person: { userId: sam.userId, name: 'Sam Taylor' },
        chatId: null,
        taskId: null,
        finishedAt: expect.any(String),
      },
    ]);
    expect(forSam.suggestions[0]).toMatchObject({
      nodeId: notes.id,
      reason: 'agent_changed',
      version: 2,
      runId,
      by: { userId: sam.userId, name: 'Sam Taylor', agent: { id: 'claude-code', name: 'Claude Code' } },
    });
    // Alex sees the run, waiting on Sam.
    expect((await home(alex)).runs).toEqual([expect.objectContaining({ id: runId, state: 'open', person: { userId: sam.userId, name: 'Sam Taylor' } })]);

    // Sam keeps it: the review is done, and nothing waits in Jump back in.
    await t.db.query(`INSERT INTO file_reviews (workspace_id, user_id, node_id, version, decision) VALUES ($1, $2, $3, 2, 'kept')`, [ws, sam.userId, notes.id]);
    const after = await home(sam);
    expect(after.runs[0]).toMatchObject({ id: runId, state: 'kept' });
    expect(after.suggestions.some((suggestion: Json) => suggestion.reason === 'agent_changed')).toBe(false);
  });

  it('answers without `include` as it always did: the same rows, with the same keys in the same order', async () => {
    const event = async (nodeId: string, kind: string) =>
      (await t.db.query(`SELECT seq::int, event->>'at' AS at FROM activity WHERE workspace_id = $1 AND event->>'nodeId' = $2 AND event->>'kind' = $3`, [ws, nodeId, kind])).rows[0] as Json;
    const run = (await t.db.query(`SELECT id, finished_at FROM runs WHERE workspace_id = $1`, [ws])).rows[0] as Json;
    const comment = (await t.db.query(`SELECT id, created_at FROM file_comments WHERE node_id = $1`, [plan.id])).rows[0] as Json;
    const [made, wrote, changed] = [await event(plan.id, 'create'), await event(notes.id, 'create'), await event(notes.id, 'update')];
    const claude = { id: 'claude-code', name: 'Claude Code' };
    const answer = {
      since: null,
      suggestions: [
        { nodeId: plan.id, rootId: general.rootId, name: 'plan.md', path: '/General/plan.md', nodeKind: 'file', mediaType: 'text/markdown', version: 1, reason: 'commented', at: comment.created_at.toISOString(), by: { userId: alex.userId, name: 'Alex Morgan', agent: null }, runId: null },
        { nodeId: notes.id, rootId: general.rootId, name: 'notes.md', path: '/General/notes.md', nodeKind: 'file', mediaType: 'text/markdown', version: 2, reason: 'edited', at: wrote.at, by: null, runId: null },
      ],
      changes: [
        { seq: changed.seq, nodeId: notes.id, rootId: general.rootId, fromRootId: null, parentId: general.rootId, kind: 'update', nodeKind: 'file', name: 'notes.md', path: '/General/notes.md', version: 2, size: 10, mediaType: 'text/markdown', by: { userId: sam.userId, name: 'Sam Taylor', agent: claude, runId: run.id, device: null }, at: changed.at },
        { seq: made.seq, nodeId: plan.id, rootId: general.rootId, fromRootId: null, parentId: general.rootId, kind: 'create', nodeKind: 'file', name: 'plan.md', path: '/General/plan.md', version: 1, size: 6, mediaType: 'text/markdown', by: { userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null, device: null }, at: made.at },
      ],
      runs: [{ id: run.id, status: 'finished', state: 'kept', agent: claude, person: { userId: sam.userId, name: 'Sam Taylor' }, chatId: null, taskId: null, finishedAt: run.finished_at.toISOString() }],
      comments: [
        { id: comment.id, threadId: comment.id, nodeId: plan.id, rootId: general.rootId, name: 'plan.md', path: '/General/plan.md', nodeKind: 'file', mediaType: 'text/markdown', body: 'Can we move launch to the 25th? @Sam Taylor', author: { userId: alex.userId, name: 'Alex Morgan' }, agent: null, at: comment.created_at.toISOString() },
      ],
      more: false,
    };
    // The text itself, so an added key, a moved one or one with no value shows.
    const text = async (query: string) => (await sam.agent.get(`/v1/workspaces/${ws}/files-home${query}`).expect(200)).text;
    expect(await text('')).toBe(JSON.stringify(answer));
    // No name asks for nothing, and what the route never read it still doesn't.
    for (const query of ['?include=', '?include=,', '?limit=3&own=true']) expect(await text(query)).toBe(JSON.stringify(answer));
    await sam.agent.get(`/v1/workspaces/${ws}/files-home?include=everything`).expect(400);
  });

  it("adds the reader's own direct changes with `include=own`, and what each run changed with `include=lines`", async () => {
    const plain = await home(sam);
    const own = await home(sam, 'own');
    expect(paths(own.changes)).toEqual(['/General/notes.md', '/General/notes.md', '/General/plan.md']);
    expect(own.changes.filter((change: Json) => !plain.changes.some((each: Json) => each.seq === change.seq))).toEqual([
      expect.objectContaining({ nodeId: notes.id, kind: 'create', by: { userId: sam.userId, name: 'Sam Taylor', agent: null, runId: null, device: null } }),
    ]);
    // Newest first, as ever, and nothing else moved.
    expect(own.changes.map((change: Json) => change.seq)).toEqual([...own.changes].map((change: Json) => change.seq).sort((a, b) => b - a));
    expect({ ...own, changes: plain.changes }).toEqual(plain);

    // A run that also changed a file in Design, which Sam can't open: Sam's answer counts the other alone.
    const files = [
      { path: '/General/notes.md', nodeId: notes.id, version: 2, baseVersion: 1, added: 12, removed: 3 },
      { path: '/Design/secret.md', nodeId: secret.id, version: 2, baseVersion: 1, added: 900, removed: 0 },
    ];
    const run = plain.runs[0].id as string;
    await t.db.query(`UPDATE runs SET file_changes = jsonb_set(file_changes, '{files}', $2) WHERE id = $1`, [run, JSON.stringify(files)]);
    await changeEvent({
      nodeId: secret.id,
      rootId: design.rootId,
      parentId: design.rootId,
      kind: 'update',
      nodeKind: 'file',
      name: 'secret.md',
      path: '/Design/secret.md',
      version: 2,
      by: { userId: sam.userId, name: 'Sam Taylor', agent: { id: 'claude-code', name: 'Claude Code' }, runId: run, device: null },
    });
    const lines = await home(sam, 'lines');
    expect(lines.runs[0].lines).toEqual([{ nodeId: notes.id, added: 12, removed: 3 }]);
    expect(JSON.stringify(lines)).not.toMatch(/secret|:900\b/);
    expect(JSON.stringify(lines)).not.toContain(secret.id);
    expect((await home(alex, 'lines')).runs[0].lines).toEqual([
      { nodeId: notes.id, added: 12, removed: 3 },
      { nodeId: secret.id, added: 900, removed: 0 },
    ]);
    expect(lines.changes).toEqual(plain.changes);
    // Not counted yet: no lines.
    await t.db.query(`UPDATE runs SET file_changes = NULL WHERE id = $1`, [run]);
    const both = await home(sam, 'lines,own');
    expect(both.runs[0].lines).toEqual([]);
    expect(await home(sam, 'lines&include=own')).toEqual(both);
    await t.db.query(`UPDATE runs SET file_changes = $2 WHERE id = $1`, [run, JSON.stringify({ files: files.slice(0, 1), missing: [], added: 1, removed: 0, countedAt: new Date().toISOString() })]);
  });

  it("names the routine that started a run with `include=routines`, to whoever can read the routine's folder", async () => {
    const claude = { id: 'claude-code', name: 'Claude Code' };
    const routine = async (name: string, team: Json) =>
      (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name, folder: { teamId: team.id }, instruction: 'Tidy up.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
          .expect(201)
      ).body.id as string;
    const ran = async (routineId: string | null) =>
      (
        await t.db.query<{ id: string }>(
          `INSERT INTO runs (kind, agent, model, status, budget, instruction, workspace_id, started_by, started_at, finished_at, ended_hook_at, routine_id)
           VALUES ('chat', $1, '{"provider":"anthropic","id":"scripted"}', 'finished', '{"maxCostCents":500,"maxMinutes":30}', 'Tidy up.', $2, $3, now(), now(), now(), $4) RETURNING id`,
          [JSON.stringify({ ...claude, harness: 'claude-code' }), ws, alex.userId, routineId],
        )
      ).rows[0]!.id;
    const [digest, review] = [await routine('Weekly bug digest', general), await routine('Logo review', design)];
    const [weekly, logos, asked] = [await ran(digest), await ran(review), await ran(null)];
    for (const [index, runId] of [weekly, logos, asked].entries()) {
      await changeEvent({
        nodeId: plan.id,
        rootId: general.rootId,
        parentId: general.rootId,
        kind: 'update',
        nodeKind: 'file',
        name: 'plan.md',
        path: '/General/plan.md',
        version: index + 2,
        by: { userId: alex.userId, name: 'Alex Morgan', agent: claude, runId, device: null },
      });
    }

    const routines = async (person: Person) => Object.fromEntries(((await home(person, 'routines')).runs as Json[]).map((run) => [run.id, run.routine]));
    expect(await routines(alex)).toMatchObject({ [weekly]: { id: digest, name: 'Weekly bug digest' }, [logos]: { id: review, name: 'Logo review' }, [asked]: null });
    // Sam can't open Design: the run is there, and nothing says that a routine started it.
    expect(await routines(sam)).toMatchObject({ [weekly]: { id: digest, name: 'Weekly bug digest' }, [logos]: null, [asked]: null });
    expect(JSON.stringify(await home(sam, 'own,repos,lines,routines'))).not.toMatch(/Logo review/);
    expect(JSON.stringify(await home(sam, 'own,repos,lines,routines'))).not.toContain(review);
    // Nobody hears of it who didn't ask.
    for (const include of [undefined, 'own,repos,lines']) {
      expect(((await home(alex, include)).runs as Json[]).filter((run) => 'routine' in run)).toEqual([]);
    }
    // A routine that was deleted leaves its runs without one.
    await alex.agent.delete(`/v1/routines/${digest}`).expect(204);
    expect((await routines(sam))[weekly]).toBeNull();
  });

  it("drops a file from a member's Home once it moved into a folder they can't open", async () => {
    const roadmap = await upload(alex, general.rootId, 'roadmap.md', '# Roadmap');
    await stored(roadmap.id);
    expect(paths((await home(sam)).changes)).toContain('/General/roadmap.md');

    await changeEvent({
      nodeId: roadmap.id,
      rootId: design.rootId,
      fromRootId: general.rootId,
      parentId: design.rootId,
      kind: 'move',
      nodeKind: 'file',
      name: 'roadmap.md',
      path: '/Design/roadmap.md',
      version: 1,
      by: { userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null, device: null },
    });
    const forSam = await home(sam);
    expect(paths(forSam.changes)).not.toContain('/General/roadmap.md');
    expect(forSam.changes.some((change: Json) => change.nodeId === roadmap.id)).toBe(false);
    // Alex, who can open Design, still sees it in Jump back in.
    expect(paths((await home(alex)).suggestions)).toContain('/Design/roadmap.md');
  });

  it("doesn't say which folder a file came from to someone who can't open that one", async () => {
    const budget = (await upload(alex, general.rootId, 'budget.md', '# Budget')).id as string;
    await stored(budget);
    await changeEvent({
      nodeId: budget,
      rootId: general.rootId,
      fromRootId: design.rootId,
      parentId: general.rootId,
      kind: 'move',
      nodeKind: 'file',
      name: 'budget.md',
      path: '/General/budget.md',
      version: 1,
      by: { userId: randomUUID(), name: 'Casey Foster', agent: null, runId: null, device: null },
    });
    const cameFrom = async (person: Person) => (await home(person)).changes.find((change: Json) => change.nodeId === budget && change.kind === 'move')?.fromRootId;
    expect(await cameFrom(sam)).toBeNull();
    expect(await cameFrom(alex)).toBe(design.rootId);
  });

  it("suggests a file someone moved out of their My files into the person's view", async () => {
    const alexFiles = (await t.db.query<{ root_id: string }>(`SELECT root_id FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [ws, alex.userId])).rows[0]!.root_id;
    // The file where the move put it (Home only suggests files that are there), then the move itself.
    const pricing = (await upload(alex, general.rootId, 'pricing.md', '# Pricing')).id as string;
    await stored(pricing);
    await changeEvent({
      nodeId: pricing,
      rootId: general.rootId,
      fromRootId: alexFiles,
      parentId: general.rootId,
      kind: 'move',
      nodeKind: 'file',
      name: 'pricing.md',
      path: '/General/pricing.md',
      version: 1,
      by: { userId: alex.userId, name: 'Alex Morgan', agent: null, runId: null, device: null },
    });
    const shared = (await home(sam)).suggestions.find((suggestion: Json) => suggestion.nodeId === pricing);
    expect(shared).toMatchObject({ reason: 'shared', path: '/General/pricing.md', by: { userId: alex.userId, name: 'Alex Morgan', agent: null } });
    expect((await home(alex)).suggestions.some((suggestion: Json) => suggestion.nodeId === pricing && suggestion.reason === 'shared')).toBe(false);
  });

  it("leaves out what went with its folder where the person can't follow", async () => {
    const call = async (person: Person, method: string, path: string, body: Json) => {
      const res = await fetch(`${storageUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${await tokenOf(person)}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.ok, await res.clone().text()).toBe(true);
      return res.status === 204 ? {} : ((await res.json()) as Json);
    };
    const folder = async (name: string, parentId: string) => (await call(alex, 'POST', '/v1/nodes', { parentId, name, kind: 'folder' })).id as string;
    const moveInto = async (nodeId: string, parentId: string) => {
      const { ticket } = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId, parentId }).expect(201)).body as Json;
      const lines = (await t.db.query(`SELECT 1 FROM activity WHERE workspace_id = $1 AND event->>'nodeId' = $2`, [ws, nodeId])).rowCount!;
      await call(alex, 'PATCH', `/v1/nodes/${nodeId}`, { parentId, moveTicket: ticket });
      await stored(nodeId, lines + 1);
    };
    const mine = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
    const under = (items: Json[], ...folders: string[]) => paths(items).filter((path) => folders.some((name) => path.startsWith(`/General/${name}`)));

    const raises = await folder('Raises', general.rootId);
    const older = await folder('2025', raises);
    const events = await folder('Events', general.rootId);
    const files = [
      await upload(alex, raises, 'raises.md', '# Raises'),
      await upload(alex, older, 'last-year.md', '# Raises of 2025'),
      await upload(alex, raises, 'draft.md', '# Draft'),
      await upload(sam, raises, 'my-ask.md', '# What I ask for'),
      await upload(alex, events, 'venue.md', '# Venue'),
    ];
    await call(alex, 'DELETE', `/v1/nodes/${files[2]!.id}`, {});
    for (const file of files) await stored(file.id, file === files[2] ? 2 : 1);

    const inRaises = ['/General/Raises', '/General/Raises/2025', '/General/Raises/2025/last-year.md', '/General/Raises/draft.md', '/General/Raises/draft.md', '/General/Raises/raises.md'];
    const elsewhere = ['/General/Events', '/General/Events/venue.md'];
    const before = await home(sam);
    expect(under(before.changes, 'Raises', 'Events')).toEqual([...elsewhere, ...inRaises]);
    expect(under(before.suggestions, 'Raises')).toEqual(['/General/Raises/my-ask.md']);

    // The move is one change, of the folder alone: neither Sam nor someone who joins later is told of what was in it.
    await moveInto(raises, mine);
    const dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, dana.userId]);
    for (const person of [sam, dana]) {
      const after = await home(person);
      expect(under(after.changes, 'Raises', 'Events')).toEqual(elsewhere);
      expect(under(after.suggestions, 'Raises')).toEqual([]);
      expect(JSON.stringify(after)).not.toMatch(/raises|last-year|my-ask|draft/i);
    }
    // Alex, who has it now, still sees what Sam did there.
    expect(under((await home(alex)).changes, 'Raises')).toEqual(['/General/Raises/my-ask.md']);

    // While storage can't say where the folders are, what may have gone along stays out, and only that.
    const storage = t.storage as unknown as { route: (method: string, url: URL, ...rest: unknown[]) => Promise<unknown> };
    const route = storage.route.bind(t.storage);
    storage.route = async (method, url, ...rest) =>
      method === 'GET' && url.pathname.startsWith('/v1/nodes/') ? [503, { error: { code: 'unavailable', message: 'Try again in a moment' } }] : route(method, url, ...rest);
    try {
      const away = await home(sam);
      expect(under(away.changes, 'Raises', 'Events')).toEqual(['/General/Events']);
      expect(paths(away.changes)).toContain('/General/plan.md');
      expect(under(away.suggestions, 'Raises')).toEqual([]);
      expect(paths(away.suggestions)).toContain('/General/notes.md');
    } finally {
      storage.route = route;
    }

    // Back in General, all of it is there again.
    await moveInto(raises, general.rootId);
    const back = await home(sam);
    expect(under(back.changes, 'Raises/', 'Events')).toEqual([...elsewhere, ...inRaises.slice(1)]);
    expect(under(back.suggestions, 'Raises')).toEqual(['/General/Raises/my-ask.md']);
  });

  it('keeps "since you were here" in place for a whole visit, and moves it on after a gap', async () => {
    // A first visit: nothing before it, so Home covers the last 7 days.
    expect(await seen(sam)).toEqual({ since: null, lastSeenAt: expect.any(String) });
    expect((await home(sam)).since).toBeNull();

    // Two hours later, a new visit: everything up to the last look is old news. (The comments came
    // before that look too.)
    await t.db.query(`UPDATE file_comments SET created_at = created_at - interval '3 hours' WHERE workspace_id = $1`, [ws]);
    await t.db.query(`UPDATE files_home_visits SET last_seen_at = now() - interval '2 hours' WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
    const lastLook = (await t.db.query<{ last_seen_at: Date }>(`SELECT last_seen_at FROM files_home_visits WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId])).rows[0]!.last_seen_at;
    const away = await home(sam);
    expect(away.since).toBe(lastLook.toISOString());
    expect(away.changes).toEqual([]);
    expect(away.comments).toEqual([]);

    const later = await upload(alex, general.rootId, 'later.md', '# Later');
    await stored(later.id);
    expect(paths((await home(sam)).changes)).toEqual(['/General/later.md']);

    // Seeing Home starts the new visit: "since" stays where the previous one ended, so the list
    // doesn't empty itself on a reload.
    expect(await seen(sam)).toEqual({ since: lastLook.toISOString(), lastSeenAt: expect.any(String) });
    const reload = await home(sam);
    expect(reload.since).toBe(lastLook.toISOString());
    expect(paths(reload.changes)).toEqual(['/General/later.md']);

    // Once this visit is over too, what it showed is old news.
    await t.db.query(`UPDATE files_home_visits SET last_seen_at = now() - interval '1 hour' WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
    const next = await home(sam);
    expect(next.since).not.toBe(lastLook.toISOString());
    expect(next.changes).toEqual([]);

    // Each person's visits are their own.
    expect((await home(alex)).since).toBeNull();
  });

  it("shows what a person did in their Private folder to them alone with `include=own`, never to their key", async () => {
    const root = (await t.db.query<{ root_id: string }>(`SELECT root_id FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [ws, alex.userId])).rows[0]!.root_id;
    const diary = await upload(alex, root, 'diary.md', '# Diary');
    await stored(diary.id);
    expect((await home(alex)).changes.some((change: Json) => change.nodeId === diary.id)).toBe(false);
    expect((await home(alex, 'own,repos,lines,routines')).changes[0]).toMatchObject({ nodeId: diary.id, kind: 'create', by: { userId: alex.userId, agent: null } });
    expect(JSON.stringify(await home(sam, 'own,repos,lines,routines'))).not.toContain('diary');

    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    const res = await fetch(`${t.url}/v1/workspaces/${ws}/files-home?include=own,repos,lines,routines`, { headers: { authorization: `Bearer ${key}` } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('diary');
    // The folders a key opens are there, with the person's own changes in them.
    expect(text).toContain('/Design/secret.md');
  });

  it("answers 404 to someone who isn't in the workspace", async () => {
    const stranger = await t.signUp('Dana Brooks');
    await stranger.agent.get(`/v1/workspaces/${ws}/files-home`).expect(404);
    await stranger.agent.post(`/v1/workspaces/${ws}/files-home/seen`).expect(404);
  });
});
