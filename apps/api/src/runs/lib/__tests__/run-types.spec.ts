import { describe, expect, it } from 'vitest';
import { rowToRun, toRunDto } from '../run-mapper.js';
import { ACTIVE_RUN_STATUSES, GOING_RUN_STATUSES, isActiveStatus, isGoingStatus, RUN_STATUSES } from '../run-types.js';

describe('run statuses', () => {
  it('know a lead waiting for its helpers as still going, but not at work', () => {
    expect(RUN_STATUSES).toContain('waiting_helpers');
    expect(isGoingStatus('waiting_helpers')).toBe(true);
    expect(isActiveStatus('waiting_helpers')).toBe(false);
    for (const status of ACTIVE_RUN_STATUSES) expect(isGoingStatus(status)).toBe(true);
    for (const status of ['finished', 'failed', 'stopped']) expect(isGoingStatus(status)).toBe(false);
    expect(GOING_RUN_STATUSES).toEqual(['queued', 'running', 'waiting_approval', 'waiting_helpers']);
  });
});

describe('a run read with plain SQL', () => {
  const row = {
    id: '3f8e1c2a-0000-4000-8000-000000000001',
    kind: 'task',
    task_id: 'DEV-13',
    agent: { id: 'opencode', name: 'OpenCode', harness: 'opencode' },
    model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
    status: 'waiting_helpers',
    budget: { maxCostCents: 120, maxMinutes: 15 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    instruction: 'Work on DEV-13',
    last_seq: 4,
    created_at: new Date('2026-12-06T10:00:00Z'),
    updated_at: new Date('2026-12-06T10:05:00Z'),
    workspace_id: '6f1c3d20-0000-4000-8000-000000000001',
    started_by: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
    parent_run_id: '3f8e1c2a-0000-4000-8000-000000000002',
    root_run_id: '3f8e1c2a-0000-4000-8000-000000000002',
    depth: 1,
    swarm_id: '9a1b2c3d-0000-4000-8000-000000000003',
    turn_ended: { turn: 2, answer: { next: 'park' }, at: '2026-12-06T10:05:00Z' },
  };

  it('keeps its place in a tree, and its Run shows it, with the swarm fields to be filled in', () => {
    const run = rowToRun(row);
    expect(run).toMatchObject({ parentRunId: row.parent_run_id, rootRunId: row.root_run_id, depth: 1, swarmId: row.swarm_id, turnEnded: row.turn_ended });
    expect(toRunDto(run, 'Alex Morgan')).toMatchObject({
      status: 'waiting_helpers',
      parentRunId: row.parent_run_id,
      rootRunId: row.root_run_id,
      depth: 1,
      swarmId: row.swarm_id,
      helper: null,
      swarm: null,
      helpersWait: null,
    });
    // A top-level run from before: depth 0, no tree.
    expect(toRunDto(rowToRun({ ...row, parent_run_id: null, root_run_id: null, depth: undefined, swarm_id: null }), 'Alex Morgan')).toMatchObject({
      parentRunId: null,
      rootRunId: null,
      depth: 0,
      swarmId: null,
    });
  });
});
