import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import type { Run } from '../../../runs/entities/run.entity.js';
import { SHARED_NOTHING, shareCheckOf, teamShare } from '../../../sharing/lib/helper-share.js';
import type { HelperShareCheckService } from '../../../sharing/services/helper-share-check.service.js';
import type { HelperCaller } from '../../lib/helper-caller.js';
import { helperError } from '../../lib/helper-errors.js';
import type { HelpersPlan, HelperView, WaitForHelpersAnswer } from '../../lib/swarm-types.js';
import { HelperToolsService, progressWords } from '../helper-tools.service.js';
import type { SwarmsService } from '../swarms.service.js';

const actor = { userId: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: { id: 'run:r-1', name: 'Claude Code', workspaceId: 'w-1' }, activeWorkspaceId: 'w-1' };
const chatRun = { id: 'r-1', kind: 'chat', chatId: 'c-1', taskId: null, workspaceId: 'w-1', startedBy: 'u-alex', budget: { maxCostCents: 500, maxMinutes: 60 } } as unknown as Run;
const taskRun = { ...chatRun, kind: 'task', chatId: null, taskId: 'DEV-12' } as unknown as Run;
const caller = (run: Run): HelperCaller => ({ kind: 'run', actor, run });
const local: HelperCaller = { kind: 'local', actor: { ...actor, apiKey: { id: 'k-1', name: 'Key', workspaceId: 'w-1' } }, connectionId: 'conn-1', keyId: null, agent: { id: 'claude-code', name: 'Claude Code' } };

const planOf = (overrides: Partial<HelpersPlan['estimate']> = {}, team = 'Sales'): HelpersPlan => ({
  helpers: [
    {
      title: 'Launch emails',
      retry: null,
      agent: { id: 'opencode', name: 'OpenCode' },
      model: null,
      mode: 'accept_edits',
      team,
      scope: { write: ['/Sales/launch'], shared: [] },
      slice: { maxCostCents: 150, maxMinutes: 15 },
      where: { where: 'cloud', name: 'Otterflo cloud', billing: { model: 'keys', compute: 'otterflo' } as never },
      combine: 'pull_requests',
    },
  ],
  estimate: { helpers: 1, maxCostCents: 150, maxMinutes: 15, sandboxMinutes: 15, places: [], plan: null, includedMinutesLeft: null, ...overrides },
  words: 'Start 1 subagent? Up to $1.50 and 15 minutes of Otterflo cloud time, from this run\'s $5.00 and 60 minutes.',
});

function service(options: { plan?: () => Promise<HelpersPlan>; hidden?: string[]; helper?: Partial<HelperView>; waits?: WaitForHelpersAnswer[] } = {}) {
  const asked: Array<{ leadRunId: string; teams: readonly string[] }> = [];
  const waits = [...(options.waits ?? [])];
  const waited: unknown[] = [];
  const swarms = {
    toolsOn: async () => true,
    plan: options.plan ?? (async () => planOf()),
    get: async (_caller: HelperCaller, helper: string) => {
      if (helper === 'DEV-99') throw helperError('not_found', "DEV-99 isn't one of your helpers.");
      return { helper, state: 'working', agent: { id: 'opencode', name: 'OpenCode' }, task: { id: helper, title: 'Pricing table', path: '', team: 'Engineering' }, ...options.helper };
    },
    start: async (caller: HelperCaller) => ({ swarm: { id: 's-1' }, started: [], estimate: {}, note: 'Started.', caller }),
    wait: async (_caller: HelperCaller, input: unknown) => {
      waited.push(input);
      return waits.shift() ?? { status: 'done', ended: [], going: [] };
    },
  } as unknown as SwarmsService;
  // The privacy stream's share-check: someone on each team can't open the `hidden` folders.
  const shareChecks = {
    check: async (leadRunId: string, teams: readonly string[]) => {
      asked.push({ leadRunId, teams });
      if (!options.hidden?.length) return SHARED_NOTHING;
      const tasks = new Map<string, number>();
      for (const team of teams) tasks.set(team, (tasks.get(team) ?? 0) + 1);
      const folders = options.hidden.map((name) => `/${name}`);
      return shareCheckOf([...tasks].map(([name, count]) => teamShare({ teamId: `t-${name}`, name, tasks: count }, [{ folders, dataSources: [], plugins: [] }])));
    },
  } as unknown as HelperShareCheckService;
  const dataSource = { query: async () => [] } as unknown as DataSource;
  return { tools: new HelperToolsService(swarms, shareChecks, dataSource), asked, waited };
}

