import { describe, expect, it, vi } from 'vitest';
import { RunEventsConsumer, isPoisonError, isTransientError } from '../run-events.consumer.js';
import { RunHooks } from '../run-hooks.js';
import { RunSweeps } from '../run-sweeps.js';
import { RunEventListeners } from '../run-event-listeners.js';
import { RunStepHooks } from '../run-step-hooks.js';

const runId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const userId = '0b9c6c1e-1111-4222-8333-944455556666';

const pgError = (code: string, message = `failed with ${code}`) => Object.assign(new Error(message), { code });

/** The runs row the fake database holds, as `SELECT r.*` returns it. */
function runRow(lastSeq = 0) {
  return {
    id: runId,
    kind: 'chat',
    task_id: null,
    agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
    model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
    status: 'running',
    mode: 'ask_before_changes',
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: null,
    instruction: 'Go',
    summary: null,
    error: null,
    changed_files: [],
    conflicts: [],
    stopped_by: null,
    last_seq: lastSeq,
    created_at: new Date(),
    started_at: new Date(),
    finished_at: null,
    ended_hook_at: null,
    updated_at: new Date(),
    workspace_id: userId,
    chat_id: null,
    message_id: null,
    started_by: userId,
    person_name: 'Alex Morgan',
    person_email: 'alex@example.com',
  };
}

/**
 * A pg client that answers the consumer's queries. `failInsert` decides, per run_events insert,
 * what to throw (nothing: it stores).
 */
