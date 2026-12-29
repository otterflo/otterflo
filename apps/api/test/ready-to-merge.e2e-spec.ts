// Whether a conversation's pull request can be merged now (contracts/github.md, "Ready to merge"),
// as the changes across repos say it: only GitHub's own word, of its newest commit, and never from
// before anything that may have changed it. GitHub is the fake provider; the suite plays the runner
// and sends GitHub's webhooks.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import type { MeEventsHub } from '../src/agent-files/services/me-events.hub.js';
import { fakePulls } from '../src/github/lib/fake-github-api.js';
import { type CheckInfo, ProviderError } from '../src/github/lib/github-provider.js';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import type { FakeGithubProvider } from '../src/github/services/fake-github.provider.js';
import type { GithubConflictsService } from '../src/github/services/github-conflicts.service.js';
import type { MergeStatesService as MergeStates, PullRef } from '../src/github/services/merge-states.service.js';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const WEBHOOK_SECRET = 'e2e-ready-to-merge-webhook-secret';
const REPO = 'acme/api';
/** Longer than any test: nobody asks GitHub. */
const NEVER = [600_000];
const SOON = [20, 40, 40, 40];
/** The first ask as late as in life: a push to a base is heard of for each pull request into it, one after another. */
const AS_IN_LIFE = [5_000, 40];