describe('the helper tools\' gate (contracts/agent-swarms.md, "Approvals")', () => {
  it("refuses a start that can't start before anyone is asked, with its code", async () => {
    const { tools } = service({
      plan: async () => {
        throw helperError('scope_overlap', "/Sales/launch is DEV-14's until it ends. Give this helper another scope.");
      },
    });
    const rule = await tools.callRules(caller(chatRun))('start_helpers', { helpers: [] }, {});
    expect(rule).toMatchObject({ refusal: { isError: true, _meta: { otterflo: { error: 'scope_overlap' } } } });
  });

  it('cards a start with what it would start, and follows its rule when nothing is private', async () => {
    const { tools, asked } = service();
    const rule = await tools.callRules(caller(chatRun))('start_helpers', { helpers: [{ title: 'Launch emails', instructions: 'Write them.', team: 'Sales' }] }, {});
    expect(rule?.alwaysAsk).toBeUndefined();
    expect(rule?.card).toMatchObject({
      title: 'Start 1 subagent?',
      card: {
        kind: 'start',
        forced: null,
        start: { helpers: [{ title: 'Launch emails', team: 'Sales' }], pool: { maxCostCents: 500, maxMinutes: 60 }, privateContext: null, notes: [], words: expect.stringContaining('Start 1 subagent?') },
      },
    });
    // The share-check gets the lead run and the team of each helper of the call.
    expect(asked).toEqual([{ leadRunId: 'r-1', teams: ['Sales'] }]);
  });

  it("always asks a chat's start when its team can't open what the chat used, and says what", async () => {
    const { tools } = service({ hidden: ['Finance'] });
    const rule = await tools.callRules(caller(chatRun))('start_helpers', { helpers: [] }, { '*': 'allowed' });
    expect(rule?.alwaysAsk).toBe(true);
    expect(rule?.card?.details).toBe("This chat used /Finance, which some of Sales can't open. Everyone on Sales will see this task and what the subagent does on it.");
    expect(rule?.card?.card).toMatchObject({ forced: 'private_context', start: { privateContext: { used: ['/Finance'], team: 'Sales' } } });
    // Two tasks in a team, and a data source and an account too: all of them named, once.
    const two = service({ plan: async () => ({ ...planOf(), helpers: [...planOf().helpers, { ...planOf().helpers[0]!, title: 'Follow-ups' }] }), hidden: ['Finance'] });
    expect((await two.tools.callRules(caller(chatRun))('start_helpers', { helpers: [] }, {}))?.card?.details).toBe(
      "This chat used /Finance, which some of Sales can't open. Everyone on Sales will see these 2 tasks and what the subagents do on them.",
    );
  });

  it("never checks a task run's start: its helpers are in its own team, which read all it read", async () => {
    const task = service({ hidden: ['Finance'] });
    expect((await task.tools.callRules(caller(taskRun))('start_helpers', { helpers: [] }, {}))?.alwaysAsk).toBeUndefined();
    expect(task.asked).toEqual([]);
  });

  it("notes no repo checkout only for a person's Mac: a server's agents check out through the deployment's git proxy", async () => {
    const at = (where: string, name: string) => ({ ...planOf().helpers[0]!, where: { where, name, billing: { model: 'keys', compute: 'own' } as never } });
    const mac = 'mac:6a1b2c3d-0000-4000-8000-000000000001';
    const { tools } = service({
      plan: async () => ({
        ...planOf(),
        helpers: [
          at(mac, "Alex's MacBook Pro"),
          at('runner:7b2c3d4e-0000-4000-8000-000000000002', 'build-box'),
          at('server:8c3d4e5f-0000-4000-8000-000000000003', 'alex-server'),
          at('cloud', 'Otterflo cloud'),
          at(mac, "Alex's MacBook Pro"),
        ],
      }),
    });
    const rule = await tools.callRules(caller(taskRun))('start_helpers', { helpers: [] }, {});
    expect(rule?.card?.card).toMatchObject({ start: { notes: ["No repo checkout on Alex's MacBook Pro."] } });
  });

  it("always asks a helper on the person's own plan", async () => {
    const { tools } = service({ plan: async () => planOf({ plan: { name: 'Claude plan', sessionsAtOnce: 2 } }) });
    const rule = await tools.callRules(caller(taskRun))('start_helpers', { helpers: [] }, {});
    expect(rule).toMatchObject({ alwaysAsk: true, card: { card: { forced: 'plan' } } });
  });

  it("leaves Off to the gate, carding nothing; a local session's start is carded with its own pool", async () => {
    const { tools } = service({ hidden: ['Finance'] });
    expect(await tools.callRules(caller(chatRun))('start_helpers', { helpers: [] }, { start_helpers: 'off' })).toEqual({});
    const rule = await tools.callRules(local)('start_helpers', { helpers: [], pool: { maxCostCents: 300, maxMinutes: 90 } }, {});
    expect(rule).toMatchObject({ card: { card: { forced: null, start: { pool: { maxCostCents: 300, maxMinutes: 90 }, privateContext: null } } } });
  });

  it("follows start_helpers' rule for a message to a helper that ended, and a helper's own for one at work", async () => {
    const ended = service({ helper: { state: 'finished' } });
    expect(await ended.tools.callRules(caller(taskRun))('message_helper', { helper: 'DEV-13', text: 'Again.' }, { '*': 'allowed', start_helpers: 'ask' })).toMatchObject({
      rule: 'ask',
      card: { title: 'Start a follow-up run on DEV-13?' },
    });
    // On the person's own plan, it always asks, as its start did, with no Always allow.
    const planned = service({ helper: { state: 'finished', where: { where: 'mac:r-1', name: "Alex's MacBook Pro", billing: { model: 'plan', compute: 'own' } as never } } });
    expect(await planned.tools.callRules(caller(taskRun))('message_helper', { helper: 'DEV-13', text: 'Again.' }, { '*': 'allowed' })).toMatchObject({
      alwaysAsk: true,
      card: { card: { kind: 'start', forced: 'plan' } },
    });
    const working = service();
    expect(await working.tools.callRules(caller(taskRun))('message_helper', { helper: 'DEV-13', text: 'Hi.' }, {})).toBeNull();
    expect(await working.tools.callRules(caller(taskRun))('message_helper', { helper: 'DEV-99', text: 'Hi.' }, {})).toMatchObject({ refusal: { _meta: { otterflo: { error: 'not_found' } } } });
    expect(await working.tools.callRules(caller(taskRun))('list_helpers', {}, {})).toBeNull();
    // A task lead's agents are in its own team, which read all it read: no check.
    expect(working.asked).toEqual([]);
  });

  it("checks a chat lead's message to an agent at work as its start was checked, and always asks when the agent's team couldn't open what the chat used", async () => {
    // A message is the chat's context shared with the agent's team, as its task is (contracts/agent-swarms.md, "message_helper").
    const words = "This chat used /Finance, which some of Engineering can't open. Everyone on Engineering will see this message and what the subagent does with it.";
    const { tools, asked } = service({ hidden: ['Finance'] });
    const rule = await tools.callRules(caller(chatRun))('message_helper', { helper: 'DEV-13', text: 'The Q4 numbers are up 12%.' }, { '*': 'allowed' });
    expect(rule).toEqual({
      alwaysAsk: true,
      card: {
        title: 'Send DEV-13 a message?',
        details: words,
        card: { kind: 'start', start: { privateContext: { used: ['/Finance'], team: 'Engineering', text: words } }, forced: 'private_context' },
      },
    });
    // The share-check gets the lead run and the agent's team, for every message.
    expect(asked).toEqual([{ leadRunId: 'r-1', teams: ['Engineering'] }]);
    // Nothing hidden from anyone in its team: the message follows its own rule, checked all the same.
    const open = service();
    expect(await open.tools.callRules(caller(chatRun))('message_helper', { helper: 'DEV-13', text: 'Keep it short.' }, {})).toBeNull();
    expect(open.asked).toEqual([{ leadRunId: 'r-1', teams: ['Engineering'] }]);
    // Off still holds: nothing to work out.
    expect(await tools.callRules(caller(chatRun))('message_helper', { helper: 'DEV-13', text: 'Hi.' }, { message_helper: 'off' })).toEqual({});
  });

  it("always asks a chat lead's follow-up run the same way, by start_helpers' rule, and says so for a plan helper too", async () => {
    const words = "This chat used /Finance, which some of Engineering can't open. Everyone on Engineering will see this message and what the subagent does with it.";
    const ended = service({ hidden: ['Finance'], helper: { state: 'finished' } });
    expect(await ended.tools.callRules(caller(chatRun))('message_helper', { helper: 'DEV-13', text: 'Again, with the Q4 numbers.' }, { start_helpers: 'allowed' })).toEqual({
      rule: 'allowed',
      alwaysAsk: true,
      card: {
        title: 'Start a follow-up run on DEV-13?',
        details: words,
        card: { kind: 'start', start: { privateContext: { used: ['/Finance'], team: 'Engineering', text: words } }, forced: 'private_context' },
      },
    });
    // On the person's own plan as well: the plan asks first, and the card still says what the team will see.
    const planned = service({
      hidden: ['Finance'],
      helper: { state: 'finished', where: { where: 'mac:r-1', name: "Alex's MacBook Pro", billing: { model: 'plan', compute: 'own' } as never } },
    });
    expect(await planned.tools.callRules(caller(chatRun))('message_helper', { helper: 'DEV-13', text: 'Again.' }, {})).toMatchObject({
      alwaysAsk: true,
      card: { details: words, card: { kind: 'start', forced: 'plan', start: { privateContext: { used: ['/Finance'] } } } },
    });
  });
});

