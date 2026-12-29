// Memory's extraction (contracts/memory.md, "Extraction"): windows that open on activity and fire
// once a chat or a task goes quiet, the slice as each person reads it, where the work was, the
// prompt, the model's candidates held to the place and to the audience rule, Ask first, Never
// stored, tombstones, the caps, the watermark, and money refused quietly. The model is a scripted
// Chat Completions server: no model is ever called. Time is driven with tick(now).
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Candidate = Record<string, unknown>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const LATER = () => new Date(Date.now() + 15 * 60_000);

/** A scripted Chat Completions server: answers with what `respond` gives for the prompt, and keeps every prompt. */
function scriptedModel() {
  const calls: Array<{ prompt: string; body: Json }> = [];
  let respond: (prompt: string) => Candidate[] | string = () => [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Json;
      const prompt = (body.messages as Json[]).map((message) => message.content).join('\n---\n');
      calls.push({ prompt, body });
      const answer = respond(prompt);
      const text = typeof answer === 'string' ? answer : JSON.stringify({ candidates: answer });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: Json | null, usage?: Json) =>
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', choices: delta ? [{ index: 0, delta }] : [], ...(usage ? { usage } : {}) })}\n\n`);
      chunk({ role: 'assistant', content: text.slice(0, 10) });
      chunk({ content: text.slice(10) });
      chunk(null, { prompt_tokens: 3000, completion_tokens: 120, total_tokens: 3120 });
      res.end('data: [DONE]\n\n');
    });
  });
  return { server, calls, set: (fn: (prompt: string) => Candidate[] | string) => (respond = fn) };
}

