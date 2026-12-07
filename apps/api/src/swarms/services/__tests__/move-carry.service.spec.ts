import { describe, expect, it } from 'vitest';
import type { Run } from '../../../runs/entities/run.entity.js';
import { MoveCarryService } from '../move-carry.service.js';

/** What a move carries, when it carries. */
const carried = (answer: Awaited<ReturnType<MoveCarryService['of']>>) => ('carry' in answer ? answer.carry : null);

const run = (over: Partial<Run>): Run =>
  ({
    id: 'r1',
    kind: 'task',
    taskId: 'OPS-7',
    agent: { id: 'opencode', name: 'OpenCode' },
    budget: { maxCostCents: 300, maxMinutes: 20 },
    routineId: null,
    firingId: null,
    writeScope: null,
    myFiles: false,
    swarmId: null,
    ...over,
  }) as Run;

/** The service over fakes: `lanes` are the firings whose lane result made a task. */
function carry(options: { lanes?: Array<{ firing: string; task: string }>; helper?: unknown } = {}) {
  const queries: unknown[][] = [];
  const dataSource = {
    query: async (_sql: string, params: unknown[]) => {
      queries.push(params);
      const [firing, task] = params as [string, string];
      return (options.lanes ?? []).some((lane) => lane.firing === firing && lane.task.toUpperCase() === task.toUpperCase()) ? [{}] : [];
    },
  };
  const swarms = { moveOf: async () => options.helper ?? null };
  return { service: new MoveCarryService(dataSource as never, {} as never, swarms as never), queries };
}

describe('what a moved run carries', () => {
  it('keeps the budget it started with, its routine, and a lane run to its own folder', async () => {
    const lane = run({ routineId: 'rt1', firingId: 'f1', taskId: 'ops-7' });
    const { service } = carry({ lanes: [{ firing: 'f1', task: 'OPS-7' }] });
    expect(await service.of(lane)).toEqual({
      carry: { budget: { maxCostCents: 300, maxMinutes: 20 }, routine: { routineId: 'rt1', firingId: 'f1' }, ownFolderOnly: true, writeScope: null, myFiles: false, tree: null },
    });
    // A routine's run that isn't a lane's keeps its routine, and no folder limit it never had.
    expect(carried(await carry().service.of(run({ routineId: 'rt1', firingId: 'f2' })))).toMatchObject({ routine: { routineId: 'rt1', firingId: 'f2' }, ownFolderOnly: false });
  });

  it("keeps a fix run to its one file and a chat run to its person's choice of My files", async () => {
    const writeScope = { rootId: 'root1', path: '/Sales/plan.md', file: true, nodeId: 'n1' };
    const { service, queries } = carry();
    expect(carried(await service.of(run({ kind: 'chat', taskId: null, writeScope, myFiles: true })))).toMatchObject({ writeScope, myFiles: true, ownFolderOnly: false });
    // A chat run is never a lane's: nothing is read for it.
    expect(queries).toEqual([]);
  });

  it("carries a helper's tree and what its slice has left, or says why it can't", async () => {
    const tree = { parentRunId: 'lead', rootRunId: 'lead', depth: 1, swarmId: 's1' };
    const helper = carry({ helper: { tree, budget: { maxCostCents: 80, maxMinutes: 9 } } }).service;
    expect(carried(await helper.of(run({ swarmId: 's1' })))).toMatchObject({ tree, budget: { maxCostCents: 80, maxMinutes: 9 } });
    const spent = carry({ helper: { cannot: 'its share of the budget is spent' } }).service;
    expect(await spent.of(run({ swarmId: 's1' }))).toEqual({ cannot: 'its share of the budget is spent' });
  });

  it("keeps a helper off a person's own places", () => {
    const { service } = carry();
    for (const kind of ['mac', 'server', 'machine']) expect(() => service.checkPlace(run({ swarmId: 's1' }), kind)).toThrow(/a place of a person's own/);
    expect(() => service.checkPlace(run({ swarmId: 's1' }), 'cloud')).not.toThrow();
    expect(() => service.checkPlace(run({ swarmId: 's1' }), 'runner')).not.toThrow();
    expect(() => service.checkPlace(run({}), 'mac')).not.toThrow();
  });
});