describe("a local session's wait (contracts/agent-swarms.md, \"wait_for_helpers\")", () => {
  const going = (helper: string, state: HelperView['state'] = 'working') => ({ helper, state }) as HelperView;

  it('holds until its helpers are done, and answers done, keeping to those going when it was called', async () => {
    const { tools, waited } = service({
      waits: [
        { status: 'waiting', going: [going('DEV-15')], ended: [], message: '0 of 1 helpers finished.' },
        { status: 'done', ended: [going('DEV-15', 'finished')], going: [] },
      ],
    });
    const set = await tools.for(local, { holdSeconds: 10, signal: new AbortController().signal });
    const answer = (await set!.wait({ swarm: 's-1' })) as WaitForHelpersAnswer;
    expect(answer.status).toBe('done');
    // Its second look is for DEV-15, going at the first: its end is what the answer says.
    expect(waited).toEqual([{ swarm: 's-1' }, { swarm: 's-1', helpers: ['DEV-15'] }]);
  });

  it('answers waiting when its hold ends, and stops when the agent hangs up', async () => {
    const waiting: WaitForHelpersAnswer = { status: 'waiting', going: [going('DEV-15')], ended: [going('DEV-13', 'finished')], message: 'Call wait_for_helpers again to keep waiting.' };
    const { tools } = service({ waits: Array.from({ length: 50 }, () => waiting) });
    const quick = await tools.for(local, { holdSeconds: 1, signal: new AbortController().signal });
    const started = Date.now();
    expect(((await quick!.wait({ swarm: 's-1' })) as WaitForHelpersAnswer).status).toBe('waiting');
    expect(Date.now() - started).toBeLessThan(5_000);
    const hangUp = new AbortController();
    const held = await tools.for(local, { holdSeconds: 300, signal: hangUp.signal });
    const pending = held!.wait({ swarm: 's-1' }, { mcpReq: { _meta: {}, notify: async () => undefined } } as unknown as ServerContext);
    hangUp.abort();
    expect(((await pending) as WaitForHelpersAnswer).status).toBe('waiting');
  });

  it("words its progress: helpers ended of those waited for, and what the first going one does", () => {
    expect(progressWords(2, 3, [going('DEV-15')])).toBe('2 of 3 helpers finished · DEV-15 is working');
    expect(progressWords(0, 1, [going('DEV-16', 'needs_person')])).toBe('0 of 1 helper finished · DEV-16 is waiting for its person');
    expect(progressWords(1, 1, [])).toBe('1 of 1 helper finished');
  });
});

describe('a start its person allowed on its card (contracts/agent-swarms.md, "Plans", 6)', () => {
  it("goes to the supervisor as answered, by that call's own arguments only", async () => {
    const { tools } = service();
    const allowed = { helpers: [{ title: 'Copy', instructions: 'Write it.' }] };
    const set = await tools.for(caller(taskRun), {
      holdSeconds: 1,
      signal: new AbortController().signal,
      answeredFor: (args) => (args === allowed ? { by: 'u-alex', approvalId: 'a-1' } : null),
    });
    expect(((await set!.start(allowed)) as { caller: HelperCaller }).caller).toMatchObject({ kind: 'run', answered: { by: 'u-alex', approvalId: 'a-1' } });
    expect(((await set!.start({ helpers: [] })) as { caller: HelperCaller }).caller).not.toHaveProperty('answered');
  });
});