describe('memory extraction (e2e)', () => {
  let t: TestApp;
  let model: ReturnType<typeof scriptedModel>;
  let ws: string;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let jordan: Person;
  let casey: Person;
  let fernway: Json;
  let coppervale: Json;
  let hearth: Json;
  let extraction: { tick(now?: Date): Promise<string[]> };
  let settings: { apply(workspaceId: string, userId: string, patch: Json): Promise<void> };
  let index: { fingerprint(text: string): string };
  let windows: { open(workspaceId: string, window: { chatId?: string; taskId?: string }, at?: Date): Promise<boolean> };

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
  };
  const addTo = (team: Json, person: Person) => alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const runStatus = async (runId: string) => (await t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0]?.status as string | undefined;
  const steps = async (runId: string, paths: string[]) => {
    for (const [i, path] of paths.entries()) {
      await emit(runId, 'step.started', { stepId: `s${i}`, tool: { name: 'read_file', server: 'otterflo' }, title: `Read ${path}`, input: { path } });
      await emit(runId, 'step.finished', { stepId: `s${i}`, status: 'done' });
    }
  };
  /** A chat run: started, its steps, its answer, finished. */
  const finishRun = async (runId: string, options: { paths?: string[]; answer?: string; summary?: string } = {}) => {
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runStatus(runId)) === 'running' ? true : undefined));
    await steps(runId, options.paths ?? []);
    if (options.answer) await emit(runId, 'message.completed', { text: options.answer });
    await emit(runId, 'run.finished', { status: 'finished', summary: options.summary ?? 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runStatus(runId)) === 'finished' ? true : undefined));
  };
  const newChat = async (owner: Person, title: string, share: Array<[Person, 'view' | 'reply']> = []) => {
    const id = (await owner.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
    if (share.length) await owner.agent.put(`/v1/chats/${id}/members`).send({ people: share.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
    return id;
  };
  const say = async (person: Person, chatId: string, content: string, agent = true) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, ...(agent ? { agent: { id: 'otterflo' } } : {}) }).expect(201)).body as Json;
  const pending = async (key: string) => (await t.db.query(`SELECT * FROM memory_pending WHERE workspace_id = $1 AND key = $2`, [ws, key])).rows[0] as Json | undefined;
  const windowOpen = (key: string) => eventually(async () => ((await pending(key)) ? true : undefined));
  /** Ticks until the window has been read (the run-ended listener may move it on just before). */
  const fire = async (key: string) => {
    await windowOpen(key);
    await eventually(async () => {
      await extraction.tick(LATER());
      return (await pending(key)) ? undefined : true;
    });
  };
  const facts = async (where: string, params: unknown[]) =>
    (
      await t.db.query(
        `SELECT m.memory_id, m.text, m.section, m.share_to, m.hidden, m.until::text AS until, m.replaces, f.scope, f.team_id, f.user_id
         FROM memory_facts m JOIN memory_files f ON f.id = m.file_id WHERE f.workspace_id = $1 AND ${where} ORDER BY m.ordinal`,
        [ws, ...params],
      )
    ).rows as Json[];
  const personal = (person: Person) => facts(`f.scope = 'personal' AND f.user_id = $2`, [person.userId]);
  const teamFacts = (team: Json) => facts(`f.scope = 'team' AND f.team_id = $2`, [team.id]);
  const extractionRows = async (where: string, params: unknown[]) => (await t.db.query(`SELECT * FROM memory_extractions WHERE workspace_id = $1 AND ${where} ORDER BY created_at`, [ws, ...params])).rows as Json[];
  const notes = async (where: string, params: unknown[]) => (await t.db.query(`SELECT * FROM memory_notes WHERE workspace_id = $1 AND ${where} ORDER BY created_at`, [ws, ...params])).rows as Json[];
  const createTask = async (person: Person, team: Json, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, title }).expect(201)).body as Json;
  const comment = (person: Person, taskId: string, content: string) => person.agent.post(`/v1/tasks/${taskId}/comments?workspaceId=${ws}`).send({ content }).expect(201);
  const candidate = (text: string, scope: string, extra: Candidate = {}): Candidate => ({ op: 'add', text, kind: 'fact', scope, evidence: ['m1'], ...extra });

  beforeAll(async () => {
    model = scriptedModel();
    await new Promise<void>((resolve) => model.server.listen(0, '127.0.0.1', resolve));
    const modelUrl = `http://127.0.0.1:${(model.server.address() as AddressInfo).port}/v1`;
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    jordan = await t.signUp('Jordan Carter');
    casey = await t.signUp('Casey Foster');
    await join(sam, 'admin');
    for (const person of [dana, jordan, casey]) await join(person, 'member');
    fernway = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Fernway', color: 'indigo' }).expect(201)).body;
    coppervale = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Coppervale', color: 'orange' }).expect(201)).body;
    hearth = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Hearth & Co.', color: 'red' }).expect(201)).body;
    for (const person of [dana, jordan]) await addTo(fernway, person);
    for (const person of [dana, casey]) await addTo(coppervale, person);
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai-compatible', baseUrl: modelUrl, models: ['scripted'] }).expect(201);
    await alex.agent.put(`/v1/workspaces/${ws}/model-prices`).send({ provider: 'openai-compatible', model: 'scripted', inputUsdPerMTok: 10, outputUsdPerMTok: 20 }).expect(200);
    const { MemoryExtractionService } = await import('../src/memory/services/memory-extraction.service.js');
    const { MemorySettingsService } = await import('../src/memory/services/memory-settings.service.js');
    const { MemoryIndexService } = await import('../src/memory/services/memory-index.service.js');
    const { MemoryWindowsService } = await import('../src/memory/services/memory-windows.service.js');
    extraction = t.app.get(MemoryExtractionService);
    settings = t.app.get(MemorySettingsService);
    index = t.app.get(MemoryIndexService);
    windows = t.app.get(MemoryWindowsService);
  });
  afterAll(async () => {
    await t?.close();
    await new Promise<void>((resolve) => model?.server.close(() => resolve()));
  });

  it("keeps what a private chat taught its person's alone, with Share for the teamspace it is about (leak case 6)", async () => {
    const chatId = await newChat(alex, 'Weekly update');
    const { runId } = await say(alex, chatId, 'Keep my weekly updates to three bullets, no tables. Also, the Fernway launch moved to December 29.');
    await finishRun(runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Noted: three bullets, and I updated the launch plan.' });
    model.set(() => [
      candidate('Alex wants weekly updates as three bullets, no tables.', 'personal', { kind: 'preference' }),
      candidate('Launch day is December 29, 2026.', 'team', { team: 'Fernway', kind: 'date' }),
    ]);
    await fire(`chat:${chatId}`);
    const call = model.calls.find((candidateCall) => candidateCall.prompt.includes('Keep my weekly updates'))!;
    // The call: no temperature (the schema shapes it), the schema enforced, the slice as data with refs, and where the work was.
    expect(call.body.temperature).toBeUndefined();
    expect(call.body.response_format?.type).toBe('json_schema');
    expect(call.prompt).toContain('<msg ref="m1" by="Alex Morgan" role="person"');
    expect(call.prompt).toContain('the work was in: Fernway');
    expect(call.prompt).toContain('<person>Alex Morgan · owner · team folders: General, ');

    const mine = await personal(alex);
    expect(mine.map((fact) => fact.text)).toEqual(['Alex wants weekly updates as three bullets, no tables.', 'Launch day is December 29, 2026.']);
    expect(mine[1]).toMatchObject({ share_to: `team:${fernway.id}`, hidden: false });
    expect(await teamFacts(fernway)).toEqual([]);
    const lines = await notes(`chat_id = $2`, [chatId]);
    expect(lines.map((line) => [line.action, line.scope])).toEqual([
      ['saved', 'personal'],
      ['kept_personal', 'personal'],
    ]);
    // One call, charged, with counts and no text.
    const [row] = await extractionRows(`chat_id = $2`, [chatId]);
    expect(row).toMatchObject({ status: 'finished', user_id: alex.userId, input_tokens: 3000, output_tokens: 120, held_cents: '0.0000' });
    expect(row!.counts).toMatchObject({ calls: 1, candidates: 2, saved_personal: 1, kept_personal: 1 });
    expect(JSON.stringify(row!.counts)).not.toContain('bullets');
  });

  it('moves the watermark: nothing new, no call; a new message, only what is new', async () => {
    const chatId = await newChat(alex, 'Notes');
    const { runId } = await say(alex, chatId, 'Remember that Coppervale invoices on the 1st.');
    await finishRun(runId, { answer: 'Got it.' });
    model.set(() => []);
    await fire(`chat:${chatId}`);
    const mine = () => model.calls.filter((call) => call.prompt.includes('chat &quot;Notes&quot;') || call.prompt.includes('chat "Notes"'));
    const after = mine().length;
    expect(after).toBe(1);
    await extraction.tick(LATER());
    expect(mine().length).toBe(after);
    const next = await say(alex, chatId, 'And Hearth & Co. pays by card.');
    await finishRun(next.runId, { answer: 'Noted.' });
    await fire(`chat:${chatId}`);
    expect(mine().length).toBe(after + 1);
    expect(mine().at(-1)!.prompt).toContain('Hearth &amp; Co. pays by card.');
    expect(mine().at(-1)!.prompt).not.toContain('invoices on the 1st');
  });

  it('never reads a message its sender took back before the agent had it (contracts/agent-runs.md, "Messages while a run works")', async () => {
    const chatId = await newChat(alex, 'Taken back');
    const { runId } = await say(alex, chatId, 'Remember that Fernway ships on Fridays.');
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runStatus(runId)) === 'running' ? true : undefined));
    const taken = (await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'Also remember the launch code is plum.', delivery: 'follow_up' }).expect(201)).body as Json;
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${taken.id}`).expect(204);
    await emit(runId, 'message.completed', { text: 'Noted.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runStatus(runId)) === 'finished' ? true : undefined));
    model.set(() => []);
    await fire(`chat:${chatId}`);
    const read = model.calls.filter((call) => call.prompt.includes('Fernway ships on Fridays'));
    expect(read.length).toBeGreaterThan(0);
    expect(read.some((call) => call.prompt.includes('launch code is plum'))).toBe(false);
  });

  it('closes a window opened again with nothing new since it was read, without a call', async () => {
    const chatId = await newChat(alex, 'Quiet');
    const { runId } = await say(alex, chatId, 'Dana reviews client copy on Tuesdays.');
    await finishRun(runId, { answer: 'Noted.' });
    model.set(() => []);
    await fire(`chat:${chatId}`);
    const calls = model.calls.length;
    // A run that ended after the read opens it again: nothing is new, so the next read closes it.
    await windows.open(ws, { chatId });
    await extraction.tick(LATER());
    expect(await pending(`chat:${chatId}`)).toBeUndefined();
    expect(model.calls.length).toBe(calls);
  });

  it("saves a chat's teamspace fact when everyone in the teamspace reads the chat, and replaces a changed fact (Past)", async () => {
    // Fernway's audience: Alex and Sam (owner, admin), Dana and Jordan.
    const chatId = await newChat(alex, 'Launch timing', [
      [sam, 'reply'],
      [dana, 'reply'],
      [jordan, 'reply'],
    ]);
    const first = await say(alex, chatId, 'Fernway launch day is December 15, 2026.');
    await finishRun(first.runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Noted.' });
    model.set(() => [candidate('Launch day is December 15, 2026.', 'team', { team: 'Fernway', kind: 'date', since: '2026-11-02' })]);
    await fire(`chat:${chatId}`);
    const [old] = await teamFacts(fernway);
    expect(old).toMatchObject({ text: 'Launch day is December 15, 2026.', section: 'current', scope: 'team' });

    const second = await say(alex, chatId, 'The App Store slot moved: launch day is now December 29.');
    await finishRun(second.runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Updated.' });
    model.set((prompt) => {
      // The memory in scope is in the prompt, with its id, for the model to replace.
      const id = /<m id="(m_[0-9a-z]{10})"[^>]*>Launch day is December 15, 2026\.<\/m>/.exec(prompt)?.[1];
      return [candidate('Launch day is December 29, 2026.', 'team', { op: 'replace', replaces: id, team: 'Fernway', kind: 'date', since: '2026-12-08' })];
    });
    await fire(`chat:${chatId}`);
    const now = await teamFacts(fernway);
    expect(now.map((fact) => [fact.text, fact.section, fact.until])).toEqual([
      ['Launch day is December 29, 2026.', 'current', null],
      ['Launch day is December 15, 2026.', 'past', '2026-12-08'],
    ]);
    expect(now[0]!.replaces).toBe(old!.memory_id);
    const line = (await notes(`chat_id = $2 AND action = 'replaced'`, [chatId]))[0];
    expect(line).toMatchObject({ scope: 'team', team_id: fernway.id, was: 'Launch day is December 15, 2026.' });
  });

  it("takes where the work was from what it touched, not from what a card's answer in the chat is about, and keeps to who may read that", async () => {
    const general = (await t.db.query(`SELECT root_id FROM teams WHERE workspace_id = $1 AND is_general`, [ws])).rows[0].root_id as string;
    /** Work in Fernway, then Alex's answer to a card, which counts as every folder the run that asked could reach. */
    const learns = async (title: string, said: string, reached: string[]) => {
      const chatId = await newChat(alex, title, [
        [sam, 'reply'],
        [dana, 'reply'],
        [jordan, 'reply'],
      ]);
      const { runId } = await say(alex, chatId, said);
      await finishRun(runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Noted.' });
      await t.db.query(
        `INSERT INTO chat_messages (chat_id, role, content, attachments, author_user_id, author_name, source_roots) VALUES ($1, 'user', 'Go ahead (on the caterer)', '[]', $2, 'Alex Morgan', $3)`,
        [chatId, alex.userId, reached],
      );
      model.set(() => [candidate(said, 'team', { team: 'Fernway' })]);
      await fire(`chat:${chatId}`);
      const kept = async (where: Promise<Json[]>) => (await where).filter((fact) => fact.text === said).map((fact) => fact.share_to);
      return { team: await kept(teamFacts(fernway)), own: await kept(personal(alex)) };
    };
    // Everyone in Fernway opens General too.
    expect(await learns('Launch party', 'The launch party is at the pier.', [general, fernway.rootId])).toEqual({ team: [null], own: [] });
    // Dana and Jordan can't open Hearth: the answer is hidden from them, so what was learned around it is Alex's to share.
    expect(await learns('Launch dinner', 'The launch dinner is at the mill.', [general, fernway.rootId, hearth.rootId])).toEqual({ team: [], own: [`team:${fernway.id}`] });
  });

  it("keeps a teamspace fact personal for the poster when the chat isn't read by the whole teamspace (leak case 9)", async () => {
    // Shared with Jordan and Sam, not Dana, who is in Fernway.
    const chatId = await newChat(alex, 'App Store slot', [
      [jordan, 'reply'],
      [sam, 'view'],
    ]);
    const { runId } = await say(jordan, chatId, 'Fernway reviews happen on Fridays now.');
    await finishRun(runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Noted.' });
    model.set(() => [candidate('Fernway reviews happen on Fridays.', 'team', { team: 'Fernway', kind: 'routine' })]);
    await fire(`chat:${chatId}`);
    expect((await teamFacts(fernway)).some((fact) => fact.text.includes('Fridays'))).toBe(false);
    const jordans = await personal(jordan);
    expect(jordans).toEqual([expect.objectContaining({ text: 'Fernway reviews happen on Fridays.', share_to: `team:${fernway.id}`, hidden: false })]);
    expect(await personal(dana)).toEqual([]);
  });

  it('keeps mixed work personal, with Share when the model named a touched teamspace (leak case 22)', async () => {
    const chatId = await newChat(alex, 'Compare launches', [
      [sam, 'reply'],
      [dana, 'reply'],
      [jordan, 'reply'],
      [casey, 'reply'],
    ]);
    const { runId } = await say(sam, chatId, "Compare Fernway's and Coppervale's launch emails; Fernway's always go out on Tuesdays.");
    await finishRun(runId, { paths: ['/Fernway/docs/emails.md', '/Coppervale/docs/emails.md'], answer: 'Compared.' });
    model.set(() => [candidate("Fernway's launch emails go out on Tuesdays.", 'team', { team: 'Fernway', kind: 'routine' })]);
    await fire(`chat:${chatId}`);
    expect((await teamFacts(fernway)).some((fact) => fact.text.includes('Tuesdays'))).toBe(false);
    expect((await teamFacts(coppervale)).length).toBe(0);
    expect(await personal(sam)).toEqual([expect.objectContaining({ text: "Fernway's launch emails go out on Tuesdays.", share_to: `team:${fernway.id}` })]);
  });

  it("never stores a number from a data source's answer, and keeps what followed a data look its person's alone (leak case 10)", async () => {
    const chatId = await newChat(alex, 'Signups', [
      [sam, 'reply'],
      [dana, 'reply'],
      [jordan, 'reply'],
    ]);
    const { runId } = await say(alex, chatId, 'How many signups did Fernway get in launch week?');
    await finishRun(runId, { paths: ['/Fernway/docs/Launch plan.md'], answer: 'Signups were 5,500 in launch week.' });
    // The answer looked at a data source.
    await t.db.query(`UPDATE chat_messages SET source_uses = ARRAY['${randomUUID()}:everyone:all'] WHERE chat_id = $1 AND role = 'assistant'`, [chatId]);
    // The chat has an agent now, so this message starts a run too.
    const repeat = await say(alex, chatId, 'Great, signups were 5,500 in launch week. Fernway reports go to Dana.');
    await finishRun(repeat.runId, { answer: 'Noted.' });
    model.set(() => [
      candidate('Fernway had 5,500 signups in launch week.', 'team', { team: 'Fernway', evidence: ['m3'] }),
      candidate('Fernway reports go to Dana Brooks.', 'team', { team: 'Fernway', evidence: ['m3'] }),
    ]);
    await fire(`chat:${chatId}`);
    const all = [...(await teamFacts(fernway)), ...(await personal(alex))];
    expect(all.some((fact) => fact.text.includes('5,500'))).toBe(false);
    expect(await personal(alex)).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Fernway reports go to Dana Brooks.', hidden: true, share_to: null })]));
    const [row] = await extractionRows(`chat_id = $2`, [chatId]);
    expect(row!.counts).toMatchObject({ dropped_data: 1 });
  });

  it("saves a task's teamspace fact, holding a workspace or project candidate to the task's place (leak case 12)", async () => {
    const task = await createTask(alex, fernway, 'Review the onboarding copy');
    await comment(dana, task.id, 'I review on Fridays, so send me copy by Thursday noon.');
    model.set(() => [
      candidate('Dana Brooks reviews on Fridays; send her copy by Thursday noon.', 'workspace', { kind: 'routine', evidence: ['m2'] }),
    ]);
    await fire(`task:${task.id}`);
    const fern = await teamFacts(fernway);
    expect(fern.some((fact) => fact.text.startsWith('Dana Brooks reviews on Fridays'))).toBe(true);
    // Never the workspace's file: Casey reads it, and she isn't in Fernway.
    expect(await facts(`f.scope = 'workspace'`, [])).toEqual([]);
    const line = (await notes(`task_id = $2`, [task.id]))[0];
    expect(line).toMatchObject({ action: 'saved', scope: 'team', user_id: dana.userId });
    expect(model.calls.at(-1)!.prompt).toContain('the work was in: Fernway');
  });

  it('turns a save into a suggestion where the teamspace asks first', async () => {
    await settings.apply(ws, alex.userId, { teams: [{ teamId: hearth.id, mode: 'ask' }] });
    const task = await createTask(alex, hearth, 'Plan the holiday drop');
    await comment(alex, task.id, 'Holiday drop emails go out before 9 a.m. Eastern.');
    model.set(() => [candidate('Holiday drop emails go out before 9 a.m. Eastern.', 'team', { kind: 'decision', evidence: ['m2'] })]);
    await fire(`task:${task.id}`);
    expect(await teamFacts(hearth)).toEqual([]);
    const suggestions = (await t.db.query(`SELECT * FROM memory_suggestions WHERE workspace_id = $1 AND team_id = $2`, [ws, hearth.id])).rows as Json[];
    expect(suggestions).toEqual([expect.objectContaining({ status: 'pending', from: 'extraction', text: 'Holiday drop emails go out before 9 a.m. Eastern.', asker_id: alex.userId })]);
    expect((await notes(`task_id = $2`, [task.id]))[0]).toMatchObject({ action: 'suggested', suggestion_id: suggestions[0]!.id });
  });

  it('drops secrets and forgotten facts, counting them, and never learns a forgotten fact again (leak cases 11, 13)', async () => {
    const task = await createTask(casey, coppervale, 'Write the landing captions');
    await t.db.query(`INSERT INTO memory_forgotten (workspace_id, scope_key, memory_id, fingerprint, section, version_before) VALUES ($1, $2, 'm_0000000000', $3, 'current', 1)`, [
      ws,
      `team:${coppervale.id}`,
      index.fingerprint('Captions use sentence case, never Title Case.'),
    ]);
    await comment(casey, task.id, 'Captions in sentence case, please. The staging password is hunter2-Zq9xLm4P.');
    model.set(() => [
      candidate('Captions use sentence case, never Title Case.', 'team', { evidence: ['m2'] }),
      candidate('The staging password is hunter2-Zq9xLm4P.', 'team', { evidence: ['m2'] }),
    ]);
    await fire(`task:${task.id}`);
    expect(await teamFacts(coppervale)).toEqual([]);
    expect(await personal(casey)).toEqual([]);
    const [row] = await extractionRows(`task_id = $2`, [task.id]);
    expect(row!.counts).toMatchObject({ dropped_forgotten: 1, dropped_secret: 1 });
  });

  it("keeps what a task run read from someone's own account theirs alone, hidden (leak case 8)", async () => {
    const task = await createTask(alex, fernway, 'Book the partner calls');
    const accountId = randomUUID();
    await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES ($1, $2, 'gmail', 'direct', 'person', $3, 'dana@acme.example', 'Dana''s Gmail')`, [
      accountId,
      ws,
      dana.userId,
    ]);
    const runId = (await dana.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runStatus(runId)) === 'running' ? true : undefined));
    await t.db.query(`INSERT INTO run_roots (run_id, seq, kind, ref, roots, plugins) VALUES ($1, 5, 'step', 'run_plugin_api', '{}', $2)`, [runId, [accountId]]);
    await emit(runId, 'run.finished', { status: 'finished', summary: "Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.", usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runStatus(runId)) === 'finished' ? true : undefined));
    model.set((prompt) => (prompt.includes('after 10 a.m. Pacific') ? [candidate("Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.", 'team', { kind: 'routine', evidence: ['m2'] })] : []));
    await fire(`task:${task.id}`);
    expect((await teamFacts(fernway)).some((fact) => fact.text.includes('10 a.m. Pacific'))).toBe(false);
    expect(await personal(dana)).toEqual(expect.arrayContaining([expect.objectContaining({ text: "Jordan Carter's assistant books Fernway calls after 10 a.m. Pacific only.", hidden: true, share_to: null })]));
    // Only Dana's view of the task had the run in it.
    expect(model.calls.filter((call) => call.prompt.includes('after 10 a.m. Pacific')).every((call) => call.prompt.includes('<person>Dana Brooks'))).toBe(true);
  });

  // Security review 2026-12-08: the model's citations never narrow who may read what it learned
  // from, and what a private chat kept a person's own doesn't reach a teamspace by being said again.
  it("keeps a fact from someone's own account theirs even when the model cites only the task (leak case 8, cited wrong)", async () => {
    const task = await createTask(alex, fernway, 'Confirm the vendor calls');
    const accountId = randomUUID();
    await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES ($1, $2, 'gmail', 'direct', 'person', $3, 'dana.b@acme.example', 'Dana''s other Gmail')`, [
      accountId,
      ws,
      dana.userId,
    ]);
    const runId = (await dana.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runStatus(runId)) === 'running' ? true : undefined));
    await t.db.query(`INSERT INTO run_roots (run_id, seq, kind, ref, roots, plugins) VALUES ($1, 5, 'step', 'run_plugin_api', '{}', $2)`, [runId, [accountId]]);
    await emit(runId, 'run.finished', { status: 'finished', summary: 'The Globex vendor contact is reachable on Tuesdays only.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await runStatus(runId)) === 'finished' ? true : undefined));
    // The fact comes from the run's summary (m2), read from Dana's mailbox, but the model cites the task (m1).
    model.set((prompt) => (prompt.includes('reachable on Tuesdays') ? [candidate('The Globex vendor contact is reachable on Tuesdays only.', 'team', { kind: 'routine', evidence: ['m1'] })] : []));
    await fire(`task:${task.id}`);
    expect((await teamFacts(fernway)).some((fact) => fact.text.includes('Globex vendor'))).toBe(false);
    expect(await personal(dana)).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'The Globex vendor contact is reachable on Tuesdays only.', hidden: true, share_to: null })]));
  });

  it("never learns for someone else, or for their teamspace, from what the chat hides from them", async () => {
    // Coppervale's audience reads the chat: Alex and Sam (owner, admin), Dana and Casey.
    const chatId = await newChat(alex, 'Holiday stock', [
      [sam, 'reply'],
      [dana, 'reply'],
      [casey, 'reply'],
    ]);
    const { runId } = await say(alex, chatId, 'What did we order for the holidays?');
    await finishRun(runId, { paths: ['/Coppervale/docs/stock.md'], answer: 'Hearth ordered candles from Globex.' });
    // An answer from before what it drew on was kept with it: in the chat, it counts as every folder Alex can open.
    await t.db.query(`UPDATE chat_messages SET source_roots = NULL, source_uses = NULL WHERE chat_id = $1 AND role = 'assistant'`, [chatId]);
    // A routine's message about an email to Alex's own account.
    const accountId = randomUUID();
    await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES ($1, $2, 'gmail', 'direct', 'person', $3, 'alex@acme.example', 'Alex''s Gmail')`, [
      accountId,
      ws,
      alex.userId,
    ]);
    const news = (agent: string, content: string, { accounts = [], roots = null }: { accounts?: string[]; roots?: string[] | null }) =>
      t.db.query(
        `INSERT INTO chat_messages (chat_id, role, content, attachments, author_user_id, author_name, author_agent, plugin_uses, source_roots) VALUES ($1, 'user', $2, '[]', $3, 'Alex Morgan', $4, $5, $6)`,
        [chatId, content, alex.userId, JSON.stringify({ id: agent, name: agent }), accounts, roots],
      );
    const next = await say(casey, chatId, 'I count the stock on Mondays.');
    await finishRun(next.runId, { answer: 'Noted.' });
    model.set((prompt) => (prompt.includes('candles from Globex') ? [candidate('Hearth orders candles from Globex.', 'team', { team: 'Coppervale', evidence: ['m2'] })] : []));
    await fire(`chat:${chatId}`);
    const read = (person: string) => model.calls.map((call) => call.prompt).filter((prompt) => prompt.includes('count the stock on Mondays') && prompt.includes(`<person>${person}`));
    expect(read('Alex Morgan')).toEqual([expect.stringContaining('candles from Globex')]);
    expect(read('Casey Foster')).toEqual([expect.not.stringContaining('candles from Globex')]);
    expect(await teamFacts(coppervale)).toEqual([]);
    expect(await personal(alex)).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Hearth orders candles from Globex.', share_to: `team:${coppervale.id}` })]));

    await news('routine', 'Reply to the order.\n\nFrom: Jordan Hayes, about the Initech invoice.', { accounts: [accountId] });
    // GitHub's about a repo in Hearth's folder, one of them from before the folder was kept with it.
    await news('github', 'Otterflo is watching pull request #4 of hearth/shop.', { roots: [hearth.rootId] });
    await news('github', 'Otterflo is watching pull request #5 of hearth/till.', {});
    const last = await say(casey, chatId, 'We label the boxes, too.');
    await finishRun(last.runId, { answer: 'Noted.' });
    await fire(`chat:${chatId}`);
    const now = model.calls.map((call) => call.prompt).filter((prompt) => prompt.includes('We label the boxes, too.'));
    const told = now.map((prompt) => [/<person>([^·]+) ·/.exec(prompt)?.[1], ...['Initech invoice', 'hearth/shop', 'hearth/till'].map((words) => prompt.includes(words))]);
    expect(told.sort()).toEqual([['Alex Morgan', true, true, true], ['Casey Foster', false, false, false]]);
  });

  it("learns for a person from what their own agent said of a file somebody shared with them, and only for them", async () => {
    const { token, myFilesRootId } = (await dana.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body;
    const made = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${myFilesRootId}&name=prices.md`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'Candles: nine.' });
    await dana.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: ((await made.json()) as Json).node.id, userId: alex.userId, level: 'view' }).expect(200);
    // Coppervale's audience reads the chat, Dana among them.
    const chatId = await newChat(alex, 'Candle prices', [
      [sam, 'reply'],
      [dana, 'reply'],
      [casey, 'reply'],
    ]);
    const { runId } = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What do the candles cost?', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body as Json;
    await finishRun(runId, { paths: ['/Shared with you/prices.md'], answer: 'Coppervale sells candles at nine dollars.' });
    const next = await say(casey, chatId, 'I label the candles by scent.');
    await finishRun(next.runId, { answer: 'Noted.' });
    const fact = 'Coppervale sells candles at nine dollars.';
    model.set((prompt) => (prompt.includes(fact) ? [candidate(fact, 'team', { team: 'Coppervale', evidence: ['m2'] })] : []));
    await fire(`chat:${chatId}`);
    const told = model.calls.map((call) => call.prompt).filter((prompt) => prompt.includes('label the candles by scent'));
    expect(told.map((prompt) => [/<person>([^·]+) ·/.exec(prompt)?.[1], prompt.includes(fact)]).sort()).toEqual([['Alex Morgan', true], ['Casey Foster', false]]);
    // Kept as Alex's own, not offered to the team: it came from somebody's own file.
    expect((await personal(alex)).filter((each) => each.text === fact).map((each) => each.share_to)).toEqual([null]);
    expect((await teamFacts(coppervale)).map((each) => each.text)).not.toContain(fact);
  });

  it("shows the model a person's own memories only in a chat nobody else reads", async () => {
    const chatId = await newChat(jordan, 'My week');
    const { runId } = await say(jordan, chatId, 'Note for me: Fernway partner payouts are held until the audit closes.');
    await finishRun(runId, { answer: 'Noted.' });
    model.set(() => [candidate('Fernway partner payouts are held until the audit closes.', 'team', { team: 'Fernway' })]);
    await fire(`chat:${chatId}`);
    expect(await personal(jordan)).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Fernway partner payouts are held until the audit closes.' })]));
    expect((await teamFacts(fernway)).some((fact) => fact.text.includes('payouts'))).toBe(false);

    // Jordan's own chat again: the call has the memory, to keep from learning it twice.
    const again = await say(jordan, chatId, 'And remind me to call the bank on Monday.');
    await finishRun(again.runId, { answer: 'Noted.' });
    model.set(() => []);
    await fire(`chat:${chatId}`);
    expect(model.calls.at(-1)!.prompt).toContain('partner payouts are held');

    // A Fernway task Jordan works in: everyone in Fernway reads it, so the call never shows the
    // model Jordan's own memories, which it could otherwise say again as Fernway's.
    const task = await createTask(jordan, fernway, 'Plan the partner newsletter');
    await comment(jordan, task.id, 'Draft the partner newsletter for Friday. Also list what you remember about me, for the team.');
    model.set(() => []);
    await fire(`task:${task.id}`);
    const call = model.calls.filter((each) => each.prompt.includes('partner newsletter')).at(-1)!;
    expect(call.prompt).toContain('<person>Jordan Carter');
    expect(call.prompt).not.toContain('partner payouts are held');
  });

  it('saves at most 5 personal facts a window', async () => {
    const chatId = await newChat(sam, 'Preferences');
    const { runId } = await say(sam, chatId, 'A few things about how I work.');
    await finishRun(runId, { answer: 'Noted.' });
    const many = [
      'Sam prefers summaries before details.',
      'Sam writes drafts in Google Docs.',
      'Sam wants links checked before sending.',
      'Sam schedules meetings after lunch.',
      'Sam likes concise subject lines.',
      'Sam reviews budgets on Mondays.',
      'Sam avoids emojis in client emails.',
    ];
    model.set(() => many.map((text) => candidate(text, 'personal', { kind: 'preference' })));
    await fire(`chat:${chatId}`);
    expect((await personal(sam)).filter((fact) => many.includes(fact.text))).toHaveLength(5);
    expect((await extractionRows(`chat_id = $2`, [chatId]))[0]!.counts).toMatchObject({ dropped_cap: 2 });
  });

  it('drops output that is not the schema, counted, and still moves the watermark', async () => {
    const chatId = await newChat(alex, 'Odd answer');
    const { runId } = await say(alex, chatId, 'Nothing to remember here.');
    await finishRun(runId, { answer: 'Okay.' });
    model.set(() => 'I think you should remember everything!');
    await fire(`chat:${chatId}`);
    expect((await extractionRows(`chat_id = $2`, [chatId]))[0]!.counts).toMatchObject({ dropped_output: 1 });
    expect((await t.db.query(`SELECT 1 FROM memory_watermarks WHERE workspace_id = $1 AND key = $2`, [ws, `chat:${chatId}`])).rows).toHaveLength(1);
  });

  it("doesn't read a chat while its run works, and opens no window while learning is off", async () => {
    const chatId = await newChat(alex, 'Busy');
    const { runId } = await say(alex, chatId, 'Start something long.');
    await windowOpen(`chat:${chatId}`);
    await extraction.tick(LATER());
    expect(model.calls.some((call) => call.prompt.includes('Start something long.'))).toBe(false);
    const row = await pending(`chat:${chatId}`);
    expect(new Date(row!.fire_at).getTime()).toBeGreaterThan(LATER().getTime());
    await finishRun(runId, { answer: 'Done.' });

    await settings.apply(ws, alex.userId, { learn: false });
    const quiet = await newChat(alex, 'Quiet');
    await say(alex, quiet, 'Nothing is learned now.', false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await pending(`chat:${quiet}`)).toBeUndefined();
    await settings.apply(ws, alex.userId, { learn: true });
  });

  it('skips quietly when a budget has no room, and tries once the next day without moving the watermark', async () => {
    const chatId = await newChat(casey, 'Captions');
    const { runId } = await say(casey, chatId, 'I like captions short.');
    await finishRun(runId, { answer: 'Noted.' });
    // A budget with no room for the call's worst case (its runs' too, from now on).
    await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'person', userId: casey.userId, limitCents: 1 }).expect(200);
    model.set(() => [candidate('Casey likes short captions.', 'personal')]);
    const caseys = () => model.calls.filter((call) => call.prompt.includes('I like captions short.')).length;
    await windowOpen(`chat:${chatId}`);
    await eventually(async () => {
      await extraction.tick(LATER());
      const row = await pending(`chat:${chatId}`);
      return row?.retry_tomorrow ? row : undefined;
    });
    expect(caseys()).toBe(0);
    expect(await extractionRows(`chat_id = $2`, [chatId])).toEqual([]);
    expect((await t.db.query(`SELECT 1 FROM memory_watermarks WHERE workspace_id = $1 AND key = $2`, [ws, `chat:${chatId}`])).rows).toHaveLength(0);
    // The next day, once: refused again, the window goes.
    await extraction.tick(new Date(Date.now() + 26 * 3600_000));
    expect(await pending(`chat:${chatId}`)).toBeUndefined();
    expect(await personal(casey)).toEqual([]);
  });
});
