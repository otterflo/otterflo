// Agents a run starts, end to end (contracts/agent-swarms.md, "Building it", SW12). A fake runner plays
// the server runner over HTTP and Redis (test/setup/fake-runner.ts): it claims runs from the queue,
// reads their contexts, writes their events, calls turn-ended and parks; scripted agents play the ACP
// adapters, calling Otterflo's MCP tools with their runs' tokens. Leads on a task and in a chat start
// agents with `start_helpers`, park while they work and wake with what they brought back; a task
// lead's agents combine on its branch with the fake GitHub and leave in its one pull request; a
// private chat's start always asks; stops cascade; the sweep finds a lost wake; a runner restart
// loses no waiting lead; a local agent signed in with OAuth runs a swarm of its own; decision cards
// round-trip; In flight shows it all; and spend nests. No model, no sandbox, no paid call.
const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import { FakeRunner, type Json, lostMessage, type ToolResult, type Turn } from './setup/fake-runner.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { E2E_REDIS_URL, WEB_ORIGIN } from './setup/test-env.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;

const WEBHOOK_SECRET = 'e2e-github-webhook-secret';
// Its own installation: an installation links to one workspace in the whole e2e database.
const INSTALLATION = String(600_000 + Math.floor(Math.random() * 100_000));
const REPO = 'acme/web';
const REPO_PATH = '/Engineering/web';
const ZEROS = '0'.repeat(40);
const API = 'http://api.otterflo.test';
const REDIRECT = 'http://127.0.0.1:52981/callback';
const GOING = ['pending', 'queued', 'working', 'needs_person'];

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const nextUrl = (res: request.Response): URL | null => {
  const location = res.headers.location ?? res.body?.url ?? res.body?.redirect_uri;
  return location ? new URL(location, WEB_ORIGIN) : null;
};
const textOf = (result: ToolResult) => result.content[0]?.text ?? '';

