// The names a shared chat's other readers must not see (contracts/chat-sharing.md, "Hidden parts"):
// a file, a task, a repo in a folder they can't open, in a run, in its events, stored and live, and
// wherever else the same words come. Alex's agent works in Finance; Sam reads the chat and isn't in
// Finance. The test plays the runner, and starts agents through SwarmsService with a run's caller,
// as the MCP tools do. The fake provider stands in for GitHub.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatFilesRootName, privateRootId } from '../src/chats/lib/chat-files.js';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import { MY_FILES } from '../src/my-files/lib/my-files.js';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
const WEBHOOK_SECRET = 'e2e-github-webhook-secret';
const INSTALLATION = String(900_000 + Math.floor(Math.random() * 100_000));
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

interface SseEvent {
  id: number;
  event: string;
  data: Json;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.some((line) => line.startsWith('event: ')))
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

describe("names a shared chat's other readers must not see (e2e)", () => {
  let t: TestApp;
  let ws: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Finance. */
  let casey: Person;
  let general: Json;
  let finance: Json;
  /** Finance's repo, acme/ledger at /Finance/ledger, and General's, acme/site at /General/site. */
  let ledger: Json;
  let site: Json;
  let deliveries = 0;
  let swarms: any;
  let runsService: any;
  /** Closes each stream a test left open. */
  const leaves: Array<() => Promise<void>> = [];

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const turnEnded = (runId: string, turn: number) =>
    internal('POST', `/internal/runs/${runId}/turn-ended`, { turn, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 60 }, spentCents: 0, summary: null });
  const run = async (person: Person, runId: string) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(alex, runId)).status === status ? true : undefined), 15_000);
  const stored = async (runId: string): Promise<Array<{ seq: number; type: string; data: Json }>> =>
    (await t.db.query(`SELECT "seq", "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const storedOne = (runId: string, type: string) => eventually(async () => (await stored(runId)).find((event) => event.type === type), 15_000);
  /** An ended run's events as a person reads them, after `since`. */
  const events = async (person: Person, runId: string, since?: number) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events${since !== undefined ? `?since=${since}` : ''}`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  /** A stream left open: what came so far, and whether the server ended it. */
  const stays = async (path: string, headers: Record<string, string>) => {
    const res = await fetch(`${t.url}${path}`, { headers });
    expect(res.status).toBe(200);
    const stream = { text: '', ended: false };
    const [reader, decoder] = [res.body!.getReader(), new TextDecoder()];
    leaves.push(() => reader.cancel());
    void (async () => {
      for (let read = await reader.read(); !read.done; read = await reader.read()) stream.text += decoder.decode(read.value, { stream: true });
      stream.ended = true;
    })().catch(() => undefined);
    return stream;
  };
  /** A run's events as they come to a person. */
  const listens = (person: Person, runId: string) => stays(`/v1/runs/${runId}/events`, { authorization: `Bearer ${person.key}` });
  /** A person's browser, signed in: what it sends along. */
  const cookies = new Map<string, string>();
  const cookieOf = async (person: Person) => {
    if (!cookies.has(person.userId)) {
      const headers = { 'content-type': 'application/json', origin: 'http://localhost:4301' };
      const res = await fetch(`${t.url}/api/auth/sign-in/email`, { method: 'POST', headers, body: JSON.stringify({ email: person.email, password: PASSWORD }) });
      cookies.set(person.userId, res.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '));
    }
    return cookies.get(person.userId)!;
  };
  /** What a person's browser hears of repos, on the stream it keeps open. */
  const hears = async (person: Person) => {
    const stream = await stays('/v1/me/events?only=github', { cookie: await cookieOf(person) });
    // Whole events alone: the last one may still be on its way.
    return () => parseSse(stream.text.slice(0, stream.text.lastIndexOf('\n\n') + 1)).map((event) => [event.event, event.data.mountId, event.data.branch]);
  };
  const eventOf = async (person: Person, runId: string, type: string, since?: number) => (await events(person, runId, since)).find((event) => event.event === type)!.data;
  /**
   * What each of the API's read routes about the workspace, its chats, runs, tasks and repos answers
   * a person, by its address, whatever the status: every route the API's own description lists, for
   * each of these ids (a run's events apart: `events` and `listens` read them).
   */
  const everything = async (person: Person, ids: Record<string, readonly string[]>) => {
    const { paths } = (await (await fetch(`${t.url}/docs/openapi.json`)).json()) as { paths: Record<string, Json> };
    const addresses = Object.entries(paths).flatMap(([path, { get }]) => {
      if (!get || path.endsWith('/events') || !/^\/v1\/(approvals|chats|plugins\/repos|runs|swarms|tasks|workspaces)\//.test(path)) return [];
      const asked = ((get.parameters ?? []) as Json[]).filter((each) => each.in === 'query' && ids[each.name]).map((each) => each.name as string);
      const each = (address: string, name: string, key: (value: string) => string) => (ids[name] ?? []).map((value) => address.replace(`{${name}}`, value) + key(value));
      let all = [path];
      for (const [, name] of path.matchAll(/\{(\w+)\}/g)) all = all.flatMap((address) => each(address, name!, () => ''));
      for (const name of asked) all = all.flatMap((address) => each(address, name, (value) => `${address.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`));
      return all;
    });
    const headers = { cookie: await cookieOf(person) };
    const answers = new Map<string, string>();
    const left = [...new Set(addresses)];
    const worker = async () => {
      for (let address = left.pop(); address; address = left.pop()) {
        const res = await fetch(`${t.url}${address}`, { headers, signal: AbortSignal.timeout(20_000) });
        answers.set(address, `${res.status} ${await res.text()}`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return answers;
  };
  const signUp = async (name: string): Promise<Person> => ({ ...(await t.signUp(name)), key: '' });
  const withKey = async (person: Person): Promise<Person> => ({
    ...person,
    key: (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string,
  });
  const join = async (person: Person, role = 'member'): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return withKey(person);
  };
  /** A webhook of the workspace's GitHub app. */
  const webhook = async (event: string, payload: Json) => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(INSTALLATION) }, ...payload }));
    await t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `hidden-${INSTALLATION}-${++deliveries}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'))
      .expect(200);
  };
  /** A run's caller, as the MCP server builds it from the run's token. */
  const callerOf = async (runId: string) => {
    const record = await runsService.byId(runId);
    const agent = { id: record.agent.id, name: record.agent.name };
    const actor = {
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: agent.name, workspaceId: ws },
      activeWorkspaceId: ws,
      run: { id: runId, agent, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
    return { kind: 'run' as const, actor, run: record };
  };
  /** A chat of Alex's alone, and its run, at work, with the repos it got. */
  const lonelyRun = async (content: string, sent: Json = {}) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' }, ...sent }).expect(201)).body.runId as string;
    const { repos } = (await internal('GET', `/internal/runs/${runId}/context`)).body;
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    return { chatId, runId, repos: repos as Json[] };
  };
  /** A chat of Alex's that Sam and Casey read, and its run, at work. `sent`: what else his message has. */
  const sharedRun = async (content: string, sent: Json = {}) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const people = [sam, casey].map((person) => ({ userId: person.userId, access: 'reply' }));
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people }).expect(200);
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' }, ...sent }).expect(201)).body.runId as string;
    await internal('GET', `/internal/runs/${runId}/context`);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    return { chatId, runId };
  };
  /** A person's new file in a team's folder, or in their own files. */
  const file = async (person: Person, name: string, team?: Json) => {
    const { token, myFilesRootId } = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body;
    const address = `${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${team?.rootId ?? myFilesRootId}&name=${name}`;
    const res = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'Twelve.' });
    return { nodeId: ((await res.json()) as Json).node.id as string };
  };
  /** The run's agent reads a file of the workspace. */
  const reads = async (runId: string, path: string) => {
    const stepId = randomUUID();
    await emit(runId, 'step.started', { stepId, tool: { name: 'read_file', server: 'otterflo' }, title: `Read ${path.split('/').at(-1)}`, input: { path } });
    await emit(runId, 'step.finished', { stepId, status: 'ok', summary: 'Version 1' });
  };
  /** The run's agent asks to save a file, and Alex says no, with a reason: the runner puts it on the step too. */
  const refused = async (runId: string, path: string, message: string) => {
    const [id, stepId, title] = [randomUUID(), randomUUID(), `Save ${path.split('/').at(-1)}`];
    await emit(runId, 'step.started', { stepId, tool: { name: 'write_file', server: 'otterflo' }, title, input: { path } });
    await emit(runId, 'approval.requested', { approval: { id, tool: 'write_file', title, details: `Otterflo wants to save ${path}.`, input: { path } } });
    await waitForStatus(runId, 'waiting_approval');
    await alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'deny', message }).expect(200);
    await waitForStatus(runId, 'running');
    await emit(runId, 'step.finished', { stepId, status: 'denied', summary: `Denied: ${message}` });
    return { id, stepId };
  };
  /** The run asks Alex with a card of two buttons. */
  const asks = async (runId: string, id: string, title: string, label: string) => {
    const { DecisionCardsService } = await import('../src/decision-cards/services/decision-cards.service.js');
    const { actor, run: record } = await callerOf(runId);
    const cards = (t.app.get(DecisionCardsService) as any).for({ actor, run: async () => record, github: null });
    return (await cards.ask({ id, title, options: [{ label, primary: true }, { label: 'Hold' }], other: true })).card.approvalId as string;
  };
  /** What a turn of the run changed in a repo, as the runner reports it: nothing, unless files are given. */
  const changed = async (runId: string, turn: number, repo: Json, branch: string, files: string[] = []) => {
    const file = (path: string) => ({ path, oldPath: null, status: 'modified', additions: 1, deletions: 0, binary: false, generated: false, patch: null, omitted: 'too_large' });
    const sha = (of: number) => String.fromCharCode(96 + of).repeat(40);
    const res = await internal('POST', `/internal/runs/${runId}/turns/${turn}/changes`, {
      mountId: repo.id,
      branch,
      baseBranch: 'main',
      startSha: sha(turn),
      endSha: sha(turn + 1),
      startClean: true,
      endClean: true,
      commits: [],
      commitCount: 0,
      files: files.map(file),
      moreFiles: { count: 0, additions: 0, deletions: 0 },
      additions: files.length,
      deletions: 0,
      snapshot: null,
    });
    expect(res).toEqual({ status: 204, body: {} });
  };
  const finish = async (runId: string, data: Json = {}) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [], ...data });
    await eventually(async () => ((await run(alex, runId)).finishedAt ? true : undefined), 15_000);
  };
  /** A Mac of Alex's, awake, with Claude Code set up. */
  const newMac = async (name: string) => {
    const mac = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name }).expect(201)).body as Json;
    const beat = await asRunner(mac.token, 'POST', '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: { version: '2.1.323', plan: 'max' } });
    expect(beat.status).toBe(200);
    return mac as { id: string; token: string };
  };
  const asRunner = async (bearer: string, method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, { method, headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  type Mac = Awaited<ReturnType<typeof newMac>>;
  /** The Mac takes a run sent to it, and starts it. */
  const startsOn = async (mac: Mac, runId: string) => {
    expect((await asRunner(mac.token, 'POST', `/v1/runner/runs/${runId}/claim`)).status).toBe(200);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
  };
  /** A chat of Alex's alone, and its run, at work on one of his Macs. */
  const ownRun = async (mac: Mac, content: string) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const sent = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'claude-code', where: `mac:${mac.id}` } }).expect(201);
    await startsOn(mac, sent.body.runId);
    return { chatId, runId: sent.body.runId as string };
  };
  const share = (chatId: string) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [sam, casey].map((person) => ({ userId: person.userId, access: 'reply' })) }).expect(200);
  /** Alex moves a run to another of his Macs. The one it is on, still awake, ends it there, saying what it pushed and what it couldn't. */
  const moves = async (runId: string, to: Mac, saved: Json = {}) => {
    const moving = alex.agent.post(`/v1/runs/${runId}/move`).send({ where: `mac:${to.id}` }).then((res) => res);
    await storedOne(runId, 'run.stopped');
    await finish(runId, { status: 'stopped', summary: 'Stopped.', ...saved });
    return (await moving).body as Json;
  };
  /** The worker that lets Otterflo cloud run Claude Code, on the workspace's own key. */
  const worker = ['claude-code|e2e-worker', 'sandbox:docker|e2e-worker'];
  let keyed = false;
  const cloudOpens = async () => {
    if (!keyed) await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-local-only' }).expect(201);
    keyed = true;
    await t.redis.hset('otterflo:agents:available', ...worker.flatMap((each) => [each, String(Date.now() + 120_000)]));
  };
  const cloudCloses = () => t.redis.hdel('otterflo:agents:available', ...worker);
  /** Alex finishes a run of his Mac's in Otterflo cloud, where it says something and ends. */
  const finishesInCloud = async (runId: string, { text, summary }: { text: string; summary: string }) => {
    const cloud = (await alex.agent.post(`/v1/runs/${runId}/finish-in-cloud`).expect(201)).body as Json;
    await finish(runId, { status: 'stopped' });
    await emit(cloud.id, 'run.started', {});
    await emit(cloud.id, 'message.completed', { text });
    await finish(cloud.id, { summary });
    return cloud.id as string;
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    const owner = await signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = await withKey(owner);
    sam = await join(await signUp('Sam Taylor'));
    casey = await join(await signUp('Casey Reed'));
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: casey.userId }).expect(204);
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    for (const name of ['ledger', 'site']) fake.addRepo(INSTALLATION, `acme/${name}`, { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = encodeURIComponent(new URL(url).searchParams.get('state')!);
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${state}`).expect(302);
    const mount = async (repo: string, path: string) => (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo, path }).expect(201)).body as Json;
    ledger = await mount('acme/ledger', '/Finance/ledger');
    site = await mount('acme/site', '/General/site');
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const leave of leaves.splice(0)) await leave().catch(() => undefined);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('names the agents a run waits for only to readers who can open their tasks, in the run and in its events', async () => {
    const { runId } = await sharedRun('Close the quarter');
    const { started } = await swarms.start(await callerOf(runId), {
      helpers: [
        { title: 'Q4 forecast', instructions: 'Check it.', team: 'Finance', scope: { write: ['/Finance/forecast'] } },
        { title: 'Meeting notes', instructions: 'Tidy them.', team: 'General', scope: { write: ['/General/notes'] } },
      ],
    });
    const [forecast, notes] = (started as Json[]).map((helper) => helper.helper as string);
    expect((await turnEnded(runId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(runId, 'waiting_helpers');
    const waiting = await storedOne(runId, 'run.waiting_helpers');
    expect(waiting.data).toEqual({ helpers: [forecast, notes], until: 'all', turn: 1 });

    expect((await run(sam, runId)).helpersWait).toEqual({ since: expect.any(String), until: 'all', helpers: [notes] });
    for (const person of [alex, casey]) expect((await run(person, runId)).helpersWait.helpers).toEqual([forecast, notes]);

    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await finish(runId, { status: 'stopped' });
    expect(await eventOf(sam, runId, 'run.waiting_helpers')).toEqual({ seq: waiting.seq, helpers: [notes], until: 'all', turn: 1 });
    // Read again from just before it, the events that say where their tasks are aren't sent again: the answer is the same.
    expect(await eventOf(sam, runId, 'run.waiting_helpers', waiting.seq - 1)).toEqual({ seq: waiting.seq, helpers: [notes], until: 'all', turn: 1 });
    for (const person of [alex, casey]) expect(await eventOf(person, runId, 'run.waiting_helpers')).toEqual({ seq: waiting.seq, ...waiting.data });
  });

  it("names the repos a run didn't get only to readers who can open their folders", async () => {
    await webhook('installation_repositories', { action: 'removed', repositories_removed: [{ full_name: 'acme/ledger' }], repositories_added: [] });
    const { runId } = await sharedRun('What changed in the code?', { about: { kind: 'repo', id: ledger.id } });
    await webhook('installation_repositories', { action: 'added', repositories_removed: [], repositories_added: [{ full_name: 'acme/ledger' }] });
    await finish(runId);
    const text = "No checkout of acme/ledger in this run: it isn't shared with the GitHub app any more. An owner or admin can share it again on GitHub.";
    const unnamed = "No checkout of some repos in this run: they aren't shared with the GitHub app any more. An owner or admin can share them again on GitHub.";
    const sent = { seq: expect.any(Number), kind: 'repos', reason: 'repos_removed', link: 'plugins_github' };
    expect(await eventOf(sam, runId, 'run.notice')).toEqual({ ...sent, text: unnamed });
    for (const person of [alex, casey]) expect(await eventOf(person, runId, 'run.notice')).toEqual({ ...sent, text });
    // Its folders are kept with it, for the readers' views.
    expect((await storedOne(runId, 'run.notice')).data.roots).toEqual([finance.rootId]);
    // One stored before its folders were: only a reader who opens all its person does reads the names.
    await t.db.query(`UPDATE "run_events" SET "data" = "data" - 'roots' WHERE "run_id" = $1 AND "type" = 'run.notice'`, [runId]);
    expect((await eventOf(sam, runId, 'run.notice')).text).toBe(unnamed);
    expect((await eventOf(alex, runId, 'run.notice')).text).toBe(text);
  });

  it("tells a reader who can't see what was asked that it was answered, and nothing of what was said", async () => {
    const { runId } = await sharedRun('Save the summary');
    const seen = await refused(runId, '/General/plan.md', 'Not that file.');
    await reads(runId, '/Finance/q4-forecast.md');
    const asked = await refused(runId, '/General/summary.md', 'Leave the Q4 forecast out.');
    await finish(runId);
    const answers = async (person: Person, since?: number) => (await events(person, runId, since)).filter((event) => event.event === 'approval.resolved').map((event) => event.data);
    const answer = { seq: expect.any(Number), status: 'denied', decision: 'deny', by: { userId: alex.userId, name: 'Alex Morgan' } };
    const first = { ...answer, approvalId: seen.id, message: 'Not that file.' };
    expect(await answers(sam)).toEqual([first, { ...answer, approvalId: asked.id, message: null, hidden: true }]);
    for (const person of [alex, casey]) expect(await answers(person)).toEqual([first, { ...answer, approvalId: asked.id, message: 'Leave the Q4 forecast out.' }]);
    // Read again from after the card: what hid it is still known.
    const card = (await stored(runId)).filter((event) => event.type === 'approval.requested').at(-1)!;
    expect(await answers(sam, card.seq)).toEqual([{ ...answer, approvalId: asked.id, message: null, hidden: true }]);
    // The step it was about, in a folder Sam opens, says it was refused, and why only where Sam saw the card.
    const steps = async (person: Person) => (await events(person, runId)).filter((event) => event.event === 'step.finished').map((event) => event.data.summary ?? null);
    expect(await steps(sam)).toEqual(['Denied: Not that file.', null, 'Denied']);
    for (const person of [alex, casey]) expect(await steps(person)).toEqual(['Denied: Not that file.', 'Version 1', 'Denied: Leave the Q4 forecast out.']);
  });

  it("gives a step's title without the agent's words once it used something the reader can't open", async () => {
    const { runId } = await sharedRun('Write it up');
    const works = (tool: string, server: string, title: string, input: Json) => emit(runId, 'step.started', { stepId: randomUUID(), tool: { name: tool, server }, title, input, paths: [input.path] });
    await works('grep', 'sandbox', 'Search files for "plan"', { path: '/General', pattern: 'plan' });
    await reads(runId, '/Finance/q4-forecast.md');
    await works('grep', 'sandbox', 'Search files for "q4-forecast"', { path: '/General', pattern: 'q4-forecast' });
    await works('glob', 'sandbox', 'Find files matching *q4-forecast*', { path: '/General', pattern: '*q4-forecast*' });
    await finish(runId);
    const titles = async (person: Person) => (await events(person, runId)).filter((event) => event.event === 'step.started').map((event) => event.data.title ?? null);
    expect(await titles(sam)).toEqual(['Search files for "plan"', null, 'Search files', 'Find files']);
    for (const person of [alex, casey]) {
      expect(await titles(person)).toEqual(['Search files for "plan"', 'Read q4-forecast.md', 'Search files for "q4-forecast"', 'Find files matching *q4-forecast*']);
    }
  });

  it('hides everything a card asks from a reader it is hidden from: the agents it would start and its pull request too', async () => {
    const { runId } = await sharedRun('Merge what is ready');
    await reads(runId, '/Finance/q4-forecast.md');
    // As the MCP server sends them: a merge card, then a start card.
    const card = (fields: Json) => emit(runId, 'approval.requested', { approval: { id: randomUUID(), source: 'mcp', ...fields } });
    const pullRequest = { repo: 'acme/ledger', number: 12, title: 'Close the quarter', url: 'https://github.com/acme/ledger/pull/12' };
    await card({ tool: 'ask_to_merge', title: 'Merge acme/ledger #12?', details: 'It is ready.', input: { number: 12 }, card: { kind: 'ask_to_merge', key: 'acme/ledger#12', pullRequest } });
    const start = { helpers: [{ title: 'Q4 forecast', team: 'Finance' }], words: 'Start 1 subagent' };
    await card({ tool: 'start_helpers', title: 'Start 1 subagent?', details: 'Start 1 subagent', input: { helpers: [] }, card: { kind: 'start', start } });
    await finish(runId, { status: 'stopped' });
    const cards = async (person: Person) => (await events(person, runId)).filter((event) => event.event === 'approval.requested').map((event) => event.data.approval as Json);
    expect((await cards(alex)).map((each) => [each.tool, each.pullRequest, each.start])).toEqual([
      ['ask_to_merge', pullRequest, null],
      ['start_helpers', null, start],
    ]);
    const forSam = await cards(sam);
    expect(forSam).toHaveLength(2);
    for (const each of forSam) {
      expect(each).toMatchObject({ runId, status: 'pending', requestedFor: { userId: alex.userId }, start: null, pullRequest: null, hidden: true, sources: ['Finance'] });
      expect(JSON.stringify(each)).not.toMatch(/ledger|quarter|forecast|subagent/);
    }
  });

  it("hides a card about agents whose tasks the reader can't open, whatever the run used, and why their tools failed", async () => {
    const { runId } = await sharedRun('Split up the quarter');
    // As the MCP server sends them, from a run that read nothing in Finance.
    const card = (tool: string, title: string, fields: Json) => emit(runId, 'approval.requested', { approval: { id: randomUUID(), source: 'mcp', tool, title, details: title, input: {}, ...fields } });
    const start = (team: string, title: string) => ({ card: { kind: 'start', start: { helpers: [{ title, team }], words: 'Start 1 subagent' } } });
    await card('start_helpers', 'Start 1 subagent?', start('Finance', 'Q4 forecast'));
    await card('start_helpers', 'Start 1 subagent?', start('General', 'Meeting notes'));
    const { started } = await swarms.start(await callerOf(runId), {
      helpers: [{ title: 'Q4 forecast', instructions: 'Check it.', team: 'Finance', scope: { write: ['/Finance/outlook'] } }],
    });
    const forecast = (started as Json[])[0]!.helper as string;
    await storedOne(runId, 'helper.started');
    await card('message_helper', `Send ${forecast} a message?`, { input: { helper: forecast, text: 'Add October.' } });
    const stepId = randomUUID();
    await emit(runId, 'step.started', { stepId, tool: { name: 'start_helpers', server: 'otterflo' }, title: 'Start helpers', input: { helpers: [] } });
    const why = `/Finance/outlook is ${forecast}'s until it ends. Give this helper another scope.`;
    await emit(runId, 'step.finished', { stepId, status: 'error', summary: why });
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await finish(runId, { status: 'stopped' });

    const seen = async (person: Person) => {
      const all = await events(person, runId);
      const cards = all.filter((event) => event.event === 'approval.requested').map((event) => event.data.approval as Json);
      return { cards: cards.map((each) => (each.hidden ? each.sources : each.start?.helpers[0].title ?? each.title)), failed: all.find((event) => event.data.stepId === stepId && event.event === 'step.finished')!.data.summary };
    };
    expect(await seen(sam)).toEqual({ cards: [['Finance'], 'Meeting notes', ['Finance']], failed: 'Failed' });
    expect(await seen(alex)).toEqual({ cards: ['Q4 forecast', 'Meeting notes', `Send ${forecast} a message?`], failed: why });
    // Casey opens Finance too, and everything else Alex does.
    expect(await seen(casey)).toEqual(await seen(alex));
  });

  it("keeps the answer to a card, which goes into the chat in Alex's name, from a reader the card is hidden from", async () => {
    const { chatId, runId } = await sharedRun('Get the numbers out');
    const branch = ((await internal('GET', `/internal/runs/${runId}/context`)).body.repos as Json[])[0]!.branch as string;
    expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: site.id, branch })).status).toBe(200);
    const messages = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const newest = async (person: Person) => (await messages(person)).filter((message) => message.role === 'user').at(-1)!;
    const hidden = { content: 'A message about something hidden from you', attachments: [], hidden: true, sources: ['Finance'], dataSources: [] };

    // It waits for the answer, which wakes it.
    const first = await asks(runId, 'q4-forecast', 'Publish the Q4 forecast?', 'Publish the forecast');
    expect((await turnEnded(runId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(runId, 'waiting_helpers');
    await alex.agent.post(`/v1/approvals/${first}`).send({ decision: 'allow_once', message: 'Publish the forecast' }).expect(200);
    const answer = await eventually(async () => (await messages(alex)).find((message) => message.content === 'Publish the forecast (on q4-forecast)'));
    expect(answer).toMatchObject({ role: 'user', runId, author: { userId: alex.userId, agent: null } });
    expect(await newest(casey)).toEqual(answer);
    expect(await newest(sam)).toEqual({ ...answer, ...hidden });
    // Alex's own words after it are his: everyone in the chat reads them.
    await waitForStatus(runId, 'queued');
    await emit(runId, 'run.started', { turn: 2 });
    await waitForStatus(runId, 'running');

    // It ends with a card open: the answer starts the chat's next run, which was told it from its first word on.
    const second = await asks(runId, 'q4-accruals', 'Post the accruals?', 'Post them');
    await finish(runId, { summary: 'The forecast is out.' });
    await alex.agent.post(`/v1/approvals/${second}`).send({ decision: 'allow_once', message: 'Only the ones over 100.' }).expect(200);
    const own = await eventually(async () => (await messages(alex)).find((message) => message.content === 'Only the ones over 100. (on q4-accruals)'));
    expect(own.runId).not.toBe(runId);
    expect(await newest(casey)).toEqual(own);
    expect(await newest(sam)).toEqual({ ...own, ...hidden });
    await internal('GET', `/internal/runs/${own.runId}/context`);
    await emit(own.runId, 'run.started', {});
    await emit(own.runId, 'message.completed', { text: 'The accruals are posted.' });
    await changed(own.runId, 1, site, branch);
    await finish(own.runId, { summary: 'The accruals are posted.' });
    expect(await eventOf(sam, own.runId, 'message.completed')).toMatchObject({ hidden: true, sources: ['Finance'] });
    expect((await run(sam, own.runId)).summary).toBeNull();
    for (const person of [alex, casey]) expect((await run(person, own.runId)).summary).toBe('The accruals are posted.');

    const words = ['forecast', 'accruals', 'over 100'];
    const read = (what: unknown) => words.filter((word) => JSON.stringify(what).includes(word));
    const titles = async (person: Person) => ((await person.agent.get(`/v1/chats/${chatId}/branches/${site.id}/changes?scope=turns`).expect(200)).body.turns as Json[]).map((turn) => turn.title);
    const found = async (person: Person, query: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${query}`).expect(200)).body.results as Json[];
    await eventually(async () => (await found(casey, 'accruals')).some((result) => read(result).length) || undefined, 15_000);
    /** What a person's own next run in the chat is told was said before. */
    const told = async (person: Person) => {
      const { runId: asked } = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body;
      const { history } = (await internal('GET', `/internal/runs/${asked}/context`)).body;
      await emit(asked, 'run.started', {});
      await finish(asked);
      return history;
    };
    for (const person of [alex, casey]) {
      expect(await titles(person)).toEqual(['Only the ones over 100. (on q4-accruals)']);
      expect(read(await told(person))).toEqual(words);
    }
    expect(await titles(sam)).toEqual(['']);
    const ofRuns = await Promise.all([runId, own.runId].map(async (of) => [await run(sam, of), await events(sam, of)]));
    for (const what of [ofRuns, await messages(sam), await found(sam, 'accruals'), await found(sam, 'forecast'), await told(sam)]) expect(read(what)).toEqual([]);
  });

  it("hides what a run says after the answer to another run's card wakes it where the card is hidden", async () => {
    const { chatId, runId: earlier } = await sharedRun('Close the quarter');
    await reads(earlier, '/Finance/q4-forecast.md');
    const card = await asks(earlier, 'q4-forecast', 'Publish the Q4 forecast?', 'Publish the forecast');
    await finish(earlier, { summary: 'It waits for your yes.' });
    // The chat's next run uses nothing of Finance's, and waits for an agent it started in General.
    const { runId } = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Plan the week', agent: { id: 'otterflo' } }).expect(201)).body as { runId: string };
    await internal('GET', `/internal/runs/${runId}/context`);
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.completed', { text: 'Monday comes first.' });
    await waitForStatus(runId, 'running');
    await swarms.start(await callerOf(runId), { helpers: [{ title: 'Week plan', instructions: 'Draft it.', team: 'General', scope: { write: ['/General/week'] } }] });
    expect((await turnEnded(runId, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(runId, 'waiting_helpers');
    await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Publish the forecast' }).expect(200);
    await waitForStatus(runId, 'queued');
    await internal('GET', `/internal/runs/${runId}/context`);
    await emit(runId, 'run.started', { turn: 2 });
    await emit(runId, 'message.completed', { text: 'The forecast goes out on Monday.' });
    await finish(runId, { summary: 'The forecast goes out on Monday.' });

    const words = async (person: Person) => ({
      events: (await events(person, runId)).filter((event) => event.event === 'message.completed').map((event) => event.data.text ?? event.data.sources),
      chat: ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((message) => message.role === 'assistant').map((message) => message.content || message.sources),
      summary: (await run(person, runId)).summary,
    });
    const both = ['Monday comes first.', 'The forecast goes out on Monday.'];
    for (const person of [alex, casey]) expect(await words(person)).toEqual({ events: both, chat: both, summary: both[1] });
    expect(await words(sam)).toEqual({ events: [both[0], ['Finance']], chat: [both[0], ['Finance']], summary: null });
  });

  it("leaves a run's own person their answers, and what followed, when it read what someone shared with them from their own files", async () => {
    const notes = await file(casey, 'raises.md');
    await casey.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: notes.nodeId, userId: alex.userId, level: 'view' }).expect(200);
    await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    const { chatId, runId } = await sharedRun('Compare the raises', { agent: { id: 'otterflo', myFiles: true } });
    await reads(runId, '/Shared with you/raises.md');
    const search = { stepId: randomUUID(), tool: { name: 'grep', server: 'sandbox' }, input: { path: '/General', pattern: 'raise' }, paths: ['/General'] };
    await emit(runId, 'step.started', { ...search, title: 'Search files for "raise"' });
    await refused(runId, '/General/summary.md', 'Leave the raise out.');
    const card = await asks(runId, 'raise', 'Tell everyone about the raise?', 'Tell them');
    await finish(runId, { summary: 'It waits for your yes.' });
    await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Tell them' }).expect(200);
    const messages = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const answer = await eventually(async () => (await messages(alex)).find((message) => message.role === 'user' && message.runId !== runId));
    await internal('GET', `/internal/runs/${answer.runId}/context`);
    await emit(answer.runId, 'run.started', {});
    await emit(answer.runId, 'message.completed', { text: 'Everyone knows of the raise.' });
    await finish(answer.runId, { summary: 'Everyone knows of the raise.' });

    /** The words around what the first run used, then the answer, and what the run it started said and came to. */
    const words = async (person: Person) => {
      const first = (await events(person, runId)).filter((event) => ['step.started', 'approval.resolved', 'step.finished'].includes(event.event)).map(({ data }) => data.title ?? data.message ?? data.summary);
      const said = (await messages(person)).filter((message) => message.runId === answer.runId).map((message) => (message.hidden ? message.sources : message.content));
      return { first: first.filter(Boolean), said, event: (await eventOf(person, answer.runId, 'message.completed')).text, summary: (await run(person, answer.runId)).summary };
    };
    const [after, reason] = ['Everyone knows of the raise.', 'Leave the raise out.'];
    expect(await words(alex)).toEqual({
      first: ['Read raises.md', 'Version 1', 'Search files for "raise"', 'Save summary.md', reason, `Denied: ${reason}`],
      said: ['Tell them (on raise)', after],
      event: after,
      summary: after,
    });
    // It counts as Alex's own files, which nobody else opens: Casey, whose file it is, neither.
    for (const [person, sources] of [[casey, ["Alex Morgan's files"]], [sam, ["Alex Morgan's files", 'Finance']]] as const) {
      const seen = await words(person);
      expect({ ...seen, said: seen.said.map((each: string[]) => [...each].sort()) }).toEqual({ first: ['Search files', 'Save summary.md', 'Denied'], said: [sources, sources], event: undefined, summary: null });
    }
  });

  it('names a run at work by the words it began with, in a chat without a title, only to readers who can see them', async () => {
    const titleFor = async (person: Person, runId: string) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[]).find((one) => one.id === runId)!.title;
    const { chatId, runId } = await sharedRun('Get the numbers out');
    for (const person of [alex, casey, sam]) expect(await titleFor(person, runId)).toBe('Get the numbers out');
    await reads(runId, '/Finance/q4-forecast.md');
    const card = await asks(runId, 'q4-forecast', 'Publish the Q4 forecast?', 'Publish the forecast');
    await finish(runId, { summary: 'It waits for your yes.' });
    // The answer starts the chat's next run, in Alex's name.
    await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Publish the forecast' }).expect(200);
    const words = 'Publish the forecast (on q4-forecast)';
    const next = (await eventually(async () => ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.content === words))).runId as string;
    for (const person of [alex, casey]) expect(await titleFor(person, next)).toBe(words);
    expect(await titleFor(sam, next)).toBe('Chat');
    // The chat's own title, once it has one, is everyone's.
    await alex.agent.patch(`/v1/chats/${chatId}`).send({ title: 'Quarter close' }).expect(200);
    for (const person of [alex, casey, sam]) expect(await titleFor(person, next)).toBe('Quarter close');
    await emit(next, 'run.started', {});
    await finish(next);
  });

  it('works out once what a reader can see of the news the runs at work began with, a chat\'s own files with it', async () => {
    const { ShareRootsService } = await import('../src/sharing/services/share-roots.service.js');
    const began = await Promise.all(['Monday', 'Tuesday', 'Wednesday'].map((day) => sharedRun(`${day} comes first`)));
    const own = began.map(() => privateRootId());
    // News that tells of its own chat's files, of another chat's, and of Finance.
    const tells = [own[0], own[0], finance.rootId];
    for (const [index, { chatId, runId }] of began.entries()) {
      await t.db.query(`UPDATE "chats" SET "files_root_id" = $2 WHERE "id" = $1`, [chatId, own[index]]);
      await t.db.query(`UPDATE "chat_messages" SET "author_agent" = '{"id":"github","name":"GitHub"}', "source_roots" = $2 WHERE "run_id" = $1`, [runId, [tells[index]]]);
    }
    const access = vi.spyOn(t.app.get(ShareRootsService), 'accessOf');
    const titles = async (person: Person) => {
      const active = (await person.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[];
      return began.map(({ runId }) => active.find((one) => one.id === runId)!.title);
    };
    expect(await titles(sam)).toEqual(['Monday comes first', 'Chat', 'Chat']);
    expect(access).toHaveBeenCalledTimes(1);
    access.mockRestore();
    expect(await titles(casey)).toEqual(['Monday comes first', 'Chat', 'Wednesday comes first']);
    for (const { runId } of began) await finish(runId);
  });

  it("hides what a run says of a file attached to a message from readers who can't open its folder, from the first word", async () => {
    const [forecast, plan] = [await file(alex, 'forecast-draft.md', finance), await file(alex, 'site-plan.md', general)];
    const says = (runId: string, text: string) => emit(runId, 'message.completed', { messageId: randomUUID(), text });
    /** What a person reads of a run's words, in its events and in the chat. */
    const read = async (person: Person, chatId: string, runId: string) => ({
      events: (await events(person, runId)).filter((event) => event.event === 'message.completed').map((event) => event.data.text ?? event.data.sources),
      chat: ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((message) => message.role === 'assistant').map((message) => message.content || message.sources),
    });

    // To the message that starts the run: the agent is told the file's path, and names it before it reads it.
    const first = await sharedRun('What does this say?', { attachments: [forecast] });
    expect((await internal('GET', `/internal/runs/${first.runId}/context`)).body.instruction).toContain('Attached: /Finance/forecast-draft.md');
    await says(first.runId, 'I will read forecast-draft.md first.');
    await finish(first.runId, { summary: 'Read forecast-draft.md.' });
    // To one sent while it works: from there on.
    const second = await sharedRun('Plan the week', { attachments: [plan] });
    await says(second.runId, 'site-plan.md comes first.');
    const sent = (await alex.agent.post(`/v1/runs/${second.runId}/messages`).send({ content: 'And this one.', delivery: 'steer', attachments: [forecast] }).expect(201)).body as Json;
    await storedOne(second.runId, 'message.queued');
    await emit(second.runId, 'message.delivered', { messageId: sent.id, delivery: 'steer', via: 'steer' });
    await says(second.runId, 'forecast-draft.md comes second.');
    await finish(second.runId);
    // One Casey shares with Alex alone, from her own files: as one of his own.
    const pay = await file(casey, 'pay-notes.md');
    await casey.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: pay.nodeId, userId: alex.userId, level: 'view' }).expect(200);
    const third = await sharedRun('And this?', { attachments: [pay], agent: { id: 'otterflo', myFiles: true } });
    expect((await internal('GET', `/internal/runs/${third.runId}/context`)).body.instruction).toContain('Attached: /Shared with you/pay-notes.md');
    await says(third.runId, 'I will read pay-notes.md first.');
    await finish(third.runId);

    for (const person of [alex, casey]) {
      expect(await read(person, first.chatId, first.runId)).toEqual({ events: ['I will read forecast-draft.md first.'], chat: ['I will read forecast-draft.md first.'] });
      expect((await run(person, first.runId)).summary).toBe('Read forecast-draft.md.');
      const both = ['site-plan.md comes first.', 'forecast-draft.md comes second.'];
      expect(await read(person, second.chatId, second.runId)).toEqual({ events: both, chat: both });
    }
    expect(await read(sam, first.chatId, first.runId)).toEqual({ events: [['Finance']], chat: [['Finance']] });
    expect((await run(sam, first.runId)).summary).toBeNull();
    expect(await read(sam, second.chatId, second.runId)).toEqual({ events: ['site-plan.md comes first.', ['Finance']], chat: ['site-plan.md comes first.', ['Finance']] });
    expect(await read(alex, third.chatId, third.runId)).toEqual({ events: ['I will read pay-notes.md first.'], chat: ['I will read pay-notes.md first.'] });
    for (const person of [sam, casey]) expect(await read(person, third.chatId, third.runId)).toEqual({ events: [["Alex Morgan's files"]], chat: [["Alex Morgan's files"]] });
    // What Alex wrote is his own: Sam reads that, and that a file in Finance came with it.
    expect(await eventOf(sam, second.runId, 'message.delivered')).toMatchObject({ text: 'And this one.' });
    const messages = (await sam.agent.get(`/v1/chats/${second.chatId}/messages`).expect(200)).body as Json[];
    expect(messages.filter((message) => message.role === 'user').map((message) => [message.content, message.attachments])).toEqual([
      ['Plan the week', [{ nodeId: plan.nodeId }]],
      ['And this one.', [{ hidden: true, name: 'Finance' }]],
    ]);
  });

  it("finds a file's chats by what the asker sees in them", async () => {
    const [ledgerNotes, siteNotes] = [await file(alex, 'ledger-notes.md', finance), await file(alex, 'site-notes.md', general)];
    // One chat they are attached in, and one whose run changed them.
    const attached = await sharedRun('What do these say?', { attachments: [ledgerNotes, siteNotes] });
    await finish(attached.runId);
    const changing = await sharedRun('Tidy the notes');
    const [sketch, week] = [`/${chatFilesRootName(changing.chatId)}/sketch.png`, `/${MY_FILES}/week.md`];
    await finish(changing.runId, { changedFiles: ['/Finance/ledger-notes.md', '/General/site-notes.md', sketch, week] });
    const chats = async (person: Person, query: string) => ((await person.agent.get(`/v1/workspaces/${ws}/chats?${query}`).expect(200)).body as Json[]).map((chat) => chat.id).sort();
    const [unknown, both] = [randomUUID(), [attached.chatId, changing.chatId].sort()];
    for (const person of [alex, casey]) {
      expect(await chats(person, `file=${ledgerNotes.nodeId}&path=/Finance/ledger-notes.md`)).toEqual(both);
      expect(await chats(person, `file=${unknown}&path=/Finance/ledger-notes.md`)).toEqual([changing.chatId]);
    }
    for (const person of [alex, casey, sam]) expect(await chats(person, `file=${siteNotes.nodeId}&path=/General/site-notes.md`)).toEqual(both);
    // One of the chat's own files, which all its readers open, and one of Alex's, which his run changed for him alone.
    for (const person of [alex, casey, sam]) expect(await chats(person, `file=${unknown}&path=${encodeURIComponent(sketch)}`)).toEqual([changing.chatId]);
    for (const person of [alex, casey, sam]) expect(await chats(person, `file=${unknown}&path=${encodeURIComponent(week)}`)).toEqual(person === alex ? [changing.chatId] : []);
    // Sam sees that something in Finance is attached, and no changed file of it: a guess at which tells him nothing.
    expect(await chats(sam, `file=${ledgerNotes.nodeId}`)).toEqual([]);
    expect(await chats(sam, `file=${unknown}&path=/Finance/ledger-notes.md`)).toEqual([]);
  });

  it("ends the open stream of someone who may no longer read the run, and nobody else's", async () => {
    const { chatId, runId } = await sharedRun('Plan the week');
    const [forSam, forCasey, forAlex] = [await listens(sam, runId), await listens(casey, runId), await listens(alex, runId)];
    await emit(runId, 'message.completed', { text: 'Monday is for the notes.' });
    for (const stream of [forSam, forCasey, forAlex]) await eventually(async () => stream.text.includes('Monday is for the notes.') || undefined);
    await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    // A stream reads its reader's access again every 15 seconds.
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 16_000);
    await emit(runId, 'message.completed', { text: 'Tuesday is for the plan.' });
    for (const stream of [forCasey, forAlex]) await eventually(async () => stream.text.includes('Tuesday is for the plan.') || undefined);
    await eventually(async () => forSam.ended || undefined);
    expect(forSam.text).not.toContain('Tuesday');
    expect([forCasey.ended, forAlex.ended]).toEqual([false, false]);
    await sam.agent.get(`/v1/runs/${runId}/events`).expect(404);
    vi.restoreAllMocks();
    await finish(runId);
    for (const stream of [forCasey, forAlex]) await eventually(async () => stream.ended || undefined);
  });

  it('goes by the folders a reader can open now, on a stream they have open too', async () => {
    const { runId } = await sharedRun('Check the forecast');
    const [forCasey, forAlex] = [await listens(casey, runId), await listens(alex, runId)];
    const both = async (text: string) => {
      for (const stream of [forCasey, forAlex]) await eventually(async () => stream.text.includes(text) || undefined);
    };
    await reads(runId, '/Finance/q4-forecast.md');
    await emit(runId, 'message.completed', { text: 'October is in.' });
    await both('October is in.');
    // Casey leaves Finance: from the next time the stream reads her access, what follows is hidden from her.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${casey.userId}`).expect(204);
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 16_000);
    await reads(runId, '/Finance/q4-accruals.md');
    await emit(runId, 'message.completed', { text: 'The accruals are in.' });
    await eventually(async () => forAlex.text.includes('The accruals are in.') || undefined);
    await eventually(async () => parseSse(forCasey.text).filter((event) => event.event === 'message.completed').length === 2 || undefined);
    expect(parseSse(forCasey.text).at(-1)!.data).toEqual({ seq: expect.any(Number), messageId: expect.any(String), hidden: true, sources: ['Finance'], dataSources: [] });
    expect(forCasey.text).not.toMatch(/accruals/i);
    // Read again from its start, what came before is hidden from her too.
    vi.restoreAllMocks();
    await finish(runId);
    expect(JSON.stringify(await events(casey, runId))).not.toMatch(/forecast|accruals|October/i);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: casey.userId }).expect(204);
  });

  it("lists a chat's branches, and tells of their changes, only to readers who can open their repos' folders", async () => {
    // Alex's own chat works in both repos, and he shares it while it does.
    const { chatId, runId, repos } = await lonelyRun('Close the quarter');
    const branch = repos.find((repo) => repo.mountId === ledger.id)!.branch as string;
    for (const { id } of [ledger, site]) expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: id, branch })).status).toBe(200);
    await t.db.query(`UPDATE "github_task_branches" SET "pr_number" = 12, "pr_state" = 'open', "pr_title" = 'Close the quarter', "pr_url" = 'https://github.com/acme/ledger/pull/12' WHERE "chat_id" = $1 AND "mount_id" = $2`, [chatId, ledger.id]);
    await share(chatId);

    const branches = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/branches`).expect(200)).body as Json[];
    const whole = await branches(alex);
    expect(whole.map((each) => [each.repo, each.path, each.branch, each.pullRequest?.title ?? null])).toEqual([
      ['acme/ledger', '/Finance/ledger', branch, 'Close the quarter'],
      ['acme/site', '/General/site', branch, null],
    ]);
    expect(await branches(casey)).toEqual(whole);
    expect(await branches(sam)).toEqual(whole.slice(1));

    // A turn's changes in each repo, then the watch on the ledger's pull request.
    const [forAlex, forCasey, forSam] = [await hears(alex), await hears(casey), await hears(sam)];
    await alex.agent.put(`/v1/chats/${chatId}/branches/${ledger.id}/watch`).send({ on: true }).expect(200);
    for (const repo of [ledger, site]) await changed(runId, 1, repo, branch);
    const ofSite = ['github.changes.updated', site.id, branch];
    for (const heard of [forAlex, forCasey]) await eventually(async () => heard().length === 3 || undefined);
    await eventually(async () => forSam().length > 0 || undefined);
    for (const heard of [forAlex, forCasey]) expect(heard()).toEqual([['github.branch.updated', ledger.id, branch], ['github.changes.updated', ledger.id, branch], ofSite]);
    expect(forSam()).toEqual([ofSite]);
    await finish(runId);
  });

  it("titles a turn that began with an agent's news only for readers who can open that agent's task", async () => {
    const { chatId, runId } = await sharedRun('Tidy the site');
    const { started } = await swarms.start(await callerOf(runId), {
      helpers: [{ title: 'Q4 totals', instructions: 'Add them up.', team: 'Finance', scope: { write: ['/Finance/totals'] } }],
    });
    const totals = (started as Json[])[0]!.helper as string;
    const { rows } = await t.db.query(`SELECT "run_id" FROM "swarm_helpers" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ws, totals]);
    // Alex stops the agent before it says a word, while the run works on: its next prompt is the news.
    await emit(rows[0].run_id, 'run.started', {});
    await waitForStatus(rows[0].run_id, 'running');
    await alex.agent.post(`/v1/runs/${rows[0].run_id}/stop`).expect(202);
    await finish(rows[0].run_id, { status: 'stopped', summary: null });
    await storedOne(runId, 'helper.ended');
    const branch = (await internal('GET', `/internal/runs/${runId}/context`)).body.repos.find((repo: Json) => repo.mountId === site.id).branch as string;
    await changed(runId, 1, site, branch);
    const next = (await turnEnded(runId, 1)).body;
    expect(next).toMatchObject({ next: 'prompt', text: expect.stringContaining(`${totals} "Q4 totals" stopped`) });
    await changed(runId, 2, site, branch);

    const titles = async (person: Person) => {
      const changes = async (query: string) => (await person.agent.get(`/v1/chats/${chatId}/branches/${site.id}/changes?${query}`).expect(200)).body as Json;
      const list = (await changes('scope=turns')).turns as Json[];
      expect((await changes(`scope=turn&runId=${runId}&turn=2`)).turn.title).toBe(list.find((each) => each.turn === 2)!.title);
      return list.map((each) => each.title);
    };
    const news = next.text.replace(/\s+/g, ' ').slice(0, 79).trimEnd();
    for (const person of [alex, casey]) expect(await titles(person)).toEqual([`${news}…`, 'Tidy the site']);
    expect(news).toContain('Q4 totals');
    expect(await titles(sam)).toEqual(['', 'Tidy the site']);
    await finish(runId);
  });

  it("tells GitHub's news about a pull request only to readers who can open its repo's folder", async () => {
    const { chatId, runId } = await sharedRun('Tidy the site');
    const branch = ((await internal('GET', `/internal/runs/${runId}/context`)).body.repos as Json[])[0]!.branch as string;
    for (const { id } of [ledger, site]) expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: id, branch })).status).toBe(200);
    await finish(runId);
    const { GithubWatchService } = await import('../src/github/services/github-watch.service.js');
    /** A check fails on a watched pull request of the chat's: its news goes into the chat, and the run it starts says a word and ends. */
    const news = async (repo: Json, number: number, check: string) => {
      const failed = { kind: 'check_failed', at: new Date().toISOString(), name: check, conclusion: 'failure', url: null, headSha: null };
      const { rows } = await t.db.query(
        `UPDATE "github_task_branches" SET "pr_number" = $3, "pr_state" = 'open', "watch" = true, "watch_pending" = $4, "watch_due_at" = now() WHERE "chat_id" = $1 AND "mount_id" = $2 RETURNING "id"`,
        [chatId, repo.id, number, JSON.stringify([failed])],
      );
      const { started } = (await t.app.get(GithubWatchService).wake(rows[0].id, new Date(Date.now() + 60_000))) as { started: string };
      const { instruction } = (await internal('GET', `/internal/runs/${started}/context`)).body;
      expect(instruction).toContain(`Otterflo is watching pull request #${number} of ${repo.repo}`);
      await emit(started, 'run.started', {});
      await emit(started, 'message.completed', { text: `The ${check} check of ${repo.repo} failed.` });
      await changed(started, 1, site, branch);
      await finish(started, { summary: `Fixed the ${check} check of ${repo.repo}.` });
      return started;
    };
    const ofLedger = await news(ledger, 12, 'quarterly reconciliation');
    const ofSite = await news(site, 7, 'broken links');
    const messages = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const newsOf = async (person: Person, of: string) => (await messages(person)).find((message) => message.runId === of && message.role === 'user')!;
    for (const person of [alex, casey]) {
      expect((await newsOf(person, ofLedger)).content).toContain('Otterflo is watching pull request #12 of acme/ledger');
      expect(await newsOf(person, ofLedger)).not.toHaveProperty('hidden');
    }
    const hidden = { content: 'News from GitHub about a pull request, hidden from you', attachments: [], hidden: true, sources: ['Finance'], dataSources: [] };
    expect(await newsOf(sam, ofLedger)).toEqual({ ...(await newsOf(alex, ofLedger)), ...hidden });
    // About General's repo, Sam reads what Alex does; what came after the ledger's news hides by its own run alone.
    expect(await newsOf(sam, ofSite)).toEqual(await newsOf(alex, ofSite));
    // The run that began with it was told it, so its words are hidden from its first one on.
    expect(await run(sam, ofLedger)).toMatchObject({ summary: null });
    expect(await eventOf(sam, ofLedger, 'message.completed')).toMatchObject({ hidden: true, sources: ['Finance'] });
    expect((await run(sam, ofSite)).summary).toBe('Fixed the broken links check of acme/site.');

    const words = ['ledger', 'reconciliation'];
    const read = (what: unknown) => words.filter((word) => JSON.stringify(what).includes(word));
    const titles = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/branches/${site.id}/changes?scope=turns`).expect(200)).body.turns as Json[];
    const found = async (person: Person, query: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${query}`).expect(200)).body.results as Json[];
    await eventually(async () => (await found(casey, 'reconciliation')).length || undefined, 15_000);
    await eventually(async () => (await found(sam, 'links')).length || undefined, 15_000);
    /** What a person's own next run in the chat is told was said before. */
    const told = async (person: Person) => {
      const { runId: asked } = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body;
      const { history } = (await internal('GET', `/internal/runs/${asked}/context`)).body;
      await emit(asked, 'run.started', {});
      await finish(asked);
      return history;
    };
    for (const person of [alex, casey]) for (const what of [await titles(person), await told(person)]) expect(read(what)).toContain('ledger');
    expect((await titles(sam)).map((turn) => turn.title)).toEqual([expect.stringContaining('Otterflo is watching pull request 7 of acme/site'), '']);
    const ofRun = [await run(sam, ofLedger), await events(sam, ofLedger)];
    for (const what of [...ofRun, await messages(sam), await titles(sam), await found(sam, 'reconciliation'), await told(sam)]) expect(read(what)).toEqual([]);

    // Alex is told what is hidden from Sam: the news, what its run was told and what it said.
    const { people } = (await alex.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [sam.userId, casey.userId] }).expect(200)).body;
    expect(people.map((person: Json) => person.hidden)).toEqual([[{ rootId: finance.rootId, name: 'Finance', items: 3 }], []]);

    // One stored before its repo's folder was kept with it: only a reader who opens all its person does reads it.
    await t.db.query(`UPDATE "chat_messages" SET "source_roots" = NULL WHERE "chat_id" = $1 AND "role" = 'user'`, [chatId]);
    expect(await newsOf(sam, ofLedger)).toMatchObject(hidden);
    for (const person of [alex, casey]) expect((await newsOf(person, ofLedger)).content).toContain('acme/ledger');
    expect((await found(sam, 'reconciliation')).length).toBe(0);
    expect((await found(alex, 'reconciliation')).length).toBeGreaterThan(0);
  });

  it("keeps what Otterflo is asked to fix in a repo from readers who can't open the repo's folder", async () => {
    const { ConversationAskService } = await import('../src/github/services/conversation-ask.service.js');
    const { chatId, runId } = await sharedRun('Tidy the site');
    const branch = ((await internal('GET', `/internal/runs/${runId}/context`)).body.repos as Json[])[0]!.branch as string;
    for (const { id } of [ledger, site]) expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: id, branch })).status).toBe(200);
    /** Alex asks on a pull request's page to fix a check: words of Otterflo's in his name, and what it knows of the check for the agent. */
    const asks = async (repo: Json, number: number, check: string, apiKey: { id: string; name: string; workspaceId: string } | null = null) => {
      const { rows } = await t.db.query(`UPDATE "github_task_branches" SET "pr_number" = $3, "pr_state" = 'open' WHERE "chat_id" = $1 AND "mount_id" = $2 RETURNING "id"`, [chatId, repo.id, number]);
      const [text, data] = [`Fix the failing check "${check}" on #${number} and push.`, { repo: repo.repo, pullRequest: number, branch, log: { tail: `${check} failed` } }];
      const { runId: asked, delivered } = await t.app.get(ConversationAskService).ask({ branchId: rows[0].id, person: { userId: alex.userId, name: 'Alex Morgan', apiKey }, kind: 'check_failed', text, data });
      return { runId: asked as string, delivered };
    };
    const says = (of: string, text: string) => emit(of, 'message.completed', { text });
    const messages = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const newest = async (person: Person) => (await messages(person)).filter((message) => message.role === 'user').at(-1)!;
    const line = 'A message about something hidden from you';
    const hidden = { content: line, attachments: [], hidden: true, sources: ['Finance'], dataSources: [] };

    // While his agent works on the site: it goes into that run, and what the run says from there on is about it.
    await says(runId, 'The site is tidy.');
    expect(await asks(ledger, 12, 'quarterly reconciliation')).toEqual({ runId, delivered: 'message' });
    const sent = await newest(alex);
    expect(sent.content).toContain('Fix the failing check "quarterly reconciliation" on #12 and push.');
    expect(sent.content).toContain('"repo": "acme/ledger"');
    expect(await newest(casey)).toEqual(sent);
    expect(await newest(sam)).toEqual({ ...sent, ...hidden });
    await storedOne(runId, 'message.queued');
    await emit(runId, 'message.delivered', { messageId: sent.id, delivery: 'follow_up', via: 'prompt' });
    await storedOne(runId, 'message.delivered');
    await says(runId, 'The reconciliation is fixed.');
    // One about the site hides nothing of its own.
    await asks(site, 7, 'broken links');
    const ofSite = await newest(alex);
    expect(await newest(sam)).toEqual(ofSite);
    await emit(runId, 'message.delivered', { messageId: ofSite.id, delivery: 'follow_up', via: 'prompt' });
    // One it doesn't get before it ends starts the chat's next run.
    await asks(ledger, 12, 'accrual totals');
    await finish(runId, { summary: 'The site and the reconciliation are done.' });
    const next = await eventually(async () => (await newest(alex)).content.includes('accrual totals') && (await newest(alex)).runId !== runId ? ((await newest(alex)).runId as string) : undefined, 15_000);

    const heard = async (person: Person) => (await events(person, runId)).filter((event) => event.event.startsWith('message.')).map(({ event, data: { seq: _seq, ...data } }) => ({ event, ...data }));
    const author = { userId: alex.userId, name: 'Alex Morgan' };
    const whole = await heard(alex);
    expect(whole.map((each) => each.event)).toEqual(['message.completed', 'message.queued', 'message.delivered', 'message.completed', 'message.queued', 'message.delivered', 'message.queued']);
    expect(whole[1]).toEqual({ event: 'message.queued', messageId: sent.id, delivery: 'follow_up', text: sent.content, author });
    expect(await heard(casey)).toEqual(whole);
    const forSam = await heard(sam);
    const instead = { text: line, hidden: true, sources: ['Finance'], dataSources: [] };
    expect(forSam[0]).toEqual(whole[0]);
    expect(forSam[1]).toEqual({ ...whole[1], ...instead });
    expect(forSam[2]).toEqual({ ...whole[2], ...instead });
    expect(forSam[3]).toMatchObject({ hidden: true, sources: ['Finance'] });
    expect(forSam.slice(4, 6)).toEqual(whole.slice(4, 6));
    expect((await run(sam, runId)).summary).toBeNull();

    // With nothing at work it starts a run of its own, told it from the start. So was the one before, which waits here.
    await internal('GET', `/internal/runs/${next}/context`);
    await emit(next, 'run.started', {});
    await says(next, 'The accrual totals are fixed.');
    await finish(next, { summary: 'The accrual totals are fixed.' });
    const alone = await asks(ledger, 12, 'ledger lint');
    expect(alone).toEqual({ runId: expect.any(String), delivered: 'new_run' });
    expect((await newest(alex)).content).toBe('Fix the failing check "ledger lint" on #12 and push.');
    expect(await newest(sam)).toEqual({ ...(await newest(alex)), ...hidden });
    await emit(alone.runId, 'run.started', {});
    await says(alone.runId, 'The ledger lint is fixed.');
    await changed(alone.runId, 1, site, branch);
    await finish(alone.runId, { summary: 'The ledger lint is fixed.' });
    // One asked with an API key is the key's, and no less hidden.
    const { id, name } = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Release script' }).expect(201)).body as Json;
    const byKey = await asks(ledger, 12, 'ledger lint', { id, name, workspaceId: ws });
    expect((await newest(alex)).author).toEqual({ userId: alex.userId, agent: { id: 'api-key', name: 'Release script' }, name: 'Alex Morgan' });
    expect(await newest(sam)).toEqual({ ...(await newest(alex)), ...hidden });
    await emit(byKey.runId, 'run.started', {});
    await finish(byKey.runId);

    // One that waits for its agents wakes with it.
    const waiting = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Tidy the notes', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await internal('GET', `/internal/runs/${waiting}/context`);
    await emit(waiting, 'run.started', {});
    await waitForStatus(waiting, 'running');
    await swarms.start(await callerOf(waiting), { helpers: [{ title: 'Old notes', instructions: 'Tidy them.', team: 'General', scope: { write: ['/General/old-notes'] } }] });
    expect((await turnEnded(waiting, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(waiting, 'waiting_helpers');
    expect(await asks(ledger, 12, 'quarterly reconciliation')).toEqual({ runId: waiting, delivered: 'message' });
    await waitForStatus(waiting, 'queued');
    await emit(waiting, 'run.started', { turn: 2 });
    await says(waiting, 'The reconciliation is fixed again.');
    await finish(waiting, { summary: 'The reconciliation is fixed again.' });

    const words = ['ledger', 'reconciliation', 'accrual'];
    const read = (what: unknown) => words.filter((word) => JSON.stringify(what).includes(word));
    const found = async (person: Person, query: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${query}`).expect(200)).body.results as Json[];
    await eventually(async () => (await found(casey, 'reconciliation')).some((result) => result.chatId === chatId) || undefined, 15_000);
    const titles = async (person: Person) => ((await person.agent.get(`/v1/chats/${chatId}/branches/${site.id}/changes?scope=turns`).expect(200)).body.turns as Json[]).map((turn) => turn.title);
    expect(await titles(casey)).toEqual(['Fix the failing check "ledger lint" on 12 and push.']);
    expect(await titles(sam)).toEqual(['']);
    const runs = [runId, next, alone.runId, waiting];
    const all = async (person: Person) => [await messages(person), ...(await Promise.all(runs.map(async (of) => [await run(person, of), await events(person, of)])))];
    expect(read(await all(casey))).toEqual(words);
    for (const what of [await all(sam), await found(sam, 'reconciliation')]) expect(read(what)).toEqual([]);
    const asked = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { history } = (await internal('GET', `/internal/runs/${asked}/context`)).body;
    expect(read(history)).toEqual([]);
    expect(JSON.stringify(history)).toContain('broken links');
    await emit(asked, 'run.started', {});
    await finish(asked);
  });

  it("keeps what a comment asks an agent from readers who can't open the file it is on", async () => {
    const { nodeId } = await file(casey, 'severance-plan.md', finance);
    const comments = `/v1/workspaces/${ws}/files/${nodeId}/comments`;
    const first = (await casey.agent.post(comments).send({ body: 'The severance totals look low.' }).expect(201)).body as Json;
    // Alex's reply asks an agent: Otterflo writes the chat's first message in his name, with the file's path and the thread.
    const { chatId } = (await alex.agent.post(comments).send({ body: '<@agent:otterflo> add up the severance again.', parentId: first.id }).expect(201)).body as Json;
    await share(chatId);
    const messages = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    const [asked] = await messages(alex);
    for (const words of ['/Finance/severance-plan.md', 'add up the severance again', 'The severance totals look low.']) expect(asked!.content).toContain(words);
    expect(await messages(casey)).toEqual([asked]);
    const hidden = { hidden: true, sources: ['Finance'], dataSources: [] };
    expect(await messages(sam)).toEqual([{ ...asked, content: 'A message about something hidden from you', attachments: [], ...hidden }]);

    // Its run was told it: what the agent says before it reads anything is about the file too.
    const runId = asked!.runId as string;
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.completed', { text: 'I will add up the severance.' });
    await finish(runId, { summary: 'The severance adds up.' });
    for (const person of [alex, casey]) expect((await eventOf(person, runId, 'message.completed')).text).toBe('I will add up the severance.');
    expect(await eventOf(sam, runId, 'message.completed')).toMatchObject(hidden);
    expect((await run(sam, runId)).summary).toBeNull();
    // Nor does Sam's own agent read it in the chat.
    const next = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is it about?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { history } = (await internal('GET', `/internal/runs/${next}/context`)).body;
    expect(JSON.stringify(history)).not.toContain('severance');
    await emit(next, 'run.started', {});
    await finish(next);

    // One asked with an API key is the key's, and no less hidden.
    const body = { body: '<@agent:otterflo> check them once more.', parentId: first.id };
    const byKey = (await t.browser().post(comments).set('Authorization', `Bearer ${alex.key}`).send(body).expect(201)).body.chatId as string;
    await share(byKey);
    const [whole] = (await alex.agent.get(`/v1/chats/${byKey}/messages`).expect(200)).body as Json[];
    expect(whole).toMatchObject({ author: { userId: alex.userId, agent: { id: 'api-key', name: 'Tests' } }, content: expect.stringContaining('check them once more') });
    const [shown] = (await sam.agent.get(`/v1/chats/${byKey}/messages`).expect(200)).body as Json[];
    expect(shown).toEqual({ ...whole, content: 'A message about something hidden from you', attachments: [], ...hidden });
  });

  it("tells what changed in a routine's folder only to readers who can open that folder", async () => {
    const { RoutineEventsService } = await import('../src/routines/services/routine-events.service.js');
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    const [listening, scheduler] = [t.app.get(RoutineEventsService), t.app.get(RoutineSchedulerService)];
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    /** A routine of Alex's that hears a folder's changes, in a chat Sam and Casey read. */
    const listensTo = async (team: Json, name: string) => {
      const asked = { name, folder: { teamId: team.id }, instruction: 'Sum up what changed.', triggers: [{ kind: 'event', on: ['file.updated', 'task.created'] }] };
      const routine = (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send(asked).expect(201)).body as Json;
      await share(routine.action.chatId);
      return { id: routine.id as string, chatId: routine.action.chatId as string };
    };
    /** Casey's changes there, heard over a minute ago, so their window is due. */
    const change = async (team: Json, path: string, task?: { id: string; title: string }) => {
      const what = task ? { kind: 'task.created' as const, task: { ...task, from: null, to: 'todo' } } : { kind: 'file.updated' as const };
      const by = { userId: casey.userId, name: 'Casey Reed', agent: null };
      await listening.changed({ workspaceId: ws, rootId: team.rootId, nodeId: randomUUID(), path, version: 2, by, at: new Date().toISOString(), ...what }, new Date(Date.now() - 61_000));
    };
    /** The window closes: the routine's message, and the run it starts, which says a word and ends. */
    const fires = async ({ id, chatId }: { id: string; chatId: string }, said: string) => {
      await scheduler.tick(new Date());
      const firings = async () => (await alex.agent.get(`/v1/routines/${id}/firings`).expect(200)).body as Json[];
      const runId = await eventually(async () => (await firings()).find((firing) => firing.run && firing.run.status !== 'finished')?.run.id as string | undefined, 15_000);
      expect(await run(alex, runId)).toMatchObject({ chatId, routineId: id });
      await emit(runId, 'run.started', {});
      await emit(runId, 'message.completed', { text: said });
      await finish(runId, { summary: said });
      return runId;
    };
    const messageOf = async (person: Person, chatId: string, of: string) =>
      ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.runId === of && message.role === 'user')!;

    const [close, news] = [await listensTo(finance, 'Close helper'), await listensTo(general, 'Office news')];
    await change(finance, '/Finance/q4-forecast.md');
    await change(finance, '/Finance/Tasks/FIN-7.md', { id: 'FIN-7', title: 'Reconcile accruals' });
    const ofFinance = await fires(close, 'The forecast moved, and accruals are to be reconciled.');
    await change(general, '/General/holidays.md');
    const ofGeneral = await fires(news, 'The holidays are in.');

    for (const person of [alex, casey]) {
      const whole = await messageOf(person, close.chatId, ofFinance);
      expect(whole.content).toContain('"path": "/Finance/q4-forecast.md"');
      expect(whole.content).toContain('"title": "Reconcile accruals"');
      expect(whole).not.toHaveProperty('hidden');
    }
    const hidden = { content: 'Started by changes in a folder', attachments: [], hidden: true, sources: ['Finance'], dataSources: [] };
    expect(await messageOf(sam, close.chatId, ofFinance)).toEqual({ ...(await messageOf(alex, close.chatId, ofFinance)), ...hidden });
    expect(await messageOf(sam, news.chatId, ofGeneral)).toEqual(await messageOf(alex, news.chatId, ofGeneral));
    // The run was told what changed, so its words are hidden from its first one on.
    expect((await run(sam, ofFinance)).summary).toBeNull();
    expect(await eventOf(sam, ofFinance, 'message.completed')).toMatchObject({ hidden: true, sources: ['Finance'] });
    expect((await run(sam, ofGeneral)).summary).toBe('The holidays are in.');

    const words = ['forecast', 'accruals', 'FIN-7'];
    const read = (what: unknown) => words.filter((word) => JSON.stringify(what).includes(word));
    const found = async (person: Person, query: string) => (await person.agent.get(`/v1/workspaces/${ws}/search?q=${query}`).expect(200)).body.results as Json[];
    await eventually(async () => (await found(casey, 'accruals')).some((result) => read(result).length) || undefined, 15_000);
    /** What a person's own next run in the routine's chat is told was said before. */
    const told = async (person: Person) => {
      const { runId: asked } = (await person.agent.post(`/v1/chats/${close.chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body;
      const { history } = (await internal('GET', `/internal/runs/${asked}/context`)).body;
      await emit(asked, 'run.started', {});
      await finish(asked);
      return history;
    };
    expect(read(await told(casey))).toEqual(words);
    const chat = async () => (await sam.agent.get(`/v1/chats/${close.chatId}/messages`).expect(200)).body;
    for (const what of [await run(sam, ofFinance), await events(sam, ofFinance), await chat(), await found(sam, 'accruals'), await told(sam)]) expect(read(what)).toEqual([]);

    // Alex moves the routine to General while a change in Finance is on its way to it.
    await change(finance, '/Finance/q4-forecast.md');
    await alex.agent.patch(`/v1/routines/${close.id}`).send({ folder: { teamId: general.id } }).expect(200);
    const afterwards = await fires(close, 'The forecast moved again.');
    expect((await messageOf(alex, close.chatId, afterwards)).content).toContain('/Finance/q4-forecast.md');
    expect(await messageOf(sam, close.chatId, afterwards)).toMatchObject(hidden);
    expect((await run(sam, afterwards)).summary).toBeNull();
    // Sam sees the routine now: when it fired and how that went, not what fired it in Finance, nor why one was skipped there.
    const [slot, lost] = ['Schedule, Monday 5 January 09:00 (UTC)', 'Alex Morgan can no longer open /Finance/Projects/Layoffs.'];
    await t.db.query(
      `INSERT INTO "routine_firings" ("routine_id", "workspace_id", "trigger_kind", "received_at", "status", "reason", "error", "summary") VALUES ($1, $2, 'schedule', now(), 'skipped', 'lost_access', $3, $4)`,
      [close.id, ws, lost, slot],
    );
    const firings = async (person: Person, { id }: { id: string }) => (await person.agent.get(`/v1/routines/${id}/firings`).expect(200)).body as Json[];
    const whole = await firings(alex, close);
    expect(whole.map(({ run: made, error, changes, total }) => [made?.id ?? null, error, changes?.map((each: Json) => each.path) ?? null, total])).toEqual([
      [null, lost, null, null],
      [afterwards, null, ['/Finance/q4-forecast.md'], 1],
      [ofFinance, null, ['/Finance/q4-forecast.md', '/Finance/Tasks/FIN-7.md'], 2],
    ]);
    expect(await firings(casey, close)).toEqual(whole);
    const [skipped, ...started] = whole;
    // Nor the first words of what its run wrote, which used Finance.
    const withoutCause = [{ ...skipped, error: null }, ...started.map((firing) => ({ ...firing, summary: 'Changes', changes: null, total: null, wrote: { ...firing.wrote, line: null } }))] as Json[];
    expect(await firings(sam, close)).toEqual(withoutCause);
    for (const firing of withoutCause) expect((await sam.agent.get(`/v1/routines/${close.id}/firings/${firing.id}`).expect(200)).body).toEqual(firing);
    expect(await firings(sam, news)).toEqual(await firings(alex, news));

    // One stored before its folder was kept with it: only a reader who opens all its person does reads it.
    await t.db.query(`UPDATE "chat_messages" SET "source_roots" = NULL WHERE "chat_id" = $1 AND "role" = 'user'`, [close.chatId]);
    expect(await messageOf(sam, close.chatId, ofFinance)).toMatchObject(hidden);
    expect((await messageOf(casey, close.chatId, ofFinance)).content).toContain('/Finance/q4-forecast.md');
    expect(read(await found(sam, 'accruals'))).toEqual([]);
    expect(read(await found(alex, 'accruals'))).toContain('accruals');
  });

  it("names the repos a moved run's work was in only to readers who can open their folders", async () => {
    const [macBook, macMini] = [await newMac("Alex's MacBook Pro"), await newMac("Alex's Mac mini")];
    const { chatId, runId } = await ownRun(macBook, 'Close the quarter');
    await share(chatId);

    // The MacBook pushes what it can as the run moves, and says what it couldn't.
    const [branch, failed, late] = ['otterflo/close-the-quarter', 'The push failed: acme/ledger refused it.', "There wasn't time to push it before the move."];
    const saved = {
      pushed: [{ mountId: site.id, branch: 'otterflo/tidy', sha: 'c'.repeat(40) }],
      unpushed: [
        { mountId: ledger.id, branch, reason: failed },
        { mountId: site.id, branch, reason: late },
      ],
    };
    const moved = await moves(runId, macMini, saved);
    expect(moved).toMatchObject({ kind: 'chat', chatId, status: 'queued' });

    const left = async (person: Person) => (await run(person, moved.id)).fallback.notPushed;
    const [ofLedger, ofSite] = [
      { mountId: ledger.id, repo: 'acme/ledger', reason: failed },
      { mountId: site.id, repo: 'acme/site', reason: late },
    ];
    expect(await left(sam)).toEqual([ofSite]);
    for (const person of [alex, casey]) expect(await left(person)).toEqual([ofLedger, ofSite]);
    // An owner who isn't in the chat sees that the run moved, and where to, not what it worked on.
    const dana = await join(await signUp('Dana Brooks'), 'owner');
    const listed = (await dana.agent.get(`/v1/workspaces/${ws}/runs`).expect(200)).body.find((each: Json) => each.id === moved.id) as Json;
    for (const seen of [listed, await run(dana, moved.id)]) {
      expect(seen).toMatchObject({ contentHidden: true, location: { name: "Alex's Mac mini" }, fallback: { from: { name: "Alex's MacBook Pro" }, notPushed: [] } });
    }
    // The old run's end names branches by their repo's mount alone.
    expect(await eventOf(sam, runId, 'run.finished')).toMatchObject({ status: 'stopped', pushed: [], unpushed: [] });
    for (const person of [alex, casey]) expect(await eventOf(person, runId, 'run.finished')).toMatchObject(saved);
    // Once a repo's mount is gone, only a reader who opens every folder Alex can reads its name.
    await t.db.query(`UPDATE "run_placements" SET "fallback" = jsonb_set("fallback", '{notPushed,0,mountId}', to_jsonb($2::text)) WHERE "run_id" = $1`, [moved.id, randomUUID()]);
    expect(await left(sam)).toEqual([ofSite]);
    for (const person of [alex, casey]) expect((await left(person)).map((each: Json) => each.repo)).toEqual(['acme/ledger', 'acme/site']);
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
  });

  it('hides what a run says that carries another one on where what that one had used hides', async () => {
    const [macBook, macMini] = [await newMac("Alex's other MacBook"), await newMac("Alex's other Mac mini")];
    /** What the run says, and how it ends, as a person reads them: in its events, in the run and in the chat. */
    const says = async (person: Person, chatId: string, runId: string) => {
      const [said, ended, now] = [await eventOf(person, runId, 'message.completed'), await eventOf(person, runId, 'run.finished'), await run(person, runId)];
      const messages = ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((message) => message.role === 'assistant' && message.runId === runId);
      expect([ended.summary, ...messages.map((message) => message.content || null)]).toEqual([now.summary, said.text ?? null]);
      return said.hidden ? { summary: now.summary, sources: said.sources, dataSources: said.dataSources, plugins: said.plugins } : { summary: now.summary, text: said.text };
    };
    const carriesOn = async (mac: Mac, runId: string) => {
      await startsOn(mac, runId);
      await emit(runId, 'message.completed', { text: 'Carrying on with the Q4 forecast.' });
    };
    const whole = { summary: 'The Q4 forecast has October.', text: 'Carrying on with the Q4 forecast.' };

    // It read a file in Finance and said so, then the chat was shared, and the run moved.
    const first = await ownRun(macBook, 'Write it up');
    await reads(first.runId, '/Finance/q4-forecast.md');
    await emit(first.runId, 'message.completed', { text: 'The Q4 forecast leaves October out.' });
    await storedOne(first.runId, 'message.completed');
    await share(first.chatId);
    const next = await moves(first.runId, macMini);
    // The run that carries it on is told what it did and said.
    expect((await t.db.query(`SELECT "instruction" FROM "runs" WHERE "id" = $1`, [next.id])).rows[0].instruction).toContain('The Q4 forecast leaves October out.');
    await carriesOn(macMini, next.id);
    await finish(next.id, { summary: whole.summary });
    expect(await says(sam, first.chatId, next.id)).toEqual({ summary: null, sources: ['Finance'], dataSources: [] });
    for (const person of [alex, casey]) expect(await says(person, first.chatId, next.id)).toEqual(whole);

    // It used Alex's own Gmail, moved twice, then was finished in the cloud: still his alone.
    const gmail = randomUUID();
    await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES ($1, $2, 'gmail', 'direct', 'person', $3, 'alex@acme.example', 'Alex''s Gmail')`, [gmail, ws, alex.userId]);
    const mail = await ownRun(macBook, 'Answer the mail');
    await emit(mail.runId, 'plugin.used', { accounts: [gmail] });
    await emit(mail.runId, 'message.completed', { text: 'Dana asks about the Q4 forecast.' });
    await storedOne(mail.runId, 'message.completed');
    await share(mail.chatId);
    const second = await moves(mail.runId, macMini);
    await startsOn(macMini, second.id);
    const third = await moves(second.id, macBook);
    await startsOn(macBook, third.id);
    await cloudOpens();
    const last = await finishesInCloud(third.id, whole);
    for (const person of [sam, casey]) expect(await says(person, mail.chatId, last)).toEqual({ summary: null, sources: [], dataSources: [], plugins: ["Alex's Gmail"] });
    expect(await says(alex, mail.chatId, last)).toEqual(whole);

    // A task's run too, whose readers all open its folder: Alex's own account is still his alone.
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Chase the invoices' }).expect(201)).body.id as string;
    const chasing = (await alex.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${macBook.id}` }).expect(201)).body.id as string;
    await startsOn(macBook, chasing);
    await emit(chasing, 'plugin.used', { accounts: [gmail] });
    const chased = await moves(chasing, macMini);
    await carriesOn(macMini, chased.id);
    await finish(chased.id, { summary: whole.summary });
    expect(await run(casey, chased.id)).toMatchObject({ taskId: task, summary: null });
    expect(await eventOf(casey, chased.id, 'message.completed')).toEqual({ seq: expect.any(Number), messageId: null, hidden: true, sources: [], dataSources: [], plugins: ["Alex's Gmail"] });
    expect((await run(alex, chased.id)).summary).toBe(whole.summary);
    expect((await eventOf(alex, chased.id, 'message.completed')).text).toBe(whole.text);

    // One finished in the cloud that never moved is told only to carry on: what the Mac's run read says nothing about it.
    const plain = await ownRun(macBook, 'Tidy the notes');
    await reads(plain.runId, '/Finance/q4-forecast.md');
    await share(plain.chatId);
    const tidied = await finishesInCloud(plain.runId, whole);
    for (const person of [alex, sam, casey]) expect(await says(person, plain.chatId, tidied)).toEqual(whole);
    await cloudCloses();
  });

  it('hides what a run finished in the cloud says where the words it is given again are hidden', async () => {
    const { GithubWatchService } = await import('../src/github/services/github-watch.service.js');
    const { ConversationAskService } = await import('../src/github/services/conversation-ask.service.js');
    const mac = await newMac("Alex's MacBook Air");
    await cloudOpens();
    /** A chat Sam and Casey read, whose run on the Mac has a pull request in Finance's repo. */
    const works = async (content: string) => {
      const { chatId, runId } = await ownRun(mac, content);
      await share(chatId);
      expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: ledger.id, branch: `otterflo/chat-${chatId.slice(0, 8)}` })).status).toBe(200);
      const { rows } = await t.db.query(
        `UPDATE "github_task_branches" SET "pr_number" = 12, "pr_state" = 'open', "watch" = true WHERE "chat_id" = $1 AND "mount_id" = $2 RETURNING "id"`,
        [chatId, ledger.id],
      );
      return { chatId, runId, branchId: rows[0].id as string };
    };
    const said = { text: 'The accrual totals add up.', summary: 'The accruals are in.' };
    /** What the cloud's run says and how it ends, as a person reads them. */
    const read = async (person: Person, runId: string) => ({ text: (await eventOf(person, runId, 'message.completed')).text ?? null, summary: (await run(person, runId)).summary });
    const hidesFrom = async (people: Person[], runId: string) => {
      for (const person of [alex, sam, casey]) expect(await read(person, runId)).toEqual(people.includes(person) ? { text: null, summary: null } : said);
    };

    // GitHub's news of the repo started it on the Mac: the cloud's run starts from the same words.
    const watched = await works('Tidy the site');
    await finish(watched.runId);
    const failed = { kind: 'check_failed', at: new Date().toISOString(), name: 'accrual totals', conclusion: 'failure', url: null, headSha: null };
    await t.db.query(`UPDATE "github_task_branches" SET "watch_pending" = $2, "watch_due_at" = now() WHERE "id" = $1`, [watched.branchId, JSON.stringify([failed])]);
    const { started } = (await t.app.get(GithubWatchService).wake(watched.branchId, new Date(Date.now() + 60_000))) as { started: string };
    const ofNews = await finishesInCloud(started, said);
    expect((await t.db.query(`SELECT "instruction" FROM "runs" WHERE "id" = $1`, [ofNews])).rows[0].instruction).toContain('acme/ledger');
    await hidesFrom([sam], ofNews);

    // Alex asked it on the Mac, while it worked, to fix a check: the cloud's run is told what it was sent there.
    const asked = await works('Tidy the pages');
    const fix = { kind: 'check_failed' as const, text: 'Fix the failing check "accrual totals" on #12 and push.', data: { repo: 'acme/ledger', pullRequest: 12 } };
    await t.app.get(ConversationAskService).ask({ branchId: asked.branchId, person: { userId: alex.userId, name: 'Alex Morgan', apiKey: null }, ...fix });
    const { data: queued } = (await storedOne(asked.runId, 'message.queued'))!;
    await emit(asked.runId, 'message.delivered', { messageId: queued.messageId, delivery: 'follow_up', via: 'prompt' });
    await storedOne(asked.runId, 'message.delivered');
    const ofAsk = await finishesInCloud(asked.runId, said);
    expect((await t.db.query(`SELECT "instruction" FROM "runs" WHERE "id" = $1`, [ofAsk])).rows[0].instruction).toContain('acme/ledger');
    await hidesFrom([sam], ofAsk);

    // A mail of Alex's own started it, as a routine's does: what comes of it stays his.
    const gmail = randomUUID();
    await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES ($1, $2, 'gmail', 'direct', 'person', $3, 'alex.morgan@acme.example', 'Alex''s mail')`, [gmail, ws, alex.userId]);
    const mail = await ownRun(mac, 'Answer the mail');
    await share(mail.chatId);
    await t.db.query(`UPDATE "chat_messages" SET "plugin_uses" = $2 WHERE "run_id" = $1`, [mail.runId, [gmail]]);
    await hidesFrom([sam, casey], await finishesInCloud(mail.runId, said));
    await cloudCloses();
  }, 60_000);

  /** All that is in Finance in the next two is about the kestrel, or is its repo or a task of its own. */
  const names = /kestrel|ledger|FIN-\d/i;
  const hits = (answers: Map<string, string>) => [...answers].filter(([, answer]) => names.test(answer)).map(([address, answer]) => `${address}: ${answer.slice(0, 400)}`);

  it("names nothing of a folder a reader can't open while runs that began with news from there, or an answer, are at work", async () => {
    const { GithubWatchService } = await import('../src/github/services/github-watch.service.js');
    const { ConversationAskService } = await import('../src/github/services/conversation-ask.service.js');
    const { RoutineEventsService } = await import('../src/routines/services/routine-events.service.js');
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    /** A chat whose run left a pull request in Finance's repo, and ended. */
    const worked = async (content: string) => {
      const { chatId, runId } = await sharedRun(content);
      const branch = ((await internal('GET', `/internal/runs/${runId}/context`)).body.repos as Json[])[0]!.branch as string;
      expect((await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId: ledger.id, branch })).status).toBe(200);
      const { rows } = await t.db.query(
        `UPDATE "github_task_branches" SET "pr_number" = 12, "pr_state" = 'open', "pr_title" = 'Kestrel totals', "watch" = true WHERE "chat_id" = $1 AND "mount_id" = $2 RETURNING "id"`,
        [chatId, ledger.id],
      );
      await finish(runId);
      return { chatId, runId, branchId: rows[0].id as string };
    };

    // In each of these chats, none with a title of its own, the next run is told something of Finance's.
    const answered = await sharedRun('Close the quarter');
    await reads(answered.runId, '/Finance/kestrel-forecast.md');
    const card = await asks(answered.runId, 'kestrel', 'Publish the kestrel forecast?', 'Publish the kestrel');
    await finish(answered.runId, { summary: 'The kestrel waits for you.' });
    await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Publish the kestrel' }).expect(200);

    const watched = await worked('Tidy the site');
    const failed = { kind: 'check_failed', at: new Date().toISOString(), name: 'kestrel totals', conclusion: 'failure', url: null, headSha: null };
    await t.db.query(`UPDATE "github_task_branches" SET "watch_pending" = $2, "watch_due_at" = now() WHERE "id" = $1`, [watched.branchId, JSON.stringify([failed])]);
    await t.app.get(GithubWatchService).wake(watched.branchId, new Date(Date.now() + 60_000));

    const fixing = await worked('Tidy the pages');
    const fix = { kind: 'check_failed' as const, text: 'Fix the failing check "kestrel totals" on #12 and push.', data: { repo: 'acme/ledger', pullRequest: 12 } };
    await t.app.get(ConversationAskService).ask({ branchId: fixing.branchId, person: { userId: alex.userId, name: 'Alex Morgan', apiKey: null }, ...fix });

    const asked = { name: 'Quarter helper', folder: { teamId: finance.id }, instruction: 'Sum up what changed.', triggers: [{ kind: 'event', on: ['file.updated'] }] };
    const routine = (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send(asked).expect(201)).body as Json;
    await share(routine.action.chatId);
    const change = { workspaceId: ws, rootId: finance.rootId, nodeId: randomUUID(), kind: 'file.updated' as const, path: '/Finance/kestrel-forecast.md', version: 2 };
    const by = { userId: casey.userId, name: 'Casey Reed', agent: null };
    await t.app.get(RoutineEventsService).changed({ ...change, by, at: new Date().toISOString() }, new Date(Date.now() - 61_000));
    await t.app.get(RoutineSchedulerService).tick(new Date());

    const chats = [answered.chatId, watched.chatId, fixing.chatId, routine.action.chatId as string];
    const newest = `SELECT "id" FROM "runs" WHERE "chat_id" = $1 AND "finished_at" IS NULL ORDER BY "created_at" DESC LIMIT 1`;
    const going = await Promise.all(chats.map((chatId) => eventually(async () => (await t.db.query(newest, [chatId])).rows[0]?.id as string | undefined, 15_000)));
    const look = async (person: Person) => {
      const approvalId = (await t.db.query(`SELECT "id" FROM "approvals" WHERE "run_id" = $1`, [answered.runId])).rows.map((row: Json) => row.id as string);
      const runId = [...going, answered.runId, watched.runId, fixing.runId];
      return hits(await everything(person, { id: [ws], workspaceId: [ws], chatId: chats, runId, approvalId, mountId: [ledger.id, site.id], turn: ['1'], q: ['kestrel'], scope: ['turns'] }));
    };
    /** Sam finds no name, and Casey, who opens Finance, finds many. */
    const holds = async () => {
      expect(await look(sam)).toEqual([]);
      expect((await look(casey)).length).toBeGreaterThan(10);
    };
    await holds();
    for (const runId of going) {
      await internal('GET', `/internal/runs/${runId}/context`);
      await emit(runId, 'run.started', {});
      await waitForStatus(runId, 'running');
    }
    await holds();
    for (const runId of going) {
      await emit(runId, 'message.completed', { text: 'On with the kestrel.' });
      await finish(runId, { summary: 'The kestrel landed.' });
      expect(JSON.stringify(await events(sam, runId))).not.toMatch(names);
      expect(JSON.stringify(await events(casey, runId))).toMatch(names);
    }
    await holds();
  }, 120_000);

  it("names nothing of a folder a reader can't open, wherever they look, through everything a run does", async () => {
    const file = '/Finance/kestrel-forecast.md';
    const [riley, drew] = [await join(await signUp('Riley Moore')), await join(await signUp('Drew Ellis'))];
    const dana = await join(await signUp('Dana Brooks'), 'owner');
    const says = async (runId: string, text: string) => {
      await emit(runId, 'message.delta', { text });
      await emit(runId, 'message.completed', { text });
    };

    // Alex's agent reads in Finance in a chat of his own, which he then shares while it works.
    await webhook('installation_repositories', { action: 'removed', repositories_removed: [{ full_name: 'acme/ledger' }], repositories_added: [] });
    const { chatId, runId } = await lonelyRun('Close the quarter', { about: { kind: 'repo', id: ledger.id } });
    await webhook('installation_repositories', { action: 'added', repositories_removed: [], repositories_added: [{ full_name: 'acme/ledger' }] });
    await reads(runId, '/General/plan.md');
    await reads(runId, file);
    await says(runId, 'The kestrel is up 12%.');
    await storedOne(runId, 'message.completed');
    const members = [sam, casey, drew].map((person) => ({ userId: person.userId, access: 'reply' }));
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [...members, { userId: riley.userId, access: 'view' }] }).expect(200);
    const live = new Map(await Promise.all([alex, sam, casey, riley].map(async (person) => [person, await listens(person, runId)] as const)));

    // It thinks, plans, searches, is refused, and changes the ledger and the site.
    await emit(runId, 'thought.delta', { text: 'The kestrel file says so.' });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Check the kestrel forecast', status: 'in_progress', priority: 'medium' }] });
    await emit(runId, 'step.started', { stepId: randomUUID(), tool: { name: 'grep', server: 'sandbox' }, title: 'Search files for "kestrel"', input: { path: '/General', pattern: 'kestrel' }, paths: ['/General'] });
    await refused(runId, file, 'Not before the kestrel numbers are in.');
    await refused(runId, '/General/plan.md', 'The kestrel stays out of it.');
    await emit(runId, 'action.done', { tool: 'create_task', text: 'Created FIN-9 Kestrel notes', path: '/Finance/Tasks/FIN-9 Kestrel notes.md', undo: { kind: 'delete', nodeId: randomUUID() } });
    const branch = 'otterflo/chat-' + chatId.slice(0, 8);
    await changed(runId, 1, ledger, branch, ['kestrel.ts']);
    await changed(runId, 1, site, branch, ['index.html']);

    // It starts agents in Finance, and waits for them with what it saved so far.
    const { started } = await swarms.start(await callerOf(runId), {
      helpers: ['Kestrel totals', 'Kestrel outlook'].map((title) => ({ title, instructions: 'Add them up.', team: 'Finance', scope: { write: [`/Finance/${title}`] } })),
    });
    const helpers = (started as Json[]).map((each) => each.helper as string);
    const runOf = async (helper: string) => (await t.db.query(`SELECT "run_id" FROM "swarm_helpers" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ws, helper])).rows[0].run_id as string;
    const agents = await Promise.all(helpers.map(runOf));
    await emit(runId, 'step.finished', { stepId: randomUUID(), status: 'error', summary: `${helpers[0]} has /Finance/Kestrel totals.` });
    expect((await turnEnded(runId, 1)).body).toEqual({ next: 'park' });
    await emit(runId, 'run.parked', { turn: 1, usage: ZERO, changedFiles: ['/General/plan.md', file], conflicts: ['/Finance/kestrel-2026.md'] });
    await waitForStatus(runId, 'waiting_helpers');
    await storedOne(runId, 'run.parked');
    const tasks = (await t.db.query(`SELECT "node_id", "task_id" FROM "task_index" WHERE "workspace_id" = $1 AND "task_id" = ANY($2)`, [ws, helpers])).rows as Json[];
    const look = async (person: Person, runIds: string[]) => {
      const approvals = (await t.db.query(`SELECT "id" FROM "approvals" WHERE "run_id" = ANY($1::uuid[])`, [runIds])).rows.map((row: Json) => row.id as string);
      const swarmIds = (await t.db.query(`SELECT "id" FROM "swarms" WHERE "lead_run_id" = ANY($1::uuid[])`, [runIds])).rows.map((row: Json) => row.id as string);
      return everything(person, {
        id: [ws],
        workspaceId: [ws],
        chatId: [chatId],
        runId: [...runIds, ...agents],
        approvalId: approvals,
        swarmId: swarmIds,
        mountId: [ledger.id, site.id],
        taskId: tasks.map((task) => task.node_id as string),
        turn: ['1', '2'],
        q: ['kestrel'],
        scope: ['turns', 'commits', 'branch'],
      });
    };
    for (const person of [sam, riley]) expect(hits(await look(person, [runId]))).toEqual([]);

    // One agent brings its totals back, Alex stops the other: the run wakes with their news, goes on, and fails.
    await internal('GET', `/internal/runs/${agents[0]}/context`);
    await emit(agents[0]!, 'run.started', {});
    await waitForStatus(agents[0]!, 'running');
    await reads(agents[0]!, '/Finance/kestrel-2026.md');
    await finish(agents[0]!, { summary: 'The kestrel flies at 12.', changedFiles: ['/Finance/Kestrel totals/2027.md'] });
    await alex.agent.post(`/v1/runs/${agents[1]}/stop`).expect(202);
    await finish(agents[1]!, { status: 'stopped', summary: null });
    await storedOne(runId, 'run.woken');
    await internal('GET', `/internal/runs/${runId}/context`);
    await emit(runId, 'run.started', { turn: 2 });
    await waitForStatus(runId, 'running');
    await says(runId, 'The kestrel totals are in.');
    const sent = (await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'Keep going.', delivery: 'steer' }).expect(201)).body.id as string;
    await emit(runId, 'message.delivered', { messageId: sent, delivery: 'steer', via: 'steer' });
    await changed(runId, 2, site, branch, ['index.html']);
    await emit(runId, 'run.failed', { error: 'kestrel-forecast.md is locked.', summary: 'The kestrel is done.', usage: ZERO, changedFiles: ['/General/plan.md', file], conflicts: ['/Finance/kestrel-2026.md'] });
    await waitForStatus(runId, 'failed');
    // All of it was kept: a kind the API had dropped would show nothing here. `recall.used` is for the repo
    // his message is about.
    const kept = new Set((await stored(runId)).map((event) => event.type));
    const talk = ['message.delta', 'message.completed', 'thought.delta', 'plan.updated', 'message.queued', 'message.delivered'];
    const work = ['step.started', 'step.finished', 'approval.requested', 'approval.resolved', 'action.done', 'git.changes'];
    const agentsOf = ['helper.started', 'helper.updated', 'helper.ended', 'run.waiting_helpers', 'run.parked', 'run.woken'];
    expect(kept).toEqual(new Set(['run.notice', 'recall.used', 'run.started', ...talk, ...work, ...agentsOf, 'run.failed']));

    // Another works on Alex's Mac, and moves to his other one.
    const [book, mini] = [await newMac("Alex's third MacBook"), await newMac("Alex's third Mac mini")];
    const again = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Once more', agent: { id: 'claude-code', where: `mac:${book.id}` } }).expect(201)).body.runId as string;
    await startsOn(book, again);
    await reads(again, file);
    await says(again, 'The kestrel again.');
    const left = { mountId: ledger.id, branch, reason: 'acme/ledger refused the push.' };
    const moved = await moves(again, mini, { summary: 'The kestrel moves.', changedFiles: [file], conflicts: [file], pushed: [{ mountId: ledger.id, branch, sha: 'c'.repeat(40) }], unpushed: [left] });
    await startsOn(mini, moved.id);
    await says(moved.id, 'On with the kestrel.');
    await finish(moved.id, { summary: 'The kestrel landed.' });

    const runs = [runId, again, moved.id as string];
    /** What a person gets of all of it: every read route's answers, and each run's events. */
    const whole = async (person: Person) => {
      const seen = await look(person, runs);
      for (const each of runs) seen.set(`${each} events`, JSON.stringify(await events(person, each)));
      return seen;
    };
    for (const person of [sam, riley]) expect(hits(await whole(person))).toEqual([]);
    // There is a lot to find for someone who opens Finance.
    expect(hits(await whole(casey)).length).toBeGreaterThan(20);

    // What came live is what is read now, for two readers of each kind.
    const ofFirst = new Map(await Promise.all([alex, sam].map(async (person) => [person, await events(person, runId)] as const)));
    for (const [person, other] of [[alex, casey], [sam, riley]] as const) {
      expect(await events(other, runId)).toEqual(ofFirst.get(person));
      for (const each of [person, other]) {
        await eventually(async () => live.get(each)!.ended || undefined);
        expect(parseSse(live.get(each)!.text)).toEqual(ofFirst.get(person));
      }
    }
    // Read from any point on, it is the same: what hid something before it is still known.
    const forSam = ofFirst.get(sam)!;
    for (const { id } of forSam) {
      const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${sam.key}`, 'last-event-id': String(id) } });
      expect(parseSse(await res.text())).toEqual(forSam.filter((event) => event.id > id));
    }

    // Sam's own agents get what he reads: the one he asks next in the chat, and one that works for him elsewhere.
    const next = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is left?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const told = JSON.stringify((await internal('GET', `/internal/runs/${next}/context`)).body);
    const reading = await fetch(`${t.url}/mcp/w/${ws}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${sam.key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_chat', arguments: { chatId } } }),
    });
    for (const text of [told, await reading.text()]) {
      expect(text).toContain('Close the quarter');
      expect(text).not.toMatch(names);
    }
    await emit(next, 'run.started', {});
    await finish(next);

    // Dana owns the workspace and opens every folder, but isn't in the chat: nothing that was said in it.
    const said = /up 12%|stays out of it|file says so|check the kestrel|numbers are in|totals are in|is locked|is done|kestrel again|kestrel moves|on with the|kestrel landed/i;
    expect([...(await look(dana, runs))].filter(([, answer]) => said.test(answer))).toEqual([]);
    for (const each of runs) await dana.agent.get(`/v1/runs/${each}/events`).expect(403);

    // Casey leaves Finance: what Sam gets. Drew leaves the chat: nothing of it.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${casey.userId}`).expect(204);
    expect(hits(await whole(casey))).toEqual([]);
    expect(await events(casey, runId)).toEqual(forSam);
    await alex.agent.delete(`/v1/chats/${chatId}/members/${drew.userId}`).expect(204);
    const ofDrew = await look(drew, runs);
    expect(hits(ofDrew)).toEqual([]);
    for (const address of ['', '/messages', '/branches']) expect(ofDrew.get(`/v1/chats/${chatId}${address}`)).toMatch(/^403 .*hasn't shared this chat with you/);
    for (const each of runs) {
      expect(ofDrew.get(`/v1/runs/${each}`)).toMatch(/^404 /);
      await drew.agent.get(`/v1/runs/${each}/events`).expect(404);
    }

    // Events from before anything was kept about where their words came from, and one of a type there is no more.
    await t.db.query(`UPDATE "run_events" SET "data" = "data" - 'roots' - 'sourceUses' - 'pluginUses' - 'unplaced' WHERE "run_id" = ANY($1::uuid[])`, [[runId, again]]);
    await t.db.query(`UPDATE "run_events" SET "type" = 'plan.changed' WHERE "run_id" = $1 AND "type" = 'plan.updated'`, [runId]);
    expect(hits(await whole(sam))).toEqual([]);
    for (const person of [alex, sam]) expect(await eventOf(person, runId, 'plan.changed')).toEqual({ seq: expect.any(Number), hidden: true });
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: casey.userId }).expect(204);
  }, 120_000);

  it("hides a card's answer, wherever it is read, from who can't read a chat the card drew on", async () => {
    const dana = await withKey(await join(await signUp('Dana Brooks'), 'admin'));
    const raises = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Raises' }).expect(201)).body.id as string;
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: dana.userId, access: 'reply' }] }).expect(200);
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What did we say?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await internal('GET', `/internal/runs/${runId}/context`);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    await emit(runId, 'recall.used', { roots: [], chats: [raises] });
    const card = await asks(runId, 'percent', 'Tell everyone about the five percent?', 'Tell them');
    await finish(runId, { summary: 'It waits for your yes.' });
    await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Only the quokka raise.' }).expect(200);
    const answer = await eventually(async () => (await t.db.query(`SELECT "id", "run_id" FROM "chat_messages" WHERE "chat_id" = $1 AND "content" LIKE 'Only the quokka raise.%' AND "run_id" IS NOT NULL`, [chatId])).rows[0]);
    const said = async (person: Person) => ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.id === answer.id)!;
    const named = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[]).find((each) => each.id === answer.run_id)?.title;
    const finds = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/search?q=quokka`).expect(200)).body.results as Json[]).length;
    expect((await said(alex)).content).toContain('Only the quokka raise.');
    expect(await named(alex)).toContain('Only the quokka raise.');
    await eventually(async () => ((await finds(alex)) > 0 ? true : undefined), 15_000);
    expect(await said(dana)).toMatchObject({ content: 'A message about something hidden from you', hidden: true, sources: ['another chat'], dataSources: [] });
    expect(await named(dana)).toBe('Chat');
    expect(await finds(dana)).toBe(0);
    // Dana's own run there is told nothing of it.
    await emit(answer.run_id, 'run.started', {});
    await finish(answer.run_id);
    const next = (await dana.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    expect(JSON.stringify((await internal('GET', `/internal/runs/${next}/context`)).body)).not.toContain('quokka');
    await emit(next, 'run.started', {});
    await finish(next);
  }, 60_000);
});
