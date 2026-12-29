import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '../../../runs/entities/run.entity.js';
import { RunContextParts } from '../../../runs/services/run-context-parts.js';
import { OWN_RUN_NOTE } from '../../lib/routine-notes.js';
import { RoutineNotesService } from '../routine-notes.service.js';

const CHAT = '1a1f0c1e-2f7b-4c53-9d63-0a4f3f1b7c11';
const ROUTINE = { id: '2b1f0c1e-2f7b-4c53-9d63-0a4f3f1b7c11', name: 'Digest', teamId: 'team', ownerId: 'casey', state: 'active', triggers: [], action: { kind: 'chat' }, instruction: 'Write it.', lanes: [] };
const run = (changes: Partial<Run> = {}) => ({ id: 'run', kind: 'chat', chatId: CHAT, workspaceId: 'ws', startedBy: 'casey', messageId: 'message', routineId: null, parentRunId: null, ...changes }) as Run;

describe('what a run is told about a routine', () => {
  let parts: RunContextParts;
  /** Answers to the queries, by what they read. */
  let rows: { routines: unknown[]; roots: unknown[] };
  const query = vi.fn(async (sql: string) => (sql.includes('"run_roots"') ? rows.roots : rows.routines));
  const narrowingFor = vi.fn();
  const appendEvent = vi.fn();
  const seen = vi.fn();
  const lastWords = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    rows = { routines: [{ id: ROUTINE.id, own: true }], roots: [] };
    narrowingFor.mockResolvedValue({ shared: false, roots: null });
    appendEvent.mockResolvedValue(undefined);
    seen.mockResolvedValue(new Map([[ROUTINE.id, ROUTINE]]));
    lastWords.mockResolvedValue(null);
    parts = new RunContextParts();
    new RoutineNotesService(
      { query } as never,
      { findOneBy: async () => ({ id: 'casey', name: 'Casey Reed', email: 'casey@acme.example', image: null }) } as never,
      parts,
      { narrowingFor } as never,
      { appendEvent } as never,
      { seen, ownerName: async () => 'Casey Reed' } as never,
      { teams: async () => new Map([['team', { rootId: 'root' }]]), reach: async () => ({ role: 'member', teamIds: new Set(['team']) }) } as never,
      { lastWords } as never,
    ).onModuleInit();
  });
  const notes = (of: Run) => parts.notes(of, { remote: false });

  it('counts what it tells as used, once', async () => {
    expect(await notes(run())).toHaveLength(1);
    expect(appendEvent.mock.calls).toEqual([['run', 'recall.used', { roots: ['root'], sources: [], chats: [] }]]);
    rows.roots = [{ roots: ['root'], sources: [], accounts: [], chats: [] }];
    expect(await notes(run())).toHaveLength(1);
    expect(appendEvent).toHaveBeenCalledTimes(1);
  });

  it('tells nothing it cannot count, and never fails the run', async () => {
    appendEvent.mockRejectedValueOnce(new Error('no Redis'));
    expect(await notes(run())).toEqual([]);
    rows.routines = [{ id: ROUTINE.id, own: false }];
    lastWords.mockResolvedValue({ text: 'Done well.', at: new Date(0), uses: { roots: [], sources: [], accounts: [], chats: Array.from({ length: 51 }, (_, at) => `chat ${at}`) } });
    expect(await notes(run())).toEqual([]);
    narrowingFor.mockRejectedValueOnce(new Error('no database'));
    expect(await notes(run())).toEqual([]);
    expect(appendEvent).toHaveBeenCalledTimes(1);
  });

  it('looks for a last result only in a chat its person alone reads', async () => {
    rows.routines = [{ id: ROUTINE.id, own: false }];
    narrowingFor.mockResolvedValue({ shared: true, roots: ['root'] });
    expect(await notes(run())).toHaveLength(1);
    expect(lastWords).not.toHaveBeenCalled();
    narrowingFor.mockResolvedValue({ shared: true, roots: ['another'] });
    expect(await notes(run())).toEqual([]);
  });

  it("says nothing to an agent another one started, nor in a task's or a fix's run of a person's", async () => {
    for (const quiet of [run({ parentRunId: 'lead' }), run({ parentRunId: 'lead', routineId: ROUTINE.id }), run({ kind: 'task', chatId: null }), run({ kind: 'fix', chatId: null })]) expect(await notes(quiet)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(await notes(run({ routineId: ROUTINE.id }))).toEqual([OWN_RUN_NOTE]);
  });
});