describe('agents a run starts, end to end (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let ws: string;
  let engineering: Json;
  let sales: Json;
  let finance: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;
  let runner: FakeRunner;
  let mountId: string;
  let delivery = 0;
  const clients: Client[] = [];

  /** Waits for `check`, failing at once with what went wrong in a run the fake runner held. */
  const until = <T>(check: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> =>
    eventually(async () => {
      if (runner.errors.length) throw new Error(runner.errors.join('\n'));
      return check();
    }, timeoutMs);
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const runIs = (runId: string, status: string) =>
    until(async () => {
      const found = await run(runId);
      return found.status === status ? found : undefined;
    });
  const ended = (runId: string) =>
    until(async () => {
      const found = await run(runId);
      return found.finishedAt ? found : undefined;
    });
  const storedEvents = async (runId: string): Promise<Array<{ seq: number; type: string; data: Json }>> =>
    (await t.db.query(`SELECT "seq", "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const eventsOf = async (runId: string, type: string) => (await storedEvents(runId)).filter((event) => event.type === type);
  /** The run's `nth` event of `type` (0: its first), once it is stored. */
  const eventOf = (runId: string, type: string, nth = 0) => until(async () => (await eventsOf(runId, type))[nth]);
  const helpersOf = async (leadId: string) => (await alex.agent.get(`/v1/runs/${leadId}/helpers`).expect(200)).body as Json;
  const task = async (taskId: string) => (await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body as Json;
  const taskIs = (taskId: string, status: string) => until(async () => ((await task(taskId)).status === status ? true : undefined));
  const newTask = async (title: string, teamId: string = engineering.id) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId, title }).expect(201)).body.id as string;
  const startTask = async (taskId: string, agent = 'otterflo') => (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent }).expect(201)).body.id as string;
  const newChat = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const post = async (chatId: string, content: string, agent?: string) =>
    (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, ...(agent ? { agent: { id: agent } } : {}) }).expect(201)).body as Json;
  const pending = async (person: Person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  const cardOf = (runId: string, tool: string) => until(async () => (await pending()).find((card) => card.runId === runId && card.tool === tool));
  const answer = (approvalId: string, body: Json, status = 200) => alex.agent.post(`/v1/approvals/${approvalId}`).send(body).expect(status);
  const allow = (tool: string) => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule: 'allowed', personal: true }).expect(200);
  const forget = (tool: string) => alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${tool}?personal=true`);
  /** A start runs by default (Auto, contracts/agent-runs.md, "Run modes"): the tests of its card set it to Ask first. */
  const askFirst = (tool: string) => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule: 'ask', personal: true }).expect(200);
  const inFlight = async () => (await alex.agent.get(`/v1/workspaces/${ws}/in-flight`).expect(200)).body as Json;
  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  /** A run's ledger row, in cents (contracts/spend.md, "Runs that start runs"). */
  const ledger = async (runId: string) =>
    (
      await t.db.query(
        `SELECT "limit_cents", "borrowed_cents"::float AS "borrowed", "held_cents"::float AS "held", "spent_cents"::float AS "spent",
           "reserved_cents"::float AS "reserved", "helpers_spent_cents"::float AS "helpers_spent", "settled_at"
         FROM "run_spend" WHERE "run_id" = $1`,
        [runId],
      )
    ).rows[0] as Json;
  /** The runner's git worktree made the run's branch with its first change in the repo. */
  const branchMade = async (runId: string, branch: string) => {
    const made = await internal('POST', `/internal/runs/${runId}/github/branches`, { mountId, branch });
    if (made.status !== 200) throw new Error(`branch: ${made.status} ${JSON.stringify(made.body)}`);
    return made.body;
  };
  /** A push through the runner's git proxy: the branch moves on GitHub (the fake), and the proxy reports it. */
  const pushed = async (runId: string, branch: string, files: Record<string, string>) => {
    const before = fake.repos.get(REPO)!.branches.get(branch)?.sha ?? ZEROS;
    const after = fake.pushBranch(REPO, branch, { files }).sha;
    const report = await internal('POST', `/internal/runs/${runId}/github/pushes`, { mountId, branch, before, after, commits: 1, forced: false });
    if (report.status !== 204) throw new Error(`push: ${report.status} ${JSON.stringify(report.body)}`);
    return after;
  };
  const webhook = (event: string, payload: Json) => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(INSTALLATION) }, repository: { full_name: REPO }, ...payload }));
    delivery += 1;
    return t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `swarms-${INSTALLATION}-${delivery}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'));
  };
  /** The step of a run's tool call is stored, so what the call used counts (a model's next turn comes seconds later). */
  const stepStored = (runId: string, tool: string) =>
    until(async () => ((await storedEvents(runId)).some((event) => event.type === 'step.finished') && (await eventsOf(runId, 'step.started')).some((event) => event.data.tool?.name === tool) ? true : undefined));
  const connect = async (url: string, token: string, name: string) => {
    const client = new Client({ name, version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const callJson = async (client: Client, name: string, args: Json = {}) => {
    const result = (await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as ToolResult;
    if (result.isError) throw new Error(`${name}: ${textOf(result)}`);
    return JSON.parse(textOf(result)) as Json;
  };
  /** The consent page's sign-in for a local agent, as it and its person do it, up to its tokens (contracts/agents-anywhere.md). */
  const signIn = async (who: Person, clientId: string, device: string) => {
    const address = `${API}/mcp/w/${ws}`;
    const { verifier, challenge } = pkce();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: randomUUID(),
      resource: address,
      scope: 'workspace',
    });
    const oauthQuery = nextUrl(await who.agent.get(`/api/auth/oauth2/authorize?${params}`))!.search.slice(1);
    const prepared = await who.agent.post('/v1/agent-connections/consent').send({ oauthQuery, device }).expect(200);
    let url = nextUrl(await who.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
    if (url?.pathname === '/authorize') url = nextUrl(await who.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
    const tokens = await request(t.url)
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ grant_type: 'authorization_code', code: url!.searchParams.get('code')!, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: address })
      .expect(200);
    return { token: tokens.body.access_token as string, connectionId: prepared.body.connectionId as string };
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'saffron' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: sam.userId }).expect(204);
    // Sam is on Sales, Dana on Finance; only Alex, the owner, opens Engineering.
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: dana.userId }).expect(204);
    // Alex's runs write files without asking; starting agents asks unless a test allows it.
    await allow('write_file');

    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, REPO, { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    mountId = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: REPO, path: REPO_PATH }).expect(201)).body.id;

    // One server runner that can run the built-in agent and OpenCode, as far as the API can tell.
    runner = new FakeRunner({ url: t.url, redisUrl: E2E_REDIS_URL, serviceToken: AGENTS_TOKEN, consumer: `runner-swarms-${randomUUID().slice(0, 8)}`, agents: ['opencode'] });
    await runner.start({ fresh: true });
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await runner?.close();
    await t?.close();
  });

  // --- a lead on a task -------------------------------------------------------------------------

  let pricingTask: string;
  let pricingLead: string;
  let pricingBranch: string;
  let pricingHelpers: Json[];

  it("runs a task lead's agents on its pushed branch while it waits holding nothing, and opens one pull request that lists them", async () => {
    pricingTask = await newTask('Rebuild the pricing page');
    pricingBranch = `otterflo/${pricingTask}-rebuild-the-pricing-page`;
    const started = deferred<Json>();
    const contexts = new Map<string, Json>();
    let leadToken = '';
    let merged: Json[] = [];

    runner.onTask(pricingTask, async (turn) => {
      contexts.set(`lead:${turn.number}`, turn.context);
      if (turn.number === 1) {
        leadToken = turn.context.mcp.token;
        await turn.spend(35);
        await branchMade(turn.runId, pricingBranch);
        await pushed(turn.runId, pricingBranch, { 'src/pricing/page.tsx': 'export const PricingPage = () => null;\n' });
        started.resolve(
          await turn.json('start_helpers', {
            helpers: [
              { title: 'Pricing table component', instructions: 'Build the pricing table. [pricing-table]', scope: { write: [`${REPO_PATH}/src/pricing/table`] } },
              { title: 'Plan comparison copy', instructions: 'Write the plan comparison copy. [plan-copy]', scope: { write: [`${REPO_PATH}/src/copy`] } },
            ],
          }),
        );
        expect(await turn.json('wait_for_helpers')).toMatchObject({ status: 'yield' });
        return;
      }
      // Woken with what they brought back: it fetches their branches, merges them into its own, and pushes once.
      const { helpers } = await turn.json('list_helpers');
      merged = [];
      for (const helper of helpers as Json[]) merged.push(await turn.json('get_helper_result', { helper: helper.helper }));
      await turn.spend(30);
      await pushed(turn.runId, pricingBranch, { 'src/pricing/table/PricingTable.tsx': '// the table\n', 'src/copy/plans.md': '# Plans\n' });
      await turn.say('Merged the pricing table and the plan copy into the pricing page.');
      return { summary: 'Rebuilt the pricing page, with the table and the copy merged in.' };
    });
    const helperScript = (piece: string, file: string, cents: number) => async (turn: Turn) => {
      contexts.set(`helper:${piece}`, turn.context);
      await turn.spend(cents);
      const repo = turn.context.repos[0] as Json;
      await branchMade(turn.runId, repo.branch);
      await pushed(turn.runId, repo.branch, { [file]: `// ${piece}\n` });
      await turn.wait('pricing');
      await turn.say(`Built ${piece}.`);
      return { summary: `Built ${piece} on ${repo.branch}.` };
    };
    runner.onInstruction('[pricing-table]', helperScript('the pricing table', 'src/pricing/table/PricingTable.tsx', 40));
    runner.onInstruction('[plan-copy]', helperScript('the plan copy', 'src/copy/plans.md', 20));

    await askFirst('start_helpers');
    pricingLead = await startTask(pricingTask, 'opencode');
    // start_helpers on Ask: its card shows what the call would start, out of the lead's pool.
    const card = await cardOf(pricingLead, 'start_helpers');
    expect(card).toMatchObject({
      title: 'Start 2 subagents?',
      start: {
        helpers: [
          {
            title: 'Pricing table component',
            agent: { id: 'opencode' },
            team: 'Engineering',
            combine: 'lead_branch',
            scope: { write: [`${REPO_PATH}/src/pricing/table`], shared: [] },
            slice: { maxCostCents: 150, maxMinutes: 12 },
          },
          { title: 'Plan comparison copy', combine: 'lead_branch', slice: { maxCostCents: 150, maxMinutes: 12 } },
        ],
        pool: { maxCostCents: 500, maxMinutes: 30 },
        privateContext: null,
        words: expect.stringMatching(/^Start 2 subagents\? Up to \$3\.00 and 24 minutes/),
      },
    });
    // The answer reads its agents' states as it is made: with no runner free to take them yet, both are queued.
    runner.pause();
    try {
      await answer(card.id, { decision: 'allow_once' });
      pricingHelpers = (await started.promise).started as Json[];
    } finally {
      runner.resume();
    }
    expect(pricingHelpers.map((helper) => [helper.state, helper.combine])).toEqual([
      ['queued', 'lead_branch'],
      ['queued', 'lead_branch'],
    ]);

    // Its turn ended with its agents at work: it parks, holding nothing.
    const waiting = await runIs(pricingLead, 'waiting_helpers');
    expect(waiting.helpersWait).toMatchObject({ until: 'all', helpers: pricingHelpers.map((helper) => helper.helper) });
    expect((await eventOf(pricingLead, 'run.parked')).data).toMatchObject({ turn: 1, usage: { costCents: 35 } });
    expect(runner.answers.find((entry) => entry.runId === pricingLead)?.answer).toEqual({ next: 'park' });
    expect(runner.controls.some((control) => control.runId === pricingLead && control.type === 'yield')).toBe(true);
    expect(runner.holding()).not.toContain(pricingLead);
    // Its 35 cents are charged and the 65 it borrowed and didn't spend went back; its agents' slices are reserved.
    expect(await ledger(pricingLead)).toMatchObject({ spent: 35, held: 0, reserved: 300 });
    // Its token works again only once it is woken.
    const refused = await fetch(`${t.url}/internal/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${leadToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(refused.status).toBe(401);
    // Still going: on its task, and in the person's runs that are active.
    expect((await task(pricingTask)).running?.runId).toBe(pricingLead);
    const active = (await alex.agent.get(`/v1/workspaces/${ws}/runs?status=active&startedBy=me`).expect(200)).body as Json[];
    expect(active.find((row) => row.id === pricingLead)).toMatchObject({ status: 'waiting_helpers' });

    // Each agent starts from the lead's branch as pushed, held to its scope inside the repo, on its own slice.
    const tableContext = await until(async () => contexts.get('helper:the pricing table'));
    expect(tableContext.repos[0]).toMatchObject({ mountId, baseBranch: pricingBranch, writePaths: ['src/pricing/table'] });
    expect(tableContext.swarm).toMatchObject({ role: 'helper', depth: 1, canStartHelpers: false, helper: { leadAgent: 'OpenCode', combine: 'lead_branch' } });
    expect(tableContext.instruction).toContain(`You are a helper of OpenCode for Alex Morgan. You may change only ${REPO_PATH}/src/pricing/table.`);
    const [table, copy] = pricingHelpers;
    expect(await ledger(table!.run.id)).toMatchObject({ limit_cents: 150 });
    await until(async () => ((await helpersOf(pricingLead)).helpers.every((helper: Json) => helper.state === 'working') ? true : undefined));

    // In flight: the lead with its agents at work.
    const row = (await inFlight()).leads.find((entry: Json) => entry.lead?.id === pricingLead);
    expect(row).toMatchObject({
      lead: { id: pricingLead, title: 'Rebuild the pricing page', status: 'waiting_helpers' },
      agent: { id: 'opencode', name: 'OpenCode' },
      helpers: [
        { helper: table!.helper, state: 'working' },
        { helper: copy!.helper, state: 'working' },
      ],
    });

    // They finish: the lead wakes with their branches, merges them, pushes once and finishes.
    runner.open('pricing');
    expect((await eventOf(pricingLead, 'run.woken')).data).toMatchObject({ reason: 'helpers', turn: 2 });
    const done = await ended(pricingLead);
    expect(done).toMatchObject({ status: 'finished', summary: 'Rebuilt the pricing page, with the table and the copy merged in.' });
    const woken = contexts.get('lead:2')!;
    expect(woken.swarm.wake.text).toContain('Built the pricing table on');
    expect(woken.history.at(-1)).toMatchObject({ role: 'assistant' });
    // What its own work may still spend: $5.00 less its 35 cents and its agents' 60.
    expect(woken.budget).toMatchObject({ maxCostCents: 405 });
    expect(merged.map((result) => [result.status, result.branches.map((branch: Json) => [branch.branch, branch.pushed])])).toEqual([
      ['finished', [[`otterflo/${table!.helper}-pricing-table-component`, true]]],
      ['finished', [[`otterflo/${copy!.helper}-plan-comparison-copy`, true]]],
    ]);
    expect(merged.every((result) => result.pullRequests.length === 0)).toBe(true);

    // One pull request, at the lead's end: its body lists the agents, and none opened for them.
    const pull = await until(async () => fake.pulls.find((one) => one.headRef === pricingBranch));
    expect(pull).toMatchObject({ baseRef: 'main', title: `${pricingTask} Rebuild the pricing page` });
    expect(pull.body).toContain(
      [
        'Subagents OpenCode started for this task:',
        `- ${table!.helper} Pricing table component: OpenCode on otterflo/${table!.helper}-pricing-table-component`,
        `- ${copy!.helper} Plan comparison copy: OpenCode on otterflo/${copy!.helper}-plan-comparison-copy`,
      ].join('\n'),
    );
    expect(fake.pulls.filter((one) => one.headRef.startsWith(`otterflo/${table!.helper}-`) || one.headRef.startsWith(`otterflo/${copy!.helper}-`))).toEqual([]);
    for (const helper of [table!, copy!]) await taskIs(helper.helper, 'in_review');

    // Spend nests: each agent charged its own run, and the lead's tree rolls up in Usage.
    await until(async () => ((await ledger(pricingLead)).settled_at ? true : undefined));
    expect(await ledger(pricingLead)).toMatchObject({ spent: 65, held: 0, reserved: 0, helpers_spent: 60 });
    expect((await run(pricingLead)).swarm).toMatchObject({ spentCents: 60, reservedCents: 0, counts: { finished: 2 } });
    const usage = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
    expect((usage.topRuns as Json[]).find((entry) => entry.runId === pricingLead)).toMatchObject({ costCents: 65, helpers: 2, treeCostCents: 125 });
  });

  // --- a lead in a chat -------------------------------------------------------------------------

  it('wakes a chat lead with a message while its agents work, gives an agent its message at its turn\'s end, and Keep all takes their work', async () => {
    await allow('start_helpers');
    const chatId = await newChat('Spring launch');
    const asked = deferred<Json>();
    const followUps: string[] = [];
    runner.onChat(chatId, async (turn) => {
      if (turn.number === 1) {
        await turn.json('start_helpers', {
          helpers: [
            { title: 'Launch emails', instructions: 'Write the launch emails. [launch-emails]', team: 'Engineering', scope: { write: ['/Engineering/launch/emails'] } },
            { title: 'Launch page', instructions: 'Write the launch page. [launch-page]', team: 'Engineering', scope: { write: ['/Engineering/launch/page'] } },
          ],
        });
        await turn.json('wait_for_helpers');
        return;
      }
      const { helpers } = await turn.json('list_helpers');
      if ((helpers as Json[]).some((helper) => GOING.includes(helper.state))) {
        // Its person asked how it goes: it tells the emails' agent something for when its turn ends.
        const emails = (helpers as Json[]).find((helper) => helper.task.title === 'Launch emails')!;
        const told = await turn.json('message_helper', { helper: emails.helper, text: 'Keep the emails short.' });
        asked.resolve({ prompt: turn.prompt, states: (helpers as Json[]).map((helper) => helper.state), told });
        await turn.say('Both agents are still working: the emails and the page.');
        return;
      }
      const notes: string[] = [];
      for (const helper of helpers as Json[]) notes.push((await turn.json('get_helper_result', { helper: helper.helper })).summary);
      await turn.json('write_file', { path: '/Engineering/launch/plan.md', content: `# Spring launch\n\n${notes.map((note) => `- ${note}`).join('\n')}\n` });
      await turn.say('The emails and the page are ready; the plan is in /Engineering/launch/plan.md.');
      return { changedFiles: ['/Engineering/launch/plan.md'] };
    });
    const draft = (folder: string) => async (turn: Turn) => {
      const path = `${folder}/draft.md`;
      if (turn.number > 1) {
        // Its lead's message, as its next prompt.
        followUps.push(turn.prompt);
        await turn.json('write_file', { path, content: '# Draft\n\nShort.\n' });
        return { summary: `Wrote ${path}, short.`, changedFiles: [path] };
      }
      await turn.json('write_file', { path, content: '# Draft\n' });
      await turn.wait('launch');
      return { summary: `Wrote ${path}.`, changedFiles: [path] };
    };
    runner.onInstruction('[launch-emails]', draft('/Engineering/launch/emails'));
    runner.onInstruction('[launch-page]', draft('/Engineering/launch/page'));

    const leadId = (await post(chatId, 'Run the spring launch with two agents.', 'otterflo')).runId as string;
    await runIs(leadId, 'waiting_helpers');
    const helpers = (await helpersOf(leadId)).helpers as Json[];
    // A chat lead's agents are in the team it named, each opening its own pull request when it has one.
    expect(helpers.map((helper) => [helper.task.team, helper.combine])).toEqual([
      ['Engineering', 'pull_requests'],
      ['Engineering', 'pull_requests'],
    ]);
    expect((await run(helpers[0]!.run.id)).helper.lead).toEqual({ runId: leadId, connectionId: null, agent: { id: 'otterflo', name: 'Otterflo' }, kind: 'chat', taskId: null });

    // A message in its chat wakes it with the message; it answers and waits again.
    const message = (await post(chatId, 'How is it going?')).runId;
    expect(message).toBe(leadId);
    const progress = await asked.promise;
    expect(progress.prompt).toContain('Alex Morgan sent a message while you waited:\n\nHow is it going?');
    expect(progress.states.every((state: string) => GOING.includes(state))).toBe(true);
    expect(progress.told).toEqual({ delivered: 'queued', helper: helpers[0]!.helper });
    expect((await eventOf(leadId, 'run.woken')).data).toMatchObject({ reason: 'message', turn: 2 });
    await eventOf(leadId, 'run.waiting_helpers', 1);
    const said = await until(async () =>
      ((await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((entry) => entry.content === 'Both agents are still working: the emails and the page.'),
    );
    expect(said).toMatchObject({ role: 'assistant', runId: leadId });

    // The emails' agent hears its lead at its turn's end, as its next prompt, before its run would finish.
    runner.open('launch');
    const emailsRun = helpers[0]!.run.id as string;
    expect(await ended(emailsRun)).toMatchObject({ status: 'finished', summary: 'Wrote /Engineering/launch/emails/draft.md, short.' });
    expect((await eventOf(emailsRun, 'run.follow_up')).data).toEqual({ from: { runId: leadId, agent: { id: 'otterflo', name: 'Otterflo' } }, text: 'Keep the emails short.', mode: 'queue' });
    expect(runner.answers.filter((entry) => entry.runId === emailsRun).map((entry) => entry.answer)).toEqual([
      { next: 'prompt', text: 'Otterflo (lead) says:\n\nKeep the emails short.' },
      { next: 'finish' },
    ]);
    expect(followUps).toEqual(['Otterflo (lead) says:\n\nKeep the emails short.']);
    // Their ends wake it with what they wrote; it writes the plan from them and finishes.
    expect((await eventOf(leadId, 'run.woken', 1)).data).toMatchObject({ reason: 'helpers', turn: 3 });
    expect(await ended(leadId)).toMatchObject({ status: 'finished', changedFiles: ['/Engineering/launch/plan.md'] });
    for (const helper of helpers) expect(await ended(helper.run.id)).toMatchObject({ status: 'finished', changedFiles: [expect.stringMatching(/^\/Engineering\/launch\/(emails|page)\/draft\.md$/)] });

    // Keep all: every file the lead and its agents changed, and their tasks are done. Their person
    // can press it the moment they ended, before the run-ended hooks counted their changes: here
    // none were counted yet.
    await t.db.query(`UPDATE "runs" SET "file_changes" = NULL WHERE "id" = ANY($1::uuid[])`, [[leadId, ...helpers.map((helper) => helper.run.id as string)]]);
    const kept = (await alex.agent.post(`/v1/runs/${leadId}/review-all`).send({ decision: 'keep' }).expect(200)).body as Json;
    expect((kept.files as Json[]).map((file) => file.path).sort()).toEqual(['/Engineering/launch/emails/draft.md', '/Engineering/launch/page/draft.md', '/Engineering/launch/plan.md']);
    expect(kept.tasks).toEqual(helpers.map((helper) => ({ id: helper.helper, status: 'done' })));
  });

  it("always asks before a private chat's lead starts agents in a team that couldn't open what the chat used, and tells the lead a no", async () => {
    // Alex allows start_helpers for their runs (the test before): a private context asks anyway.
    const chatId = await newChat('Q4 numbers');
    const refused = deferred<ToolResult>();
    runner.onChat(chatId, async (turn) => {
      if (turn.number === 1) {
        await turn.call('read_file', { path: '/Finance/q4.md' });
        await stepStored(turn.runId, 'read_file');
        await turn.say('Finance has the Q4 numbers.');
        refused.resolve(
          await turn.call('start_helpers', { helpers: [{ title: 'Pipeline review', instructions: 'Review the Q4 pipeline. [q4-pipeline]', team: 'Sales', scope: { write: ['/Sales/q4'] } }] }),
        );
        // Everyone who will see an Engineering task can open what the chat used: that start follows its rule, and asks nobody.
        await turn.json('start_helpers', { helpers: [{ title: 'Q4 forecast', instructions: 'Forecast Q4. [q4-forecast]', team: 'Engineering', scope: { write: ['/Engineering/q4-forecast'] } }] });
        await turn.json('wait_for_helpers');
        return;
      }
      return { summary: 'The forecast is in /Engineering/q4-forecast.' };
    });
    runner.onInstruction('[q4-forecast]', async () => ({ summary: 'Wrote the forecast.' }));

    const tasksBefore = ((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).length;
    const leadId = (await post(chatId, 'Plan the Q4 push from the numbers.', 'otterflo')).runId as string;
    const card = await cardOf(leadId, 'start_helpers');
    // What it read, and what its workspace map showed (contracts/chat-sharing.md, "The workspace map"): Sam can open neither.
    // The card names what it read, and says it only listed the other.
    const context = card.start.privateContext as Json;
    expect([...context.used].sort()).toEqual(['/Engineering', '/Finance']);
    expect(context).toMatchObject({ team: 'Sales' });
    expect(context.text).toBe(
      "This chat used /Finance, which some of Sales can't open, and listed the workspace's folders, including others they can't open. Everyone on Sales will see this task and what the subagent does on it.",
    );
    expect(card.details).toBe(card.start.privateContext.text);
    await answer(card.id, { decision: 'deny', message: 'Keep the Finance numbers out of Sales.' });
    const no = await refused.promise;
    expect(no.isError).toBe(true);
    expect(textOf(no)).toBe("The person you work for said no to start_helpers: Keep the Finance numbers out of Sales. Don't try it again; carry on without it.");

    expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'The forecast is in /Engineering/q4-forecast.' });
    expect((await eventOf(leadId, 'run.waiting_helpers')).data).toMatchObject({ turn: 1 });
    const helpers = (await helpersOf(leadId)).helpers as Json[];
    expect(helpers.map((helper) => [helper.task.team, helper.state])).toEqual([['Engineering', 'finished']]);
    // Nothing started in Sales, and the Engineering start never asked.
    const tasks = (await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[];
    expect(tasks.length).toBe(tasksBefore + 1);
    expect((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=all`).expect(200)).body.filter((one: Json) => one.runId === leadId)).toHaveLength(1);
  });

  it("asks before a private chat's lead messages an agent at work in a team that couldn't open what the chat used, and the agent hears nothing on a no", async () => {
    // Alex allows start_helpers for their runs, and message_helper is Allowed by default: a private context asks anyway.
    const chatId = await newChat('Q4 pipeline');
    const told = deferred<{ started: Json; told: ToolResult }>();
    runner.onChat(chatId, async (turn) => {
      if (turn.number === 1) {
        await turn.call('read_file', { path: '/Finance/q4.md' });
        await stepStored(turn.runId, 'read_file');
        const started = await turn.json('start_helpers', {
          helpers: [{ title: 'Pipeline check', instructions: 'Check the Q4 pipeline. [q4-pipeline-check]', team: 'Sales', scope: { write: ['/Sales/q4-check'] } }],
        });
        // What it read in /Finance, sent on to the agent in Sales after its start.
        const result = await turn.call('message_helper', { helper: started.started[0].helper, text: 'Finance says Q4 is up 12%: check the pipeline against that.' });
        told.resolve({ started, told: result });
        await turn.json('wait_for_helpers');
        return;
      }
      return { summary: 'The pipeline is checked.' };
    });
    runner.onInstruction('[q4-pipeline-check]', async (turn) => {
      await turn.wait('q4-pipeline-check');
      return { summary: 'Checked.' };
    });

    const leadId = (await post(chatId, 'Check the Q4 pipeline with Sales.', 'otterflo')).runId as string;
    const start = await cardOf(leadId, 'start_helpers');
    expect(start.start.privateContext).toMatchObject({ team: 'Sales', used: expect.arrayContaining(['/Finance']) });
    await answer(start.id, { decision: 'allow_once' });

    // The message shares the chat's context with Sales, as the task did: it always asks, saying what and to whom.
    const card = await cardOf(leadId, 'message_helper');
    const helper = card.input.helper as string;
    const used = card.start.privateContext.used as string[];
    expect(card).toMatchObject({ title: `Send ${helper} a message?`, input: { text: 'Finance says Q4 is up 12%: check the pipeline against that.' } });
    expect(used).toEqual(expect.arrayContaining(['/Finance']));
    expect(card.details).toBe(
      "This chat used /Finance, which some of Sales can't open, and listed the workspace's folders, including others they can't open. Everyone on Sales will see this message and what the subagent does with it.",
    );
    expect(card.start.privateContext).toMatchObject({ team: 'Sales', text: card.details });
    // A no keeps it from the agent.
    await answer(card.id, { decision: 'deny', message: 'Keep the Finance numbers out of Sales.' });
    const { started, told: result } = await told.promise;
    runner.open('q4-pipeline-check');
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("The person you work for said no to message_helper: Keep the Finance numbers out of Sales. Don't try it again; carry on without it.");

    // Nothing reached the agent, its next prompt or its session.
    const helperRun = started.started[0].run.id as string;
    expect(started.started[0].helper).toBe(helper);
    const queued = await t.db.query(`SELECT count(*)::int AS "count" FROM "swarm_messages" m JOIN "swarm_helpers" h ON h."id" = m."helper_id" WHERE h."task_id" = $1`, [helper]);
    expect(queued.rows[0].count).toBe(0);
    expect(await ended(helperRun)).toMatchObject({ status: 'finished', summary: 'Checked.' });
    expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'The pipeline is checked.' });
    expect(await eventsOf(helperRun, 'run.follow_up')).toEqual([]);
  });

  // --- stopping ---------------------------------------------------------------------------------

  it('stops a lead and the agents it started: the working one through its runner, the pending one before it starts', async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    try {
      const taskId = await newTask('Spring sale');
      const started = deferred<Json>();
      runner.onTask(taskId, async (turn) => {
        started.resolve(
          await turn.json('start_helpers', {
            helpers: [
              { title: 'Sale banner', instructions: 'Draw the sale banner. [sale-banner]', scope: { write: ['/Engineering/sale/banner'] } },
              { title: 'Sale emails', instructions: 'Write the sale emails. [sale-emails]', scope: { write: ['/Engineering/sale/emails'] } },
            ],
          }),
        );
        await turn.wait('never');
      });
      runner.onInstruction('[sale-banner]', async (turn) => {
        await turn.wait('never');
      });
      runner.onInstruction('[sale-emails]', async () => ({ summary: 'It never starts.' }));
      const leadId = await startTask(taskId);
      const answer1 = await started.promise;
      expect(answer1.started.map((helper: Json) => helper.state)).toEqual(['queued', 'pending']);
      const banner = answer1.started[0].run.id as string;
      await runIs(banner, 'running');
      await runIs(leadId, 'running');

      expect((await alex.agent.post(`/v1/runs/${leadId}/stop`).expect(202)).body).toEqual({ helpersStopping: 2 });
      // The stop reaches the runner for each run it holds, and it ends them.
      expect(await ended(leadId)).toMatchObject({ status: 'stopped' });
      expect(await ended(banner)).toMatchObject({ status: 'stopped' });
      const stops = runner.controls.filter((control) => control.type === 'stop').map((control) => control.runId);
      expect(stops).toEqual(expect.arrayContaining([leadId, banner]));
      expect((await eventOf(banner, 'run.stopped')).data).toMatchObject({ reason: 'lead_stopped', by: { name: 'Alex Morgan' } });
      const list = (await helpersOf(leadId)).helpers as Json[];
      expect(list.map((helper) => [helper.state, helper.run?.id ?? null])).toEqual([
        ['stopped', banner],
        ['stopped', null],
      ]);

      // A lead waiting for its agents is held by no runner: it ends at once, and its working agent stops through its runner.
      const waitingTask = await newTask('Sale FAQ');
      runner.onTask(waitingTask, async (turn) => {
        await turn.json('start_helpers', { helpers: [{ title: 'FAQ answers', instructions: 'Answer the sale FAQ. [sale-faq]', scope: { write: ['/Engineering/sale/faq'] } }] });
        await turn.json('wait_for_helpers');
      });
      runner.onInstruction('[sale-faq]', async (turn) => {
        await turn.wait('never');
      });
      const waitingLead = await startTask(waitingTask);
      await runIs(waitingLead, 'waiting_helpers');
      const faq = (await helpersOf(waitingLead)).helpers[0].run.id as string;
      await runIs(faq, 'running');
      expect((await alex.agent.post(`/v1/runs/${waitingLead}/stop`).expect(202)).body).toEqual({ helpersStopping: 1 });
      expect(await ended(waitingLead)).toMatchObject({ status: 'stopped', summary: 'Stopped by Alex Morgan.' });
      expect(await ended(faq)).toMatchObject({ status: 'stopped' });
      expect(runner.controls.some((control) => control.type === 'stop' && control.runId === waitingLead)).toBe(false);
      expect((await eventOf(faq, 'run.stopped')).data).toMatchObject({ reason: 'lead_stopped' });

      // Deleting a chat whose lead waits stops its tree too.
      const chatId = await newChat('Sale chat');
      runner.onChat(chatId, async (turn) => {
        await turn.json('start_helpers', { helpers: [{ title: 'Sale signs', instructions: 'Make the sale signs. [sale-signs]', team: 'Engineering', scope: { write: ['/Engineering/sale/signs'] } }] });
        await turn.json('wait_for_helpers');
      });
      runner.onInstruction('[sale-signs]', async (turn) => {
        await turn.wait('never');
      });
      const chatLead = (await post(chatId, 'Get the sale signs made.', 'otterflo')).runId as string;
      await runIs(chatLead, 'waiting_helpers');
      const signs = (await helpersOf(chatLead)).helpers[0].run.id as string;
      await runIs(signs, 'running');
      await alex.agent.delete(`/v1/chats/${chatId}`).expect(204);
      // Its run answers 404 now (only spend keeps it): stopped at once, as no runner held it.
      const gone = await until(async () => {
        const row = (await t.db.query(`SELECT "status", "finished_at" FROM "runs" WHERE "id" = $1`, [chatLead])).rows[0] as Json | undefined;
        return row?.finished_at ? row : undefined;
      });
      expect(gone.status).toBe('stopped');
      await alex.agent.get(`/v1/runs/${chatLead}`).expect(404);
      expect(await ended(signs)).toMatchObject({ status: 'stopped' });
      expect((await eventOf(signs, 'run.stopped')).data).toMatchObject({ reason: 'lead_stopped', by: { name: 'Alex Morgan' } });
    } finally {
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
    }
  });

  it("stops a lead and the agents it started when its task is deleted, as deleting its chat does", async () => {
    await allow('start_helpers');
    const taskId = await newTask('Spring banner');
    runner.onTask(taskId, async (turn) => {
      await turn.json('start_helpers', { helpers: [{ title: 'Banner art', instructions: 'Draw the banner art. [banner-art]', scope: { write: ['/Engineering/banner-art'] } }] });
      await turn.json('wait_for_helpers');
    });
    runner.onInstruction('[banner-art]', async (turn) => {
      await turn.wait('never');
    });
    const leadId = await startTask(taskId);
    await runIs(leadId, 'waiting_helpers');
    const art = (await helpersOf(leadId)).helpers[0].run.id as string;
    await runIs(art, 'running');

    // Alex deletes the task's file in Files, as the web app does: through storage, with their token.
    const path = (await task(taskId)).path as string;
    const node = [...t.storage.nodes.values()].find((one) => one.workspaceId === ws && !one.deleted && t.storage.pathOf(one) === path)!;
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const deleted = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${node.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    expect(deleted.status).toBeLessThan(300);

    // The lead, which no runner held, ends at once; its agent stops through its runner. Their words are a stop's, by Alex.
    expect(await ended(leadId)).toMatchObject({ status: 'stopped', summary: 'Stopped by Alex Morgan.' });
    expect((await eventOf(leadId, 'run.stopped')).data).toEqual({ by: { userId: alex.userId, name: 'Alex Morgan' } });
    expect(await ended(art)).toMatchObject({ status: 'stopped' });
    expect((await eventOf(art, 'run.stopped')).data).toEqual({ by: { userId: alex.userId, name: 'Alex Morgan' }, reason: 'lead_stopped' });
    expect(runner.controls.some((control) => control.type === 'stop' && control.runId === leadId)).toBe(false);
    await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(404);
  });

  // --- durability -------------------------------------------------------------------------------

  it("wakes a lead whose wake was lost, from the run-events leader's sweep", async () => {
    const taskId = await newTask('Competitor research');
    runner.onTask(taskId, async (turn) => {
      if (turn.number === 1) {
        await turn.json('start_helpers', { helpers: [{ title: 'Competitor prices', instructions: "List the competitors' prices. [competitor-prices]", scope: { write: ['/Engineering/research'] } }] });
        await turn.json('wait_for_helpers');
        return;
      }
      return { summary: `Woken: ${turn.prompt.includes('Listed them.') ? 'with the prices' : 'without them'}.` };
    });
    runner.onInstruction('[competitor-prices]', async (turn) => {
      await turn.wait('research');
      return { summary: 'Listed them.' };
    });
    const leadId = await startTask(taskId);
    await runIs(leadId, 'waiting_helpers');

    // The API stops between keeping the agent's result and waking its lead: the wake is lost.
    const { SwarmTurnsService } = await import('../src/swarms/services/swarm-turns.service.js');
    const turns = t.app.get(SwarmTurnsService) as unknown as { wakeIfDue: (leadRunId: string) => Promise<boolean> };
    turns.wakeIfDue = async () => false;
    try {
      runner.open('research');
      await eventOf(leadId, 'helper.ended');
      expect((await helpersOf(leadId)).helpers[0]).toMatchObject({ state: 'finished' });
    } finally {
      delete (turns as { wakeIfDue?: unknown }).wakeIfDue;
    }
    expect((await run(leadId)).status).toBe('waiting_helpers');
    expect(await eventsOf(leadId, 'run.woken')).toEqual([]);

    // The run-events leader's sweep (every 30 seconds; at once here) finds it, and the runner carries on.
    const { RunEventsConsumer } = await import('../src/runs/services/run-events.consumer.js');
    t.app.get(RunEventsConsumer).sweepSoon();
    expect((await eventOf(leadId, 'run.woken')).data).toMatchObject({ reason: 'helpers', turn: 2 });
    expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'Woken: with the prices.' });
  });

  it("parks a lead whose turn ends while an agent's result is on its way, and wakes it with that result", async () => {
    // An agent's run ended, and the hook that keeps its result hasn't run yet (the API is busy, or
    // tries it again later): a turn of its lead that ends then must not finish without it.
    await allow('start_helpers');
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const swarms = t.app.get(SwarmsService) as unknown as { helperEnded: (row: unknown, runId: string) => Promise<void> };
    const keep = swarms.helperEnded.bind(swarms);
    const hook = deferred<void>();
    let held = '';
    swarms.helperEnded = async (row, runId) => {
      if (runId === held) await hook.promise;
      return keep(row, runId);
    };
    try {
      const taskId = await newTask('Seat count');
      runner.onTask(taskId, async (turn) => {
        if (turn.number === 1) {
          await turn.json('start_helpers', { helpers: [{ title: 'Count the seats', instructions: 'Count the seats. [seat-count]', scope: { write: ['/Engineering/seats'] } }] });
          // It goes on with work of its own, and doesn't wait for its agent.
          await turn.wait('seats-lead');
          return;
        }
        return { summary: turn.prompt.includes('Counted 42 seats.') ? 'Ordered 42 chairs.' : 'Ordered chairs without the count.' };
      });
      runner.onInstruction('[seat-count]', async (turn) => {
        await turn.wait('seats-helper');
        return { summary: 'Counted 42 seats.' };
      });
      const leadId = await startTask(taskId);
      const [helper] = (await until(async () => {
        const found = (await helpersOf(leadId)).helpers as Json[];
        return found[0]?.run ? found : undefined;
      })) as Json[];
      held = helper!.run.id;
      runner.open('seats-helper');
      await ended(held);
      const row = (await t.db.query(`SELECT "state" FROM "swarm_helpers" WHERE "run_id" = $1`, [held])).rows[0] as Json;
      expect(row.state).toBe('queued');

      // Its lead's turn ends now: it waits for the result on its way, rather than finishing without it.
      runner.open('seats-lead');
      expect(await until(async () => runner.answers.find((entry) => entry.runId === leadId)?.answer)).toEqual({ next: 'park' });
      hook.resolve();
      expect((await eventOf(leadId, 'run.woken')).data).toMatchObject({ reason: 'helpers', turn: 2 });
      expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'Ordered 42 chairs.' });
    } finally {
      hook.resolve();
      delete (swarms as { helperEnded?: unknown }).helperEnded;
    }
  });

  it('loses nothing of a waiting lead when its runner restarts: the agents it held fail, and the lead wakes in its session to try them again', async () => {
    const taskId = await newTask('Docs refresh');
    const contexts: Json[] = [];
    runner.onTask(taskId, async (turn) => {
      contexts.push(turn.context);
      if (turn.number === 1) {
        await turn.json('start_helpers', {
          helpers: [
            { title: 'API reference', instructions: 'Refresh the API reference. [docs-api]', scope: { write: ['/Engineering/docs/api'] } },
            { title: 'Guides', instructions: 'Refresh the guides. [docs-guides]', scope: { write: ['/Engineering/docs/guides'] } },
          ],
        });
        await turn.json('wait_for_helpers');
        return;
      }
      // Woken: those that failed go again; it waits while any goes.
      const { helpers } = await turn.json('list_helpers');
      const failed = (helpers as Json[]).filter((helper) => helper.state === 'failed');
      if (failed.length) await turn.json('start_helpers', { helpers: failed.map((helper) => ({ retry: helper.helper, instructions: 'The runner restarted: start again.' })) });
      if (failed.length || (helpers as Json[]).some((helper) => GOING.includes(helper.state))) {
        await turn.json('wait_for_helpers');
        return;
      }
      return { summary: 'Refreshed the docs.' };
    });
    for (const marker of ['[docs-api]', '[docs-guides]']) {
      runner.onInstruction(marker, async (turn) => {
        await turn.wait('docs');
        return { summary: `Refreshed ${marker}.` };
      });
    }
    const leadId = await startTask(taskId);
    await runIs(leadId, 'waiting_helpers');
    const [api, guides] = (await helpersOf(leadId)).helpers as Json[];
    await runIs(api!.run.id, 'running');
    await runIs(guides!.run.id, 'running');
    // The runner holds the two agents; the waiting lead, nothing holds.
    expect(runner.holding()).toEqual(expect.arrayContaining([api!.run.id, guides!.run.id]));
    expect(runner.holding()).not.toContain(leadId);

    runner = await runner.restart();
    // The new process ends what its records held: the agents, never the lead.
    for (const helper of [api!, guides!]) expect(await ended(helper.run.id)).toMatchObject({ status: 'failed', error: lostMessage('Otterflo') });
    expect((await eventOf(leadId, 'run.woken')).data).toMatchObject({ reason: 'helpers', turn: 2 });
    const woken = await until(async () => contexts[1]);
    expect(woken.swarm.wake.text).toContain(lostMessage('Otterflo'));
    // The same run, in the same session, with its first turn in its history.
    expect(woken.run.id).toBe(leadId);
    expect(woken.session).toEqual(contexts[0]!.session);
    expect(woken.history.some((entry: Json) => entry.role === 'user' && String(entry.content).includes('Docs refresh'))).toBe(true);

    runner.open('docs');
    expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'Refreshed the docs.' });
    const list = (await helpersOf(leadId)).helpers as Json[];
    expect(list.map((helper) => [helper.state, helper.run.attempt])).toEqual([
      ['finished', 2],
      ['finished', 2],
    ]);
    expect(await run(list[0]!.run.id)).toMatchObject({ helper: { attempt: 2 } });
  });

  it('fails a lead its runner cut off mid-turn, and stops the agents it started: one waiting for a place never starts', async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    try {
      const taskId = await newTask('Changelog cleanup');
      const started = deferred<Json>();
      runner.onTask(taskId, async (turn) => {
        started.resolve(
          await turn.json('start_helpers', {
            helpers: [
              { title: 'Old entries', instructions: 'Tidy the old changelog entries. [changelog-old]', scope: { write: ['/Engineering/changelog-old'] } },
              { title: 'New entries', instructions: 'Write the new changelog entries. [changelog-new]', scope: { write: ['/Engineering/changelog-new'] } },
            ],
          }),
        );
        // Still at work when its runner goes.
        await turn.wait('never');
      });
      runner.onInstruction('[changelog-old]', async (turn) => {
        await turn.wait('never');
      });
      runner.onInstruction('[changelog-new]', async () => ({ summary: 'It never starts.' }));
      const leadId = await startTask(taskId);
      const answered = await started.promise;
      expect(answered.started.map((helper: Json) => helper.state)).toEqual(['queued', 'pending']);
      const old = answered.started[0].run.id as string;
      await runIs(old, 'running');
      await runIs(leadId, 'running');

      runner = await runner.restart();
      expect(await ended(leadId)).toMatchObject({ status: 'failed', error: lostMessage('Otterflo') });
      expect(await ended(old)).toMatchObject({ status: 'failed', error: lostMessage('Otterflo') });
      // The one waiting for a place never starts: its lead ended.
      const list = await until(async () => {
        const found = (await helpersOf(leadId)).helpers as Json[];
        return found.every((helper) => !GOING.includes(helper.state)) ? found : undefined;
      });
      expect(list.map((helper) => [helper.state, helper.run?.id ?? null])).toEqual([
        ['failed', old],
        ['stopped', null],
      ]);
      const pendingOne = await until(async () => {
        const found = (await alex.agent.get(`/v1/swarms/${answered.swarm.id}`).expect(200)).body.swarm as Json;
        return found.going === 0 ? found : undefined;
      });
      expect(pendingOne).toMatchObject({ going: 0, total: 2 });
      expect((await eventsOf(leadId, 'run.woken')).length).toBe(0);
    } finally {
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
    }
  });

  // --- agents anywhere --------------------------------------------------------------------------

  /** Claude Code on Alex's MacBook Pro, signed in with OAuth, and its MCP client. */
  let signed: { token: string; connectionId: string };
  let local: Client;

  it("runs a local agent's swarm over OAuth: its start asks on a card, its wait holds while its agent works on the runner", async () => {
    await askFirst('start_helpers');
    const registered = await request(t.url)
      .post('/api/auth/oauth2/register')
      .send({ client_name: 'Claude Code', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    signed = await signIn(alex, registered.body.client_id as string, "Alex's MacBook Pro");
    local = await connect(`${t.url}/mcp/w/${ws}`, signed.token, 'claude-code');
    const schema = (await local.listTools()).tools.find((tool) => tool.name === 'start_helpers')!.inputSchema as Json;
    expect(Object.keys(schema.properties).sort()).toEqual(['helpers', 'pool', 'swarm']);
    runner.onInstruction('[changelog]', async (turn) => {
      await turn.wait('changelog');
      return { summary: 'Wrote the changelog.' };
    });

    // On Ask, a connection's call waits on its card, which says who will see the task.
    const starting = local.callTool(
      {
        name: 'start_helpers',
        arguments: {
          helpers: [{ title: 'Changelog', instructions: 'Write the changelog. [changelog]', team: 'Engineering', scope: { write: ['/Engineering/changelog'] } }],
          pool: { maxCostCents: 300, maxMinutes: 60 },
        },
      },
      undefined,
      { timeout: 120_000 },
    );
    const card = await until(async () => (await pending()).find((one) => one.tool === 'start_helpers' && one.runId === null));
    expect(card).toMatchObject({
      title: 'Start 1 subagent?',
      agent: { name: 'Claude Code', device: "Alex's MacBook Pro" },
      start: { pool: { maxCostCents: 300, maxMinutes: 60 }, helpers: [{ title: 'Changelog', team: 'Engineering', slice: { maxCostCents: 240 } }] },
    });
    await answer(card.id, { decision: 'allow_once' });
    const started = JSON.parse(textOf((await starting) as ToolResult)) as Json;
    expect(started.note).toContain('Call wait_for_helpers');
    const helper = started.started[0] as Json;
    expect((await run(helper.run.id)).helper.lead).toMatchObject({ runId: null, connectionId: signed.connectionId, kind: 'local', agent: { name: 'Claude Code' } });
    await runIs(helper.run.id, 'running');

    // In flight: a local agent's swarm names where it runs.
    expect((await inFlight()).leads.find((row: Json) => row.swarm.id === started.swarm.id)).toMatchObject({
      lead: null,
      agent: { name: 'Claude Code' },
      device: "Alex's MacBook Pro",
      helpers: [{ helper: helper.helper, state: 'working' }],
    });
    // Its swarm is its person's only.
    expect((await alex.agent.get(`/v1/swarms/${started.swarm.id}`).expect(200)).body).toMatchObject({ swarm: { id: started.swarm.id }, lead: { kind: 'local', connectionId: signed.connectionId } });
    await sam.agent.get(`/v1/swarms/${started.swarm.id}`).expect(404);

    // wait_for_helpers holds while its agent works, and answers once it ended.
    const waiting = callJson(local, 'wait_for_helpers', { swarm: started.swarm.id });
    await new Promise((resolve) => setTimeout(resolve, 500));
    runner.open('changelog');
    expect(await waiting).toMatchObject({ status: 'done', going: [], ended: [{ helper: helper.helper, state: 'finished' }] });
    expect(await callJson(local, 'get_helper_result', { helper: helper.helper })).toMatchObject({ status: 'finished', summary: 'Wrote the changelog.' });
  });

  it("counts a local agent's agents at work over all its swarms: past the cap, a new swarm's agent waits for a place", async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    await allow('start_helpers');
    try {
      runner.onInstruction('[release-blog]', async (turn) => {
        await turn.wait('release-blog');
        return { summary: 'Wrote the release blog post.' };
      });
      runner.onInstruction('[release-social]', async () => ({ summary: 'Wrote the release posts.' }));
      const first = await callJson(local, 'start_helpers', {
        helpers: [{ title: 'Release blog post', instructions: 'Write the release blog post. [release-blog]', team: 'Engineering', scope: { write: ['/Engineering/blog'] } }],
      });
      expect(first.started[0]).toMatchObject({ state: 'queued' });
      await runIs(first.started[0].run.id, 'running');

      // A second swarm of the same connection: its agent waits for a place while the first one works.
      const second = await callJson(local, 'start_helpers', {
        helpers: [{ title: 'Release posts', instructions: 'Write the release posts. [release-social]', team: 'Engineering', scope: { write: ['/Engineering/social'] } }],
      });
      expect(second.swarm.id).not.toBe(first.swarm.id);
      expect(second.started[0]).toMatchObject({ state: 'pending', run: null, waitingFor: { kind: 'slot' } });
      expect(second.note).toContain(`${second.started[0].helper} waits for a free place`);

      // The first one's end frees the place: the second swarm's agent starts at once, and finishes.
      runner.open('release-blog');
      const done = await until(async () => {
        const [helper] = (await callJson(local, 'list_helpers', { swarm: second.swarm.id })).helpers as Json[];
        return helper?.state === 'finished' ? helper : undefined;
      }, 10_000);
      expect(done).toMatchObject({ helper: second.started[0].helper, run: { attempt: 1 } });
    } finally {
      await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
    }
  });

  // --- decision cards and In flight -------------------------------------------------------------

  it('round-trips decision cards: an answer wakes the run, a merge after the head moved does nothing, one at the head it asked about merges', async () => {
    await allow('start_helpers');
    const pull = fake.pulls.find((one) => one.headRef === pricingBranch)!;
    const head = () => fake.repos.get(REPO)!.branches.get(pricingBranch)!.sha;
    // Its checks pass, on its branch's head, as GitHub reports them.
    fake.setChecks(REPO, head(), [{ name: 'test', status: 'completed', conclusion: 'success', url: null }]);
    // A new run on the task whose pull request it is: a run asks to merge only its own tree's (contracts/agent-swarms.md).
    const taskId = pricingTask;
    const prompts: string[] = [];
    runner.onTask(taskId, async (turn) => {
      prompts.push(turn.prompt);
      if (turn.number === 1) {
        await turn.json('start_helpers', { helpers: [{ title: 'Release notes', instructions: 'Write the release notes. [release-notes]', scope: { write: ['/Engineering/release'] } }] });
        await turn.json('ask_person', { id: 'launch-day', title: 'Which day do we launch?', options: [{ label: 'Tuesday', primary: true }, { label: 'Thursday' }] });
        await turn.json('ask_to_merge', { path: REPO_PATH, number: pull.number, headSha: head(), summary: 'The pricing page is ready.' });
        return;
      }
      // The day came back, and the branch moved meanwhile: it asks to merge again, at its head now.
      if (turn.prompt.includes('(on launch-day)')) {
        await turn.json('ask_to_merge', { path: REPO_PATH, number: pull.number, headSha: head() });
        return;
      }
      if (turn.prompt.includes(`Merged ${REPO}#${pull.number}`)) {
        await turn.say('Merged. The release notes are on their way.');
        return;
      }
      return { summary: 'Launches on Thursday: merged, with release notes.' };
    }, { first: true });
    runner.onInstruction('[release-notes]', async (turn) => {
      await turn.wait('release-notes');
      return { summary: 'Wrote the release notes.' };
    });

    const leadId = await startTask(taskId);
    // Its turn ended with its agent at work and two questions open: it parks.
    await runIs(leadId, 'waiting_helpers');
    const notes = (await helpersOf(leadId)).helpers[0] as Json;
    await runIs(notes.run.id, 'running');
    const cards = (await pending()).filter((card) => card.runId === leadId);
    const dayCard = cards.find((card) => card.tool === 'ask_person')!;
    const mergeCard = cards.find((card) => card.tool === 'ask_to_merge')!;
    expect(dayCard).toMatchObject({ title: 'Which day do we launch?', expiresAt: null });
    expect(mergeCard).toMatchObject({ title: `Merge #${pull.number} ${pull.title}?`, pullRequest: { repo: REPO, number: pull.number, state: 'open', checks: 'passing', blocked: null } });

    // In flight: what needs the person, the lead with its agent, its conversations' pull requests, and what works now.
    const seen = await inFlight();
    const times = (seen.cards as Json[]).map((card) => new Date(card.createdAt).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect((seen.cards as Json[]).filter((card) => card.runId === leadId).map((card) => card.tool)).toEqual(['ask_person', 'ask_to_merge']);
    expect((seen.leads as Json[]).find((row) => row.lead?.id === leadId)).toMatchObject({
      lead: { id: leadId, status: 'waiting_helpers', title: 'Rebuild the pricing page' },
      helpers: [{ helper: notes.helper, state: 'working' }],
    });
    expect(seen.pullRequests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ repo: REPO, number: pull.number, title: pull.title, url: pull.url, checks: 'passing', from: { kind: 'task', id: pricingTask, title: 'Rebuild the pricing page' } }),
      ]),
    );
    expect((seen.runs as Json[]).map((row) => row.id)).toContain(notes.run.id);

    // Someone pushes to the branch: Merge merges nothing, and says why.
    const asked = head();
    fake.pushBranch(REPO, pricingBranch, { files: { 'src/pricing/late-fix.ts': '// a late fix\n' } });
    const moved = await answer(mergeCard.id, { decision: 'allow_once' }, 409);
    expect(moved.body.error.message).toBe(`The head moved past ${asked.slice(0, 7)}.`);
    expect(fake.merges).toEqual([]);

    // The answer to its question comes back as its next prompt, and wakes it.
    await answer(dayCard.id, { decision: 'allow_once', message: 'Thursday' });
    expect((await eventOf(leadId, 'run.woken')).data).toMatchObject({ reason: 'message', turn: 2 });
    await until(async () => (prompts.length >= 2 ? true : undefined));
    expect(prompts[1]).toContain('Thursday (on launch-day)');
    // It asks again at the new head: the card it replaces is gone.
    const again = await until(async () => (await pending()).find((card) => card.runId === leadId && card.tool === 'ask_to_merge' && card.id !== mergeCard.id));
    expect((await pending()).some((card) => card.id === mergeCard.id)).toBe(false);
    await eventOf(leadId, 'run.waiting_helpers', 1);

    // Merge, at the head it asked about: merged through GitHub as the App, for Alex.
    const merged = await answer(again.id, { decision: 'allow_once' });
    expect(merged.body).toMatchObject({ status: 'allowed', message: 'Merged', pullRequest: { state: 'merged' } });
    expect(fake.merges).toEqual([expect.objectContaining({ repo: REPO, number: pull.number, sha: head(), message: 'Merged by Otterflo for Alex Morgan.' })]);
    // GitHub says so: the lead's task, and its agents' that combined on its branch, are done.
    await webhook('pull_request', {
      action: 'closed',
      pull_request: {
        number: pull.number,
        html_url: pull.url,
        title: pull.title,
        state: 'closed',
        merged: true,
        merged_at: new Date().toISOString(),
        draft: false,
        head: { ref: pricingBranch, sha: head() },
        base: { ref: 'main' },
      },
    }).expect(200);
    await taskIs(pricingTask, 'done');
    for (const helper of pricingHelpers) await taskIs(helper.helper, 'done');

    // The merge's answer wakes it too; then its agent's end, and it finishes.
    expect((await eventOf(leadId, 'run.woken', 1)).data).toMatchObject({ reason: 'message', turn: 3 });
    await eventOf(leadId, 'run.waiting_helpers', 2);
    runner.open('release-notes');
    expect(await ended(leadId)).toMatchObject({ status: 'finished', summary: 'Launches on Thursday: merged, with release notes.' });
    expect((await eventOf(leadId, 'run.woken', 2)).data).toMatchObject({ reason: 'helpers', turn: 4 });
  });
});