describe('Ready to merge (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  let fake: FakeGithubProvider;
  let states: MergeStates;
  let conflicts: GithubConflictsService;
  let hub: MeEventsHub;
  let alex: Person;
  /** Opens Engineering, so the repo, but none of Alex's chats. */
  let sam: Person;
  /** Opens only General. */
  let dana: Person;
  let api: Json;
  let deliveries = 0;
  /** What GitHub was asked of one pull request. */
  let asked: MockInstance<FakeGithubProvider['pull']>;
  /** What the looks at the list ask about, each once its answer is on its way. */
  let looks: MockInstance<MergeStates['shown']>;

  /** A chat's pull request, as the test knows it. */
  interface Opened {
    number: number;
    branch: string;
    chatId: string;
    key: string;
  }

  const change = async (number: number, person = alex) => {
    const { items } = (await person.agent.get(`/v1/workspaces/${ws}/code-changes?limit=50`).expect(200)).body as { items: Json[] };
    return items.find((item) => item.number === number);
  };
  const ready = async (number: number, person = alex) => (await change(number, person))!.ready as boolean | null;
  const becomes = (number: number, value: boolean | null) => eventually(async () => ((await ready(number)) === value ? true : undefined));
  const pull = (number: number) => fake.pulls.find((each) => each.number === number)!;
  /** Its newest commit on GitHub, without counting as asked. */
  const headOf = (number: number) => (Object.getPrototypeOf(fake) as FakeGithubProvider).pull.call(fake, { installationId: installation() } as never, REPO, number).then((state) => state.headSha);
  const installation = () => [...fake.installations.keys()][0]!;
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const askedSoFar = (number: number) => asked.mock.calls.filter(([, , each]) => each === number).length;
  /** How often GitHub was asked of a pull request, once that is at least this often and it isn't asked any more. */
  const askedOf = async (number: number, atLeast = 0) => {
    await eventually(async () => (askedSoFar(number) >= atLeast ? true : undefined));
    for (let before = -1; askedSoFar(number) !== before; await pause(300)) before = askedSoFar(number);
    return askedSoFar(number);
  };
  /** Nothing is asked any more for a look at the list that is over. */
  const looked = () => Promise.all(looks.mock.results.map((result) => result.value as Promise<void>));

  const webhook = async (event: string, payload: Json) => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(installation()) }, repository: { full_name: REPO }, ...payload }));
    await t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `ready-${(deliveries += 1)}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'))
      .expect(200);
  };
  const pullEvent = async (action: string, number: number, more: Json = {}, headSha?: string) => {
    const { url, title, state, draft, merged, mergedAt, headRef, baseRef } = pull(number);
    const head = { ref: headRef, sha: headSha ?? (await headOf(number)) };
    await webhook('pull_request', { action, pull_request: { number, html_url: url, title, state, draft, merged, merged_at: mergedAt, head, base: { ref: baseRef, sha: 'c'.repeat(40) } }, ...more });
  };
  /** Someone's commit on GitHub, and with `tell` its webhook. */
  const commit = async (branch: string, tell = true) => {
    const { sha } = fake.pushBranch(REPO, branch);
    if (tell) await webhook('push', { ref: `refs/heads/${branch}`, after: sha });
    return sha;
  };
  const check = (patch: Partial<CheckInfo> = {}): CheckInfo => ({ name: 'build', status: 'completed', conclusion: 'success', url: null, ...patch }) as CheckInfo;
  /** A check of a commit, as GitHub has it now and tells of it. */
  const checked = async (branch: string, sha: string, patch: Partial<CheckInfo>, action = 'completed') => {
    fake.setChecks(REPO, branch, [check(patch)]);
    await webhook('check_run', { action, check_run: { name: 'build', status: patch.status ?? 'completed', conclusion: patch.conclusion ?? null, head_sha: sha, pull_requests: [] } });
  };

  /** A chat's pull request, which GitHub told of; ready with `asked`. */
  const openPull = async (title: string, options: { asked?: boolean } = {}): Promise<Opened> => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
    const run = await work.ask(alex, chatId, title);
    const lines = { added: 5, removed: 1, files: 1 };
    const { branch } = await work.turn(run, api, { subjects: [title], changed: lines, whole: lines });
    const { sha } = fake.pushBranch(REPO, branch);
    await work.push(run, api, branch, sha);
    await work.end(run);
    const number = (await alex.agent.post(`/v1/chats/${chatId}/pull-requests`).send({ mountId: api.id }).expect(201)).body.number as number;
    await pullEvent('opened', number);
    if (options.asked !== false) await becomes(number, true);
    asked.mockClear();
    return { number, branch, chatId, key: `${REPO}#${number}` };
  };
  /** What GitHub says of a pull request, from when `answer` is called. */
  const holding = () => {
    const real = (Object.getPrototypeOf(fake) as FakeGithubProvider).pull.bind(fake);
    let answer!: () => void;
    const until = new Promise<void>((resolve) => (answer = resolve));
    let began!: () => void;
    const begun = new Promise<void>((resolve) => (began = resolve));
    asked.mockImplementationOnce(async (...args) => {
      const said = await real(...args);
      began();
      await until;
      return said;
    });
    return { begun, answer };
  };
  /** Another server on the same database. */
  const secondServer = async () => {
    const { MergeStatesService } = await import('../src/github/services/merge-states.service.js');
    const { GithubInstallationsService } = await import('../src/github/services/github-installations.service.js');
    const { DataSource } = await import('typeorm');
    const { GITHUB_PROVIDER } = await import('../src/github/lib/github-provider.js');
    // With a provider of its own: what one keeps in memory the other hasn't.
    const other = new MergeStatesService(t.app.get(DataSource), Object.create(t.app.get(GITHUB_PROVIDER) as object) as FakeGithubProvider, t.app.get(GithubInstallationsService));
    const told: PullRef[] = [];
    other.tellWith(async (ref) => void told.push(ref));
    Object.assign(other, { delays: SOON, checksStartMs: 0 });
    return { other, told };
  };
  const refOf = (number: number): PullRef => ({ workspaceId: ws, mountId: api.id, repo: REPO, number });

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    const engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const { MergeStatesService } = await import('../src/github/services/merge-states.service.js');
    const { GithubConflictsService } = await import('../src/github/services/github-conflicts.service.js');
    const { MeEventsHub } = await import('../src/agent-files/services/me-events.hub.js');
    fake = t.app.get(FakeGithubProvider);
    states = t.app.get(MergeStatesService);
    conflicts = t.app.get(GithubConflictsService);
    hub = t.app.get(MeEventsHub);
    work = new AgentWork(t, ws, alex);
    await work.start([REPO]);
    api = await work.mount(REPO, '/Engineering/api');
  });
  beforeEach(() => {
    asked = vi.spyOn(fake, 'pull');
    looks = vi.spyOn(states, 'shown');
    Object.assign(states, { delays: SOON, checksStartMs: 0 });
    conflicts.delays = SOON;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  describe('GitHub is asked', () => {
    it("once, after it told of the pull request, and until then it isn't known", async () => {
      states.delays = NEVER;
      const { number } = await openPull('Limit by address', { asked: false });
      expect(await ready(number)).toBeNull();
      states.delays = SOON;
      await pullEvent('reopened', number);
      await becomes(number, true);
      // For everyone who opens the repo, whoever's chat it is.
      expect(await ready(number, sam)).toBe(true);
      expect(await askedOf(number)).toBe(1);
      // A look at the list asks nothing more of it.
      await Promise.all([ready(number), ready(number, sam), ready(number)]);
      expect(await askedOf(number)).toBe(1);
    });

    it('once for many events in a row', async () => {
      const { number, branch } = await openPull('Retry later');
      states.delays = [1_500, 1_500];
      const sha = await commit(branch);
      for (const name of ['build', 'lint', 'test']) {
        await webhook('check_run', { action: 'completed', check_run: { name, status: 'completed', conclusion: 'success', head_sha: sha, pull_requests: [{ number, head: { ref: branch } }] } });
        expect(await ready(number)).toBeNull();
      }
      await becomes(number, true);
      expect(await askedOf(number)).toBe(1);
    });

    it("again while it doesn't know yet, or can't be reached, and not for ever", async () => {
      const { number, branch, key } = await openPull('Read the limits');
      fake.mergeableStates.set(key, 'unknown');
      await commit(branch);
      expect(await askedOf(number, 3)).toBe(3);
      expect(await ready(number)).toBeNull();
      asked.mockClear();
      asked.mockRejectedValueOnce(new ProviderError(502, 'Bad gateway'));
      fake.mergeableStates.set(key, 'clean');
      await commit(branch);
      await becomes(number, true);
      expect(await askedOf(number)).toBe(2);
      fake.mergeableStates.delete(key);
    });

    it('no more once it is closed', async () => {
      const { number, branch } = await openPull('Never mind');
      states.delays = [2_000, 2_000];
      await commit(branch);
      pull(number).state = 'closed';
      await pullEvent('closed', number);
      await pause(2_000);
      expect(await askedOf(number)).toBe(0);
      expect(await change(number)).toBeUndefined();
    });
  });

  describe("isn't known any more from the moment of", () => {
    let one: Opened;
    beforeAll(async () => {
      asked = vi.spyOn(fake, 'pull');
      Object.assign(states, { delays: SOON, checksStartMs: 0 });
      one = await openPull('Say when to try again');
    });
    beforeEach(async () => {
      states.delays = SOON;
      await commit(one.branch);
      fake.setChecks(REPO, one.branch, []);
      await becomes(one.number, true);
      // What happens next is heard of, and nobody asks GitHub yet.
      states.delays = NEVER;
    });
    /** GitHub is asked now. */
    const later = async () => {
      states.delays = SOON;
      const before = askedSoFar(one.number);
      await pullEvent('labeled', one.number);
      await askedOf(one.number, before + 1);
      return ready(one.number);
    };

    it("someone's push", async () => {
      await commit(one.branch);
      expect(await ready(one.number)).toBeNull();
      expect(await later()).toBe(true);
    });

    it("an agent's push, before GitHub tells of it", async () => {
      const run = await work.ask(alex, one.chatId, 'Go on');
      const { sha } = fake.pushBranch(REPO, one.branch);
      states.delays = [20, 2_500];
      await work.push(run, api, one.branch, sha);
      expect(await ready(one.number)).toBeNull();
      // Asked about by itself: GitHub's webhook may never come.
      await becomes(one.number, true);
      await work.end(run);
    });

    it('a push nobody told of, once the list has it', async () => {
      await commit(one.branch, false);
      const { OpenPullsService } = await import('../src/pull-requests/services/open-pulls.service.js');
      t.app.get(OpenPullsService).changed(REPO);
      expect(await ready(one.number)).toBeNull();
      // Asked about, it is GitHub's newest commit that counts; what is on record here is from a while ago.
      await t.db.query(`UPDATE github_task_branches SET updated_at = now() - interval '1 minute' WHERE pr_number = $1`, [one.number]);
      expect(await later()).toBe(true);
    });

    it("a failed check, also one GitHub doesn't say the pull request of", async () => {
      await checked(one.branch, await headOf(one.number), { conclusion: 'failure' });
      expect(await ready(one.number)).toBeNull();
      // GitHub would still merge it: it isn't required. It isn't called ready.
      expect(await later()).toBe(false);
      fakePulls(fake).required.set(REPO, new Set(['build']));
      expect(await later()).toBe(false);
      fakePulls(fake).required.delete(REPO);
    });

    it('a check that starts, and it is ready again only once that is done', async () => {
      const sha = await headOf(one.number);
      asked.mockClear();
      // Asked later than for one that is done: its outcome takes a while.
      states.delays = [20, 2_500];
      await checked(one.branch, sha, { status: 'in_progress', conclusion: null }, 'created');
      await webhook('status', { sha, context: 'ci/build', state: 'pending', branches: [{ name: one.branch }] });
      expect(await askedOf(one.number)).toBe(0);
      expect(await ready(one.number)).toBeNull();
      await becomes(one.number, false);
      await checked(one.branch, sha, { conclusion: 'success' });
      await becomes(one.number, true);
      expect(await askedOf(one.number)).toBe(2);
    });

    it('a review taken back', async () => {
      const kept = fakePulls(fake);
      kept.reviewRequired.add(one.key);
      kept.reviews.push({ id: 1, nodeId: 'R_1', repo: REPO, number: one.number, state: 'APPROVED', body: '', author: 'sam-taylor', by: 'sam-taylor', commitId: '', submittedAt: new Date().toISOString() });
      expect(await later()).toBe(true);
      states.delays = NEVER;
      kept.reviews.at(-1)!.state = 'DISMISSED';
      await webhook('pull_request_review', { action: 'dismissed', review: { id: 1, state: 'dismissed' }, pull_request: { number: one.number, head: { ref: one.branch } } });
      expect(await ready(one.number)).toBeNull();
      expect(await later()).toBe(false);
      kept.reviewRequired.delete(one.key);
      kept.reviews.length = 0;
    });

    it('a conversation opened on its lines, and the page hears that', async () => {
      const seen: Json[] = [];
      const stop = hub.subscribe(sam.userId, (event) => event.type === 'github.pull.updated' && seen.push(event.data));
      await webhook('pull_request_review_thread', { action: 'unresolved', thread: {}, pull_request: { number: one.number } });
      expect(await ready(one.number)).toBeNull();
      await eventually(async () => (seen.some((event) => event.number === one.number && event.parts.includes('merge')) ? true : undefined));
      stop();
    });

    it('its becoming a draft', async () => {
      pull(one.number).draft = true;
      await pullEvent('converted_to_draft', one.number);
      expect(await ready(one.number)).toBe(false);
      expect(await later()).toBe(false);
      pull(one.number).draft = false;
      states.delays = NEVER;
      await pullEvent('ready_for_review', one.number);
      expect(await ready(one.number)).toBeNull();
    });

    it('a push to its base', async () => {
      await commit('main');
      expect(await ready(one.number)).toBeNull();
      fakePulls(fake).behind.set(one.key, 2);
      expect(await later()).toBe(false);
      fakePulls(fake).behind.delete(one.key);
    });

    it('its going into another base, of which nothing is heard', async () => {
      fake.pushBranch(REPO, 'next');
      pull(one.number).baseRef = 'next';
      await pullEvent('edited', one.number, { changes: { base: { ref: { from: 'main' } } } });
      expect(await ready(one.number)).toBeNull();
      expect(await later()).toBeNull();
      pull(one.number).baseRef = 'main';
    });
  });

  it('knows no better from what is heard of late', async () => {
    const { number, branch } = await openPull('Count who left');
    const before = await headOf(number);
    const now = await commit(branch);
    await checked(branch, now, { conclusion: 'failure' });
    await becomes(number, false);
    // Late enough to look before GitHub is asked.
    states.delays = [1_500, 1_500];
    // The first commit's checks passed, and it was pushed, a while ago.
    await webhook('check_run', { action: 'completed', check_run: { name: 'build', status: 'completed', conclusion: 'success', head_sha: before, pull_requests: [{ number, head: { ref: branch } }] } });
    expect(await ready(number)).toBeNull();
    await becomes(number, false);
    asked.mockClear();
    await pullEvent('synchronize', number, {}, before);
    expect(await ready(number)).toBeNull();
    await askedOf(number, 1);
    // The branch's own record has the old commit, GitHub's list the newest: it isn't ready by either.
    expect([null, false]).toContain(await ready(number));
    fake.setChecks(REPO, branch, []);
    await webhook('push', { ref: `refs/heads/${branch}`, after: now });
    await becomes(number, true);
  });

  it("isn't what GitHub said of another one from the same branch", async () => {
    const first = await openPull('Try again');
    // Closed without a word to Otterflo.
    pull(first.number).state = 'closed';
    const second = fake.addPull(REPO, { title: 'Try again, better', head: first.branch, author: 'otterflo-fake[bot]' });
    states.delays = NEVER;
    await pullEvent('opened', second.number);
    expect(await change(second.number)).toMatchObject({ chatId: first.chatId, ready: null });
    states.delays = SOON;
    await pullEvent('reopened', second.number);
    await becomes(second.number, true);
  });

  describe('right after a push', () => {
    it("waits until its checks can have started, whatever GitHub says", async () => {
      const { number, branch } = await openPull('Wait for the checks');
      states.checksStartMs = 2_000;
      states.delays = [20, 300, 2_500];
      await commit(branch);
      pull(number).updatedAt = new Date().toISOString();
      // GitHub calls it clean, for no check has started.
      expect(await askedOf(number, 1)).toBe(1);
      expect(await ready(number)).toBeNull();
      await becomes(number, true);
    });

    it('takes no word from its page while GitHub is about to be asked', async () => {
      const { number, branch } = await openPull('Look at once');
      Object.assign(states, { delays: NEVER, checksStartMs: 60_000 });
      const page = () => alex.agent.get(`/v1/plugins/repos/${api.id}/pull-requests/${number}`).expect(200);
      await commit(branch);
      // As if GitHub's clocks were behind: by them it changed long ago.
      pull(number).updatedAt = new Date(Date.now() - 3_600_000).toISOString();
      await page();
      expect(await ready(number)).toBeNull();
      await t.db.query(`UPDATE github_task_branches SET merge_state_at = merge_state_at - interval '1 minute' WHERE pr_number = $1`, [number]);
      const { PullGithubService } = await import('../src/pull-requests/services/pull-github.service.js');
      await t.app.get(PullGithubService).changed(REPO, number);
      await page();
      expect(await ready(number)).toBe(true);
    });
  });

  describe("the pull request's page", () => {
    it('makes it known, and tells the lists', async () => {
      states.delays = NEVER;
      const { number } = await openPull('Open me', { asked: false });
      const seen: Json[] = [];
      const stop = hub.subscribe(alex.userId, (event) => event.type === 'github.pull.updated' && seen.push(event.data));
      expect(await ready(number)).toBeNull();
      // Whoever opens it.
      await sam.agent.get(`/v1/plugins/repos/${api.id}/pull-requests/${number}`).expect(200);
      expect(await ready(number)).toBe(true);
      expect(await askedOf(number)).toBe(0);
      await eventually(async () => (seen.some((event) => event.number === number && event.parts.join() === 'merge') ? true : undefined), 5_000);
      stop();
    });

    it('takes it back when GitHub is working it out again, though nothing was heard of', async () => {
      const { number, key } = await openPull('Work it out');
      states.delays = NEVER;
      fake.mergeableStates.set(key, 'unknown');
      await alex.agent.get(`/v1/plugins/repos/${api.id}/pull-requests/${number}`).expect(200);
      expect(await ready(number)).toBeNull();
      fake.mergeableStates.delete(key);
    });
  });

  describe('one that someone looks at in the list', () => {
    /** As every pull request is that was open before Otterflo kept GitHub's answers. */
    const neverAsked = async (number: number) => {
      await looked();
      await t.db.query(`UPDATE github_task_branches SET merge_state = NULL, merge_state_sha = NULL, merge_state_at = NULL, pr_additions = NULL, pr_deletions = NULL, pr_files = NULL WHERE pr_number = $1`, [number]);
    };
    const minutesAgo = async (number: number, minutes: number) => {
      await looked();
      await t.db.query(`UPDATE github_task_branches SET merge_state_at = now() - $2::int * interval '1 minute' WHERE pr_number = $1`, [number, minutes]);
    };

    it('is asked about when nobody asked before: once for all who look, after their answers, and the folder hears', async () => {
      const { number, key } = await openPull('There all along');
      fake.sizes.set(key, { additions: 48, deletions: 12, changedFiles: 3 });
      await neverAsked(number);
      // At most one event in 2 seconds: what comes from here on is of the look alone.
      await pause(4_100);
      const seen = new Map([alex, sam, dana].map((person) => [person.userId, [] as Json[]]));
      const stops = [...seen].map(([userId, events]) => hub.subscribe(userId, (event) => event.type === 'github.pull.updated' && event.data.number === number && events.push(event.data)));
      const { begun, answer } = holding();
      // Nobody waits for GitHub.
      expect(await Promise.all([ready(number), ready(number, sam), ready(number), ready(number, sam)])).toEqual([null, null, null, null]);
      await begun;
      expect(await Promise.all([ready(number), ready(number, sam)])).toEqual([null, null]);
      answer();
      await becomes(number, true);
      expect(await askedOf(number)).toBe(1);
      // While the installation has calls to spare.
      expect(asked).toHaveBeenCalledWith(expect.anything(), REPO, number, { spare: true });
      await pause(2_100);
      const told = [{ workspaceId: ws, mountId: api.id, number, parts: ['merge'] }];
      expect([alex, sam, dana].map((person) => seen.get(person.userId))).toEqual([told, told, []]);
      for (const stop of stops) stop();
    });

    it("is asked about again while GitHub works it out, and after that not for ten minutes", async () => {
      const { number, key } = await openPull('Not known yet');
      await neverAsked(number);
      fake.mergeableStates.set(key, 'unknown');
      await ready(number);
      expect(await askedOf(number, 1 + SOON.length)).toBe(1 + SOON.length);
      await Promise.all([ready(number), ready(number, sam)]);
      await minutesAgo(number, 9);
      await ready(number);
      expect(await askedOf(number)).toBe(1 + SOON.length);
      await minutesAgo(number, 11);
      fake.mergeableStates.delete(key);
      expect(await ready(number)).toBeNull();
      await becomes(number, true);
      expect(await askedOf(number)).toBe(2 + SOON.length);
    });

    it('is asked about after a restart dropped what waited', async () => {
      const { number } = await openPull('Before the restart');
      const { other } = await secondServer();
      await other.changed(refOf(number));
      other.onModuleDestroy();
      await ready(number);
      expect(await askedOf(number)).toBe(0);
      await minutesAgo(number, 11);
      expect(await ready(number)).toBeNull();
      await becomes(number, true);
    });

    it("is asked about again an hour after GitHub's word, which holds until then: a webhook can get lost", async () => {
      const { number, branch } = await openPull('Nobody told');
      fake.setChecks(REPO, branch, [check({ conclusion: 'failure' })]);
      await minutesAgo(number, 59);
      expect(await ready(number)).toBe(true);
      expect(await askedOf(number)).toBe(0);
      await minutesAgo(number, 61);
      expect(await ready(number)).toBe(true);
      await becomes(number, false);
      expect(await askedOf(number)).toBe(1);
      fake.setChecks(REPO, branch, []);
    });

    it('is asked about ten minutes later when there is a newer commit that nobody told of', async () => {
      const { number, branch } = await openPull('Newer than the word');
      const { OpenPullsService } = await import('../src/pull-requests/services/open-pulls.service.js');
      const look = () => {
        t.app.get(OpenPullsService).changed(REPO);
        return ready(number);
      };
      await commit(branch, false);
      // As the branch's own row has it, the last word was a while ago.
      await t.db.query(`UPDATE github_task_branches SET updated_at = now() - interval '1 minute', merge_state_at = now() - interval '9 minutes' WHERE pr_number = $1`, [number]);
      expect(await look()).toBeNull();
      expect(await askedOf(number)).toBe(0);
      await minutesAgo(number, 11);
      expect(await look()).toBeNull();
      await becomes(number, true);
      expect(await askedOf(number)).toBe(1);
    });

    it("alone is asked about: none on the next page, no draft, nobody's own, and nothing for a look at what was merged", async () => {
      const [first, second, draft, merged] = [await openPull('Page one'), await openPull('Page two'), await openPull('Half done'), await openPull('In already')];
      fake.pushBranch(REPO, 'by-hand');
      const own = fake.addPull(REPO, { title: 'By hand', head: 'by-hand', author: 'drew-ellis' });
      // What GitHub tells of asks nothing here: only who looks does.
      states.delays = NEVER;
      pull(draft.number).draft = true;
      await pullEvent('converted_to_draft', draft.number);
      Object.assign(pull(merged.number), { state: 'closed', merged: true, mergedAt: new Date().toISOString() });
      await pullEvent('closed', merged.number);
      await pullEvent('opened', own.number);
      // The one changed last comes first.
      pull(second.number).updatedAt = new Date().toISOString();
      await pullEvent('edited', second.number);
      for (const { number } of [first, second, draft, merged]) await neverAsked(number);
      asked.mockClear();
      const listed = async (query: string) => {
        const { items } = (await sam.agent.get(`/v1/workspaces/${ws}/code-changes?${query}`).expect(200)).body as { items: Json[] };
        await looked();
        return items.map((item) => item.number as number);
      };
      expect(await listed('state=merged&limit=50')).toContain(merged.number);
      expect(asked).not.toHaveBeenCalled();
      expect(await listed('limit=1')).toEqual([second.number]);
      expect(asked.mock.calls.map(([, , number]) => number)).toEqual([second.number]);
      const all = await listed('limit=50');
      expect(all).toEqual(expect.arrayContaining([first.number, draft.number, own.number]));
      const numbers = asked.mock.calls.map(([, , number]) => number);
      expect(numbers).toContain(first.number);
      for (const number of [draft.number, own.number, merged.number]) expect(numbers).not.toContain(number);
      expect(new Set(numbers).size).toBe(numbers.length);
    });

    it('is asked about by one of two servers', async () => {
      const { number } = await openPull('Seen on both');
      const headSha = await headOf(number);
      asked.mockClear();
      const [{ id: branchId }] = (await t.db.query(`SELECT id FROM github_task_branches WHERE pr_number = $1`, [number])).rows as [Json];
      const { other, told } = await secondServer();
      const shown = [{ ...refOf(number), branchId, headSha }];
      for (let n = 1; n <= 5; n += 1) {
        await neverAsked(number);
        told.length = 0;
        asked.mockClear();
        await Promise.all([states.shown(shown), other.shown(shown), states.shown(shown), other.shown(shown)]);
        expect(await ready(number)).toBe(true);
        expect(await askedOf(number)).toBe(1);
        expect(told.length).toBeLessThanOrEqual(1);
      }
      other.onModuleDestroy();
    });
  });

  describe('two servers', () => {
    it('ask once: whoever heard the last thing', async () => {
      const { number } = await openPull('One of two');
      const { other, told } = await secondServer();
      states.delays = [2_000, 2_000];
      other.delays = [2_400];
      await pullEvent('labeled', number);
      await other.changed(refOf(number));
      // This one's time comes first, and it doesn't ask.
      await becomes(number, true);
      expect(await askedOf(number)).toBe(1);
      expect(told).toHaveLength(1);
      other.onModuleDestroy();
    });

    it('ask also when one hears of the push, and the other of its first check', async () => {
      const { number, branch } = await openPull('Between two');
      const { other } = await secondServer();
      states.delays = [2_000, 2_000];
      other.delays = [1_000, 1_000];
      await commit(branch);
      await other.changed(refOf(number), 'later');
      expect(await ready(number)).toBeNull();
      await becomes(number, true);
      await pause(2_100);
      expect(await askedOf(number)).toBe(1);
      other.onModuleDestroy();
    });

    it('keep no answer from before what the other heard', async () => {
      const { number, branch } = await openPull('While you were asking');
      const { other } = await secondServer();
      const { begun, answer } = holding();
      await pullEvent('labeled', number);
      // GitHub called it clean, and its answer is on the way.
      await begun;
      fake.setChecks(REPO, branch, [check({ conclusion: 'failure' })]);
      other.delays = NEVER;
      await other.changed(refOf(number));
      answer();
      await pause(100);
      expect(await ready(number)).toBeNull();
      other.delays = SOON;
      await other.changed(refOf(number));
      await becomes(number, false);
      other.onModuleDestroy();
    });
  });

  it('tells the people of the folder once GitHub said, and asks no more for that', async () => {
    const seen = new Map<string, Json[]>();
    const stops = [alex, sam, dana].map((person) => {
      const mine: Json[] = [];
      seen.set(person.userId, mine);
      return hub.subscribe(person.userId, (event) => event.type === 'github.pull.updated' && mine.push(event.data));
    });
    const { number, branch } = await openPull('Tell everyone');
    // At most one event in 2 seconds: what comes from here on is of this push alone.
    await pause(4_100);
    for (const mine of seen.values()) mine.length = 0;
    asked.mockClear();
    await commit(branch);
    await becomes(number, true);
    await pause(4_100);
    const { [alex.userId]: mine, [sam.userId]: theirs, [dana.userId]: others } = Object.fromEntries(seen) as Record<string, Json[]>;
    expect(mine).toEqual([
      { workspaceId: ws, mountId: api.id, number, parts: ['header', 'files', 'timeline', 'merge'] },
      { workspaceId: ws, mountId: api.id, number, parts: ['merge'] },
    ]);
    expect(theirs).toEqual(mine);
    expect(others).toEqual([]);
    expect(await askedOf(number)).toBe(1);
    for (const stop of stops) stop();
  });

  it('has its size from the same answer, for one whose work Otterflo has no picture of', async () => {
    const { number, key, branch } = await openPull('From a computer');
    for (const table of ['git_branch_snapshots', 'git_turn_changes']) await t.db.query(`DELETE FROM ${table} WHERE branch_id = (SELECT id FROM github_task_branches WHERE branch = $1)`, [branch]);
    expect((await change(number))!.changes).toBeNull();
    fake.sizes.set(key, { additions: 48, deletions: 12, changedFiles: 3 });
    fake.mergeableStates.set(key, 'unknown');
    await pullEvent('labeled', number);
    // Known before whether it merges is.
    await eventually(async () => ((await change(number))!.changes ? true : undefined));
    expect(await change(number)).toMatchObject({ ready: null, changes: { files: 3, added: 48, removed: 12 } });
    // Of a newer commit nobody said it, once GitHub isn't asked any more.
    await askedOf(number);
    fake.mergeableStates.delete(key);
    states.delays = NEVER;
    await commit(branch);
    expect(await change(number)).toMatchObject({ ready: null, changes: null });
  });

  describe('after a push to the base', () => {
    it('reads each pull request once for both questions: does it merge, and does it conflict', async () => {
      const { number, key } = await openPull('Both at once');
      const [row] = (await t.db.query(`SELECT watch, watch_conflict FROM github_task_branches WHERE pr_number = $1`, [number])).rows as Json[];
      expect(row).toEqual({ watch: true, watch_conflict: null });
      fake.mergeableStates.set(key, 'dirty');
      states.delays = AS_IN_LIFE;
      conflicts.delays = AS_IN_LIFE;
      await commit('main');
      await becomes(number, false);
      const conflict = () => t.db.query(`SELECT 1 FROM github_task_branches WHERE pr_number = $1 AND watch_conflict LIKE '%:%'`, [number]);
      await eventually(async () => ((await conflict()).rowCount ? true : undefined));
      expect(await askedOf(number)).toBe(1);
      fake.mergeableStates.delete(key);
    });

    it('asks about the 20 changed last, and knows nothing of the others any more', async () => {
      const [{ id: chatId, created_by: person }] = (await t.db.query(`SELECT id, created_by FROM chats WHERE workspace_id = $1 LIMIT 1`, [ws])).rows as [Json];
      for (let n = 1; n <= 25; n += 1) {
        const branch = `otterflo/chat-${String(n).padStart(8, '0')}-many`;
        const { sha } = fake.pushBranch(REPO, branch);
        const { number } = fake.addPull(REPO, { title: `Many ${n}`, head: branch, author: 'otterflo-fake[bot]' });
        const [chat] = (await t.db.query(`INSERT INTO chats (workspace_id, created_by, title) SELECT workspace_id, created_by, 'Many' FROM chats WHERE id = $1 RETURNING id`, [chatId])).rows as [Json];
        await t.db.query(
          `INSERT INTO github_task_branches (workspace_id, mount_id, chat_id, branch, base_branch, started_by, pr_number, pr_state, watch, head_sha, merge_state, merge_state_sha, merge_state_at, updated_at)
           VALUES ($1, $2, $3, $4, 'main', $5, $6, 'open', true, $7, 'clean', $7, now(), now() + $8::int * interval '1 minute')`,
          [ws, api.id, chat.id, branch, person, number, sha, n],
        );
      }
      const many = async () => (await t.db.query(`SELECT count(*) FILTER (WHERE merge_state = 'clean')::int AS known, count(*)::int AS "all" FROM github_task_branches WHERE branch LIKE 'otterflo/chat-%-many'`)).rows[0] as Json;
      expect(await many()).toEqual({ known: 25, all: 25 });
      asked.mockClear();
      states.delays = AS_IN_LIFE;
      conflicts.delays = AS_IN_LIFE;
      await commit('main');
      expect(await many()).toEqual({ known: 0, all: 25 });
      await eventually(async () => ((await many()).known === 20 ? true : undefined), 20_000);
      await pause(300);
      expect(await many()).toEqual({ known: 20, all: 25 });
      // Whether one conflicts is asked of the same ones, so of GitHub once.
      expect(asked).toHaveBeenCalledTimes(20);
      const oldest = (await t.db.query(`SELECT merge_state FROM github_task_branches WHERE branch LIKE 'otterflo/chat-%-many' ORDER BY updated_at LIMIT 5`)).rows as Json[];
      expect(oldest.map((row) => row.merge_state)).toEqual([null, null, null, null, null]);
      expect(new Set(asked.mock.calls.map(([, , number]) => number)).size).toBe(asked.mock.calls.length);
      await t.db.query(`DELETE FROM github_task_branches WHERE branch LIKE 'otterflo/chat-%-many'`);
    });
  });

  it("merges only the commit that was looked at, however ready the list calls it", async () => {
    const { number, branch } = await openPull('Merge me');
    const seen = await headOf(number);
    await commit(branch, false);
    // Nobody told Otterflo, and the list is from a moment ago.
    expect(await ready(number)).toBe(true);
    const merge = (sha: string) => alex.agent.post(`/v1/plugins/repos/${api.id}/pull-requests/${number}/merge`).send({ method: 'squash', sha });
    expect((await merge(seen).expect(409)).body.error).toMatchObject({ code: 'head_moved' });
    expect(pull(number).merged).toBe(false);
  });
});
