import { describe, expect, it, vi } from 'vitest';
import { RunEventsConsumer, isPoisonError, isTransientError } from '../run-events.consumer.js';
import { RunHooks } from '../run-hooks.js';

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
    person_name: 'Priya Shah',
    person_email: 'priya@example.com',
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
  const consumer = new RunEventsConsumer({} as never, { publish: vi.fn(async () => undefined) } as never, new RunHooks(), {} as never, dataSource as never, {} as never);
  const redis = {
    xack: vi.fn(async () => 1),
    xpending: vi.fn(async () => [['1-1', 'api-host', 0, deliveries]]),
  };
  (consumer as unknown as { redis: unknown }).redis = redis;
  const handle = (client: never, entry: [string, string[]]) =>
    (consumer as unknown as { handle(client: never, entry: [string, string[]]): Promise<void> }).handle(client, entry);
  return { consumer, redis, handle, dataSource };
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
    const event = { runId, workspaceId: userId, kind: 'task' as const, status: 'finished' as const, summary: null, changedFiles: [], startedBy: { userId, name: 'Priya Shah' } };
    await expect(hooks.ended(event)).rejects.toThrow(/1 run-ended listener failed/);
    expect(called).toEqual(['a', 'b']);
  });
});
