import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { TaskChangeHooks } from '../../../tasks/services/task-change-hooks.js';
import type { AutomationFoldersService } from '../automation-folders.service.js';
import { type AutomationChange, AutomationEventsService, authorOf } from '../automation-events.service.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const rootId = '6f1c3d20-1111-4222-8333-944455556666';
const priya = '9a8b7c6d-1111-4222-8333-944455556666';
const automationRun = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const handRun = '1c2d3e4f-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const unknownRun = '2e3f4a5b-5b6e-4f70-8a9b-0c1d2e3f4a5b';

/**
 * The automations service over a fake database: one automation that hears every file created in
 * /Marketing, the runs in `runs` (id → started by an automation), and `overlapping` for the
 * fallback's time-window query (an automation run of that person and agent around the change).
 */
function setup(runs: Record<string, boolean>, overlapping: boolean) {
  const queries: string[] = [];
  const windows: string[] = [];
  const dataSource = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "automations" a')) {
        queries.push('candidates');
        return [
          {
            id: 'automation-1',
            owner_id: priya,
            team_id: 'team-1',
            project_id: null,
            team_name: 'Marketing',
            project_path: null,
            triggers: [{ id: 'trigger-1', kind: 'event', on: ['file.created'], path: null, status: null }],
          },
        ];
      }
      if (sql.includes('AS "automated" FROM "runs"')) {
        queries.push('run');
        const automated = runs[params[0] as string];
        return automated === undefined || params[1] !== workspaceId ? [] : [{ automated }];
      }
      if (sql.includes('FROM "runs"')) {
        queries.push('window');
        return overlapping ? [{ '?column?': 1 }] : [];
      }
      if (sql.includes('INSERT INTO "automation_pending"')) {
        windows.push(params[0] as string);
        return [];
      }
      throw new Error(`unexpected query: ${sql}`);
    },
  } as unknown as DataSource;
  const folders = { reach: async () => ({}), canRead: () => true } as unknown as AutomationFoldersService;
  const hooks = { add: () => () => undefined } as unknown as TaskChangeHooks;
  return { service: new AutomationEventsService(dataSource, folders, hooks), queries, windows };
}

const change = (by: AutomationChange['by']): AutomationChange => ({
  workspaceId,
  rootId,
  nodeId: '4f0e2a77-1111-4222-8333-944455556666',
  path: '/Marketing/report.csv',
  kind: 'file.created',
  version: 1,
  by,
  at: '2026-11-24T09:00:00.000Z',
});
const agentFor = (runId?: string | null) => ({
  userId: priya,
  name: 'Priya Shah',
  agent: { id: 'opencode', name: 'OpenCode' },
  ...(runId === undefined ? {} : { runId }),
});

describe('the loop guard', () => {
  it("never fires for a change whose run an automation started, whatever runs overlap it", async () => {
    const { service, queries, windows } = setup({ [automationRun]: true }, false);
    expect(await service.changed(change(agentFor(automationRun)))).toEqual([]);
    expect(windows).toEqual([]);
    // Decided by the run alone: the time window is never asked.
    expect(queries).toEqual(['candidates', 'run']);
  });

  it("fires for a change whose run a person started, even while an automation's run of the same person and agent goes", async () => {
    const { service, queries, windows } = setup({ [handRun]: false }, true);
    expect(await service.changed(change(agentFor(handRun)))).toEqual(['automation-1']);
    expect(windows).toEqual(['automation-1']);
    expect(queries).toEqual(['candidates', 'run']);
  });

  it('falls back to the time window for an agent change without a run id, failing closed', async () => {
    for (const runId of [undefined, null]) {
      const overlapped = setup({}, true);
      expect(await overlapped.service.changed(change(agentFor(runId)))).toEqual([]);
      expect(overlapped.queries).toEqual(['candidates', 'window']);
      const alone = setup({}, false);
      expect(await alone.service.changed(change(agentFor(runId)))).toEqual(['automation-1']);
    }
  });

  it("falls back to the time window for a run this workspace doesn't know", async () => {
    const { service, queries } = setup({}, true);
    expect(await service.changed(change(agentFor(unknownRun)))).toEqual([]);
    expect(queries).toEqual(['candidates', 'run', 'window']);
  });

  it("never asks about runs for a person's own change, and never fires for the automation's own", async () => {
    const person = setup({}, true);
    expect(await person.service.changed(change({ userId: priya, name: 'Priya Shah', agent: null, runId: null }))).toEqual(['automation-1']);
    expect(person.queries).toEqual(['candidates']);
    const own = setup({}, false);
    expect(await own.service.changed(change({ userId: priya, name: 'Priya Shah', agent: { id: 'automation', name: 'Weekly report' } }))).toEqual([]);
  });
});

describe('authorOf', () => {
  it("reads the run id of a change event's author, and only a UUID", () => {
    expect(authorOf({ userId: priya, name: 'Priya Shah', agent: { id: 'opencode', name: 'OpenCode' }, runId: handRun })).toEqual(agentFor(handRun));
    expect(authorOf({ userId: priya, name: 'Priya Shah', agent: null })).toEqual({ userId: priya, name: 'Priya Shah', agent: null, runId: null });
    expect(authorOf({ userId: priya, name: 'Priya Shah', agent: null, runId: 'run-1' })?.runId).toBeNull();
    expect(authorOf({ name: 'Nobody' })).toBeNull();
  });
});