function fakeClient(failInsert: (data: string) => Error | null) {
  const stored: Array<{ type: string; data: unknown }> = [];
  const failures: unknown[][] = [];
  let seq = 0;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM "run_events" WHERE "stream_id"')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM "runs" r JOIN "users"')) return { rows: [runRow(seq)], rowCount: 1 };
    if (sql.startsWith('UPDATE "runs"')) return { rows: [{ ...runRow(seq + 1) }], rowCount: 1 };
    if (sql.includes('UPDATE "approvals"')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('INSERT INTO "run_events"')) {
      const failure = failInsert(String(params[3]));
      if (failure) throw failure;
      seq++;
      stored.push({ type: String(params[2]), data: JSON.parse(String(params[3])) });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO "run_event_failures"')) {
      failures.push(params);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected query: ${sql.slice(0, 60)}`);
  });
  return { client: { query } as never, stored, failures };
}

function consumerWith(deliveries = 1) {
  // The hooks' bookkeeping goes through the pool, not the leader's connection.
  const dataSource = { query: vi.fn(async () => []) };
  const rootsForStep = vi.fn(async (..._args: unknown[]) => [] as string[]);
  const shareRoots = {
    rootsForStep,
    // As the service does for tools other than the data source ones.
    useOfStep: vi.fn(async (...args: unknown[]): Promise<{ roots: string[]; sources: { uses: unknown[]; all: boolean } | null }> => ({
      roots: await rootsForStep(...args),
      sources: null,
    })),
    rootsOf: vi.fn(async () => [] as string[]),
    // Every folder its person can open, and their My files when the run may reach it.
    runRootsOf: vi.fn(async () => [] as string[]),
  };
  const hub = { publish: vi.fn(async (_event: unknown) => undefined) };
  // What a lead's helpers used: none, unless a test says.
  const helperUses = { ofLead: vi.fn(async (..._args: unknown[]): Promise<unknown> => null) };
  const consumer = new RunEventsConsumer(
    {} as never,
    hub as never,
    new RunHooks(),
    {} as never,
    dataSource as never,
    {} as never,
    shareRoots as never,
    { personUses: vi.fn(async () => []), recordedPersonUses: vi.fn(async () => []) } as never,
    { forStep: vi.fn(async () => ({ accounts: [], unplaced: true })), ownAmong: vi.fn(async () => []), forTaskStep: vi.fn(async () => null) } as never,
    { pluginAccountsNow: vi.fn(async () => []) } as never,
    new RunSweeps(),
    new RunEventListeners(),
    helperUses as never,
    new RunStepHooks(),
  );
  const redis = {
    xack: vi.fn(async () => 1),
    xpending: vi.fn(async () => [['1-1', 'api-host', 0, deliveries]]),
  };
  (consumer as unknown as { redis: unknown }).redis = redis;
  const handle = (client: never, entry: [string, string[]]) =>
    (consumer as unknown as { handle(client: never, entry: [string, string[]]): Promise<void> }).handle(client, entry);
  return { consumer, redis, handle, dataSource, shareRoots, hub, helperUses };
}

const entry = (streamId: string, type: string, data: unknown): [string, string[]] => [
  streamId,
  ['runId', runId, 'type', type, 'data', JSON.stringify(data)],
];

describe('run events consumer', () => {
  it('tells poison from a database that is away', () => {
    expect(isPoisonError(pgError('22021'))).toBe(true);
    expect(isPoisonError(pgError('22P05'))).toBe(true);
    expect(isPoisonError(pgError('22P02'))).toBe(true);
    expect(isPoisonError(pgError('54000'))).toBe(true);
    expect(isPoisonError(pgError('23503'))).toBe(false);
    expect(isTransientError(pgError('57P01'))).toBe(true);
    expect(isTransientError(pgError('08006'))).toBe(true);
    expect(isTransientError(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isTransientError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isTransientError(new Error('Query read timeout'))).toBe(true);
    expect(isTransientError(pgError('22P05'))).toBe(false);
    expect(isTransientError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
  });

  it('stores a NUL and half an emoji cleaned, so the event never reaches Postgres as poison', async () => {
    // Postgres refuses NUL in text and a lone surrogate in jsonb: the fake does the same.
    const { client, stored } = fakeClient((data) => (/\\u0000|\\ud83d(?!\\ud[c-f])/i.test(data) ? pgError('22P05') : null));
    const { handle, redis } = consumerWith();
    await handle(client, entry('1-1', 'message.delta', { text: 'a\u0000b\uD83D' }));
    expect(stored).toEqual([{ type: 'message.delta', data: { text: 'ab\uFFFD' } }]);
    expect(redis.xack).toHaveBeenCalledWith('otterflo:run-events', 'api', '1-1');
  });

  it('sets aside an entry Postgres refuses, acknowledges it, and carries on with the next', async () => {
    let refuse = true;
    const { client, stored, failures } = fakeClient(() => (refuse ? pgError('22P05', 'unsupported Unicode escape sequence') : null));
    const { handle, redis } = consumerWith();
    await expect(handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'read_file' }, title: 'Read' }))).resolves.toBeUndefined();
    expect(failures).toEqual([['1-1', runId, 'step.started', expect.stringContaining('read_file'), 'unsupported Unicode escape sequence']]);
    expect(redis.xack).toHaveBeenCalledWith('otterflo:run-events', 'api', '1-1');
    refuse = false;
    await handle(client, entry('1-2', 'message.delta', { text: 'next' }));
    expect(stored).toEqual([{ type: 'message.delta', data: { text: 'next' } }]);
  });

  it("ends the run when its last event is set aside", async () => {
    let calls = 0;
    // The first insert (the real run.finished) is refused; the placeholder that replaces it stores.
    const { client, stored, failures } = fakeClient(() => (calls++ === 0 ? pgError('22021') : null));
    const { handle, dataSource } = consumerWith();
    await handle(client, entry('1-1', 'run.finished', { status: 'finished', summary: 'Done', usage: { inputTokens: 5, outputTokens: 2, costCents: 1 } }));
    expect(failures).toHaveLength(1);
    // The run ended, so its hooks ran beside the loop and marked it.
    await vi.waitFor(() => expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining('"ended_hook_at" = now()'), [runId]));
    expect(stored).toEqual([
      {
        type: 'run.finished',
        data: {
          status: 'finished',
          summary: 'The run ended, and its last event could not be stored.',
          usage: { inputTokens: 5, outputTokens: 2, costCents: 1 },
          changedFiles: [],
          conflicts: [],
        },
      },
    ]);
  });

  it('leaves an entry pending while the database is away, and retries other failures a few times first', async () => {
    const away = fakeClient(() => pgError('57P01', 'terminating connection due to administrator command'));
    const first = consumerWith();
    await expect(first.handle(away.client, entry('1-1', 'message.delta', { text: 'x' }))).rejects.toThrow(/administrator/);
    expect(first.redis.xack).not.toHaveBeenCalled();
    expect(away.failures).toEqual([]);

    const bug = fakeClient(() => new TypeError('a bug'));
    const early = consumerWith(2);
    await expect(early.handle(bug.client, entry('1-1', 'message.delta', { text: 'x' }))).rejects.toThrow('a bug');
    expect(early.redis.xack).not.toHaveBeenCalled();
    const late = consumerWith(10);
    await late.handle(bug.client, entry('1-1', 'message.delta', { text: 'x' }));
    expect(bug.failures).toHaveLength(1);
    expect(late.redis.xack).toHaveBeenCalledWith('otterflo:run-events', 'api', '1-1');
  });
});

describe('a parked lead', () => {
  it('keeps what the run used and saved so far, and stays going', async () => {
    // contracts/agent-swarms.md, "Waiting and waking": the runner parked it while its helpers work.
    const { client, stored } = fakeClient(() => null);
    const { handle } = consumerWith();
    const usage = { inputTokens: 2000, outputTokens: 200, costCents: 0.6 };
    await handle(client, entry('1-1', 'run.parked', { turn: 2, usage, workingSeconds: 95, changedFiles: ['/Marketing/plan.md', 'relative.md'], conflicts: [] }));
    expect(stored).toEqual([{ type: 'run.parked', data: { turn: 2, usage, changedFiles: ['/Marketing/plan.md'], conflicts: [] } }]);
    const update = (client as unknown as { query: ReturnType<typeof vi.fn> }).query.mock.calls.find(([sql]) => String(sql).startsWith('UPDATE "runs"'))!;
    expect(String(update[0])).toContain('"usage"');
    expect(String(update[0])).toContain('"changed_files"');
    expect(String(update[0])).not.toContain('"finished_at"');
    expect(update[1]).toEqual(expect.arrayContaining([JSON.stringify(usage), JSON.stringify(['/Marketing/plan.md'])]));
  });

  it("keeps the turn a woken lead's start names", async () => {
    const { client, stored } = fakeClient(() => null);
    const { handle } = consumerWith();
    await handle(client, entry('1-1', 'run.started', { run: {}, turn: 3 }));
    await handle(client, entry('1-2', 'run.started', { run: {}, turn: 'three' }));
    expect(stored.map((event) => (event.data as { turn?: number }).turn)).toEqual([3, undefined]);
  });
});

describe('run events of a chat run', () => {
  const chatId = '5a6b7c8d-1111-4222-8333-944455556666';
  const root = '9e8d7c6b-1111-4222-8333-944455556666';

  /** A fake leader connection for a run in a chat: it stores events, roots and messages. */
  function chatClient() {
    const stored: Array<{ type: string; data: Record<string, unknown> }> = [];
    const roots: unknown[][] = [];
    let seq = 0;
    const row = () => ({ ...runRow(seq), chat_id: chatId });
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM "run_events" WHERE "stream_id"')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM "runs" r JOIN "users"')) return { rows: [row()], rowCount: 1 };
      if (sql.startsWith('UPDATE "runs"')) return { rows: [{ ...row(), last_seq: seq + 1 }], rowCount: 1 };
      if (sql.includes('UPDATE "approvals"')) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT 1 FROM "approvals"')) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT "message" FROM "approvals"')) return { rows: [{ message: 'Not the Q4 file.' }], rowCount: 1 };
      if (sql.startsWith('INSERT INTO "run_events"')) {
        seq++;
        stored.push({ type: String(params[2]), data: JSON.parse(String(params[3])) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO "run_roots"')) {
        roots.push(params);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql.slice(0, 60)}`);
    });
    return { client: { query } as never, stored, roots };
  }

  it('keeps with its start what counts as used from then on: the folders its map showed, and what the run it carries on had used', async () => {
    // contracts/chat-sharing.md, "The workspace map" and "Moved runs".
    const { client, stored } = chatClient();
    const { handle } = consumerWith();
    const sourceId = '5e6f7a8b-1111-4222-8333-944455556666';
    const account = '6f7a8b9c-1111-4222-8333-944455556666';
    const atStart = [[{ roots: [root], sources: [], plugins: [] }], [{ roots: [root], sources: [`${sourceId}:default:l-1`], plugins: [account] }], []];
    const query = (client as unknown as { query: ReturnType<typeof vi.fn> }).query;
    const original = query.getMockImplementation() as (sql: string, params: unknown[]) => Promise<unknown>;
    query.mockImplementation(async (sql: string, params: unknown[] = []) =>
      sql.includes('FROM "run_roots" WHERE "run_id" = $1 AND "seq" = $2') ? { rows: atStart.shift(), rowCount: 1 } : original(sql, params),
    );
    for (const id of ['1-1', '1-2', '1-3']) await handle(client, entry(id, 'run.started', {}));
    expect(stored.map(({ data: { run: _run, ...used } }) => used)).toEqual([
      { roots: [root] },
      { roots: [root], sourceUses: [{ sourceId, audienceId: null, levelsId: 'l-1' }], pluginUses: [account] },
      {},
    ]);
  });

  it("records the looks at data sources behind what a message told the run, as a step's are", async () => {
    const { client, stored, roots } = chatClient();
    const { handle } = consumerWith();
    const look = { sourceId: '5e6f7a8b-1111-4222-8333-944455556666', audienceId: null, levelsId: 'b'.repeat(32) };
    const key = `${look.sourceId}:default:${look.levelsId}`;
    await handle(client, entry('1-1', 'recall.used', { roots: [], sources: [key, 'nope'], chats: [] }));
    expect(stored).toEqual([{ type: 'recall.used', data: { roots: [], sourceUses: [look], chats: [] } }]);
    expect(roots).toEqual([[runId, 1, 'step', 'recall', [], [key], [], []]]);
  });

  it('records what a recall returned as a step named recall, with its chats, and keeps it with the event', async () => {
    const { client, stored, roots } = chatClient();
    const { handle } = consumerWith();
    const quoted = '0193f6a2-0000-4000-8000-00000000c4a7';
    await handle(client, entry('1-1', 'recall.used', { roots: [root, 'not-a-root'], chats: [quoted, 'nope'] }));
    expect(stored).toEqual([{ type: 'recall.used', data: { roots: [root], chats: [quoted] } }]);
    expect(roots).toEqual([[runId, 1, 'step', 'recall', [root], [], [], [quoted]]]);
    // Nothing returned: nothing recorded.
    await handle(client, entry('1-2', 'recall.used', { roots: [], chats: [] }));
    expect(stored).toHaveLength(1);
  });

  it("records the looks at data sources a run was told of with a message's thing, as a step's are", async () => {
    // contracts/agent-runs.md, "What a message is about".
    const { client, stored, roots } = chatClient();
    const { handle } = consumerWith();
    const sourceId = '5e6f7a8b-1111-4222-8333-944455556666';
    const look = { sourceId, audienceId: null, levelsId: 'b'.repeat(32) };
    const key = `${sourceId}:default:${look.levelsId}`;
    await handle(client, entry('1-1', 'recall.used', { roots: [root], sources: [key, 'nope'], chats: [] }));
    expect(stored).toEqual([{ type: 'recall.used', data: { roots: [root], sourceUses: [look], chats: [] } }]);
    expect(roots).toEqual([[runId, 1, 'step', 'recall', [root], [key], [], []]]);
    // A look alone counts too.
    await handle(client, entry('1-2', 'recall.used', { roots: [], sources: [key], chats: [] }));
    expect(roots[1]).toEqual([runId, 2, 'step', 'recall', [], [key], [], []]);
  });

  it("records the folders a step uses from the runner's input, which it never stores", async () => {
    const { client, stored, roots } = chatClient();
    const { handle, shareRoots } = consumerWith();
    shareRoots.rootsForStep.mockResolvedValueOnce([root]);
    const input = { path: '/Finance/q4.md' };
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input }));
    expect(shareRoots.rootsForStep).toHaveBeenCalledWith(expect.objectContaining({ id: runId, chatId }), { name: 'read_file', server: 'otterflo' }, input);
    expect(stored).toEqual([{ type: 'step.started', data: { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [root] } }]);
    expect(roots).toEqual([[runId, 1, 'step', 's1', [root], [], [], []]]);
  });

  it("records what a lead's helpers used when it is woken with their results, and keeps it with the event", async () => {
    // contracts/chat-sharing.md, "Results of the agents a run started".
    const { client, stored, roots } = chatClient();
    const { handle, helperUses } = consumerWith();
    const sourceId = '5e6f7a8b-1111-4222-8333-944455556666';
    const account = '6f7a8b9c-1111-4222-8333-944455556666';
    helperUses.ofLead.mockResolvedValueOnce({ roots: [root], sources: [{ sourceId, audienceId: null, levelsId: 'l-1' }], accounts: [account], found: true });
    const helpers = [{ helper: 'FIN-3', state: 'finished' }];
    await handle(client, entry('1-1', 'run.woken', { reason: 'helpers', helpers, turn: 2 }));
    // Read on the event's own connection, inside its transaction: every helper of the run that ended.
    expect(helperUses.ofLead).toHaveBeenCalledWith(runId, null, expect.any(Function));
    expect(stored).toEqual([
      {
        type: 'run.woken',
        data: { reason: 'helpers', helpers, turn: 2, roots: [root], sourceUses: [{ sourceId, audienceId: null, levelsId: 'l-1' }], pluginUses: [account] },
      },
    ]);
    expect(roots).toEqual([[runId, 1, 'step', 'helpers', [root], [`${sourceId}:default:l-1`], [account], []]]);
  });

  it('records nothing for a wake whose helpers used nothing', async () => {
    const { client, stored, roots } = chatClient();
    const { handle } = consumerWith();
    await handle(client, entry('1-1', 'run.woken', { reason: 'message', helpers: [], turn: 3 }));
    expect(stored).toEqual([{ type: 'run.woken', data: { reason: 'message', helpers: [], turn: 3 } }]);
    expect(roots).toEqual([]);
  });

  it("records a get_helper_result step's uses as a step named for the helpers, so its accounts hide what follows", async () => {
    const { client, stored, roots } = chatClient();
    const { handle, shareRoots } = consumerWith();
    const account = '6f7a8b9c-1111-4222-8333-944455556666';
    shareRoots.useOfStep.mockResolvedValueOnce({ roots: [root], sources: { uses: [], all: false }, plugins: { accounts: [account], unplaced: false } } as never);
    const tool = { name: 'get_helper_result', server: 'otterflo' };
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool, title: 'Read FIN-3', input: { helper: 'FIN-3' } }));
    expect(shareRoots.useOfStep).toHaveBeenCalledWith(expect.objectContaining({ id: runId }), tool, { helper: 'FIN-3' });
    expect(stored).toEqual([{ type: 'step.started', data: { stepId: 's1', tool, title: 'Read FIN-3', roots: [root], sourceUses: [], pluginUses: [account] } }]);
    expect(roots).toEqual([[runId, 1, 'step', 'helpers', [root], [], [account], []]]);
  });

  it("stores the agent's thinking, its whole plan and the paths a step works on, and sends them on", async () => {
    const { client, stored } = chatClient();
    const { handle, hub } = consumerWith();
    // A step that ended looks for its source tool's answer: an edit has none.
    const query = (client as unknown as { query: ReturnType<typeof vi.fn> }).query;
    const original = query.getMockImplementation() as (sql: string, params: unknown[]) => Promise<unknown>;
    query.mockImplementation(async (sql: string, params: unknown[] = []) =>
      sql.includes(`"type" = 'step.started'`) ? { rows: [], rowCount: 0 } : original(sql, params),
    );
    await handle(client, entry('1-1', 'thought.delta', { text: `Two tests\u0000 fail.` }));
    await handle(client, entry('1-2', 'plan.updated', { entries: [{ content: 'Fix the dates', priority: 'high', status: 'in_progress' }, { content: '' }] }));
    await handle(client, entry('1-3', 'plan.updated', { entries: [] }));
    const step = { stepId: 's1', tool: { name: 'edit', server: 'sandbox' }, title: 'Edit dates.ts' };
    await handle(client, entry('1-4', 'step.started', { ...step, paths: ['/Development/app/dates.ts', 'dates.ts'] }));
    await handle(client, entry('1-5', 'step.finished', { stepId: 's1', status: 'ok', summary: 'Done', paths: ['/Development/app/dates.ts'] }));
    // Not a plan, and no text: nothing stored.
    await handle(client, entry('1-6', 'plan.updated', { entries: 'Fix the dates' }));
    await handle(client, entry('1-7', 'thought.delta', { text: '' }));
    expect(stored).toEqual([
      { type: 'thought.delta', data: { text: 'Two tests fail.' } },
      { type: 'plan.updated', data: { entries: [{ content: 'Fix the dates', status: 'in_progress' }] } },
      { type: 'plan.updated', data: { entries: [] } },
      { type: 'step.started', data: { ...step, paths: ['/Development/app/dates.ts'], roots: [] } },
      { type: 'step.finished', data: { stepId: 's1', status: 'ok', summary: 'Done', paths: ['/Development/app/dates.ts'] } },
    ]);
    // Each goes out to the streams as stored, in order.
    expect(hub.publish.mock.calls.map(([event]) => (event as { type: string }).type)).toEqual([
      'thought.delta',
      'plan.updated',
      'plan.updated',
      'step.started',
      'step.finished',
    ]);
  });

  it('records the data source a source tool looked at, as which audience and with which levels', async () => {
    const { client, stored, roots } = chatClient();
    const { handle, shareRoots } = consumerWith();
    const levels = { public: { accounts: { id: 'visible' } } };
    const use = { sourceId: '5e6f7a8b-1111-4222-8333-944455556666', audienceId: null, levelsId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', levels };
    shareRoots.useOfStep.mockResolvedValueOnce({ roots: [root], sources: { uses: [use], all: false } });
    const input = { source: 'Larkspur', sql: 'SELECT id FROM accounts' };
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'query_source', server: 'otterflo' }, title: 'Query Larkspur', input }));
    // The event keeps the level set's id; the levels themselves are in source_level_sets.
    expect(stored[0]!.data).toEqual({
      stepId: 's1',
      tool: { name: 'query_source', server: 'otterflo' },
      title: 'Query Larkspur',
      roots: [root],
      sourceUses: [{ sourceId: use.sourceId, audienceId: null, levelsId: use.levelsId }],
      // The key of its call, to take the call's answer when it finishes; never the input itself.
      answerKey: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(JSON.stringify(stored[0]!.data)).not.toContain('SELECT');
    expect(roots).toEqual([[runId, 1, 'step', 's1', [root], [`${use.sourceId}:default:${use.levelsId}`], [], []]]);
  });

  it("takes the call's answer into a source tool step's step.finished, and keeps it out of Redis", async () => {
    const { client, stored } = chatClient();
    const { handle, shareRoots, hub } = consumerWith();
    const sourceId = '5e6f7a8b-1111-4222-8333-944455556666';
    const use = { sourceId, audienceId: null, levelsId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', levels: {} };
    shareRoots.useOfStep.mockResolvedValueOnce({ roots: [root], sources: { uses: [use], all: false } });
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'query_source', server: 'otterflo' }, title: 'Query', input: { source: 'Larkspur', sql: 'SELECT id FROM accounts' } }));
    const answer = { tool: 'query_source', rows: [[1]] };
    const taken: unknown[][] = [];
    const query = (client as unknown as { query: ReturnType<typeof vi.fn> }).query;
    const original = query.getMockImplementation() as (sql: string, params: unknown[]) => Promise<unknown>;
    query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes(`"type" = 'step.started'`)) return { rows: [{ data: stored[0]!.data }], rowCount: 1 };
      if (sql.startsWith('DELETE FROM "run_source_answers" WHERE "id"')) {
        taken.push(params);
        return { rows: [{ source_id: sourceId, audience_key: 'default', levels_id: use.levelsId, answer }], rowCount: 1 };
      }
      return original(sql, params);
    });
    await handle(client, entry('1-2', 'step.finished', { stepId: 's1', status: 'ok', summary: 'Done' }));
    // The oldest answer with the step's key, from the source the step was recorded on.
    expect(taken).toEqual([[runId, 'query_source', stored[0]!.data.answerKey, false, [sourceId]]]);
    expect(stored[1]).toEqual({
      type: 'step.finished',
      data: { stepId: 's1', status: 'ok', summary: 'Done', answer, answerUse: { sourceId, audienceId: null, levelsId: use.levelsId } },
    });
    // Other API instances hear of it without the answer, and read it from the table.
    expect(hub.publish).toHaveBeenLastCalledWith({ runId, seq: 2, type: 'step.finished', data: { stepId: 's1', status: 'ok', summary: 'Done' }, reload: true });
    // A step that failed takes nothing.
    taken.length = 0;
    await handle(client, entry('1-3', 'step.finished', { stepId: 's2', status: 'error', summary: 'Timed out' }));
    expect(taken).toEqual([]);
  });

  it('counts a step as every folder its person can open when where it works cannot be told', async () => {
    const { client, stored, roots } = chatClient();
    const { handle, shareRoots } = consumerWith();
    shareRoots.rootsForStep.mockRejectedValueOnce(new TypeError('a bug'));
    shareRoots.runRootsOf.mockResolvedValueOnce([root]);
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read', input: { path: '/x' } }));
    expect(shareRoots.runRootsOf).toHaveBeenCalledWith(expect.objectContaining({ id: runId }));
    expect(stored[0]!.data.roots).toEqual([root]);
    // Its hidden marker names no folder (contracts/chat-sharing.md, "Hidden parts").
    expect(stored[0]!.data.unplaced).toBe(true);
    expect(roots).toEqual([[runId, 1, 'step', 's1', [root], [], [], []]]);
  });

  it('records nothing for a step that used no folder, and asks nothing for a task run', async () => {
    const { client, stored, roots } = chatClient();
    const { handle, shareRoots } = consumerWith();
    await handle(client, entry('1-1', 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read' }));
    expect(stored[0]!.data.roots).toEqual([]);
    expect(roots).toEqual([]);

    const task = fakeClient(() => null);
    const other = consumerWith();
    await other.handle(task.client, entry('1-2', 'step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read' }));
    expect(other.shareRoots.rootsForStep).not.toHaveBeenCalled();
    expect(task.stored).toEqual([{ type: 'step.started', data: { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read' } }]);
    expect(shareRoots.rootsForStep).toHaveBeenCalledTimes(1);
  });

  it("carries the person's reason in approval.resolved, as their answer has it", async () => {
    const { client, stored } = chatClient();
    const { handle } = consumerWith();
    const approvalId = '1c2d3e4f-1111-4222-8333-944455556666';
    await handle(client, entry('1-1', 'approval.resolved', { approvalId, decision: 'deny', by: { userId, name: 'Alex Morgan' } }));
    expect(stored).toEqual([
      { type: 'approval.resolved', data: { approvalId, status: 'denied', decision: 'deny', by: { userId, name: 'Alex Morgan' }, message: 'Not the Q4 file.' } },
    ]);
    await handle(client, entry('1-2', 'approval.resolved', { approvalId, status: 'expired', decision: null, by: null }));
    expect(stored[1]).toEqual({ type: 'approval.resolved', data: { approvalId, status: 'expired', decision: null, by: null, message: null } });
  });
});

describe('run-ended hooks', () => {
  it('calls every listener, then throws when one failed, so the run is tried again', async () => {
    const hooks = new RunHooks();
    const called: string[] = [];
    hooks.add(() => {
      called.push('a');
      throw new Error('storage is down');
    });
    hooks.add(() => {
      called.push('b');
    });
    const event = { runId, workspaceId: userId, kind: 'task' as const, status: 'finished' as const, summary: null, changedFiles: [], startedBy: { userId, name: 'Alex Morgan' } };
    await expect(hooks.ended(event)).rejects.toThrow(/1 run-ended listener failed/);
    expect(called).toEqual(['a', 'b']);
  });
});
