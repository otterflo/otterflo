import { describe, expect, it } from 'vitest';
import { lastGoodFrom, showTask } from '../../lib/last-good.js';
import { parseTaskFile } from '../../lib/task-file.js';
import type { TaskRow } from '../task-index.service.js';
import { toTaskSummary } from '../tasks.service.js';

const ENGINEERING = '6f1c3d20-0000-4000-8000-0000000000e1';
const SALES = '6f1c3d20-0000-4000-8000-0000000000e2';
const refs = () => null;

const row = (over: Partial<TaskRow> = {}): TaskRow =>
  ({
    node_id: '6f1c3d20-0000-4000-8000-000000000013',
    workspace_id: '6f1c3d20-0000-4000-8000-000000000001',
    root_id: ENGINEERING,
    parent_id: null,
    path: '/Engineering/tasks/DEV-13 Pricing table component.md',
    version: 1,
    task_id: 'DEV-13',
    task_number: 13,
    title: 'Pricing table component',
    status: 'in_progress',
    priority: 'none',
    assignee: null,
    reviewer: null,
    started_by: null,
    labels: [],
    due: null,
    design: null,
    parent: null,
    rank: 'a0',
    error: null,
    recovered: false,
    last_good_version: 1,
    unread_fields: [],
    created_at: null,
    created_by: null,
    updated_at: new Date('2026-12-06T10:00:00Z'),
    updated_by: null,
    team_id: 'team-eng',
    project_id: null,
    owns_id: true,
    duplicate_of: null,
    running_run_id: null,
    running_agent_name: null,
    running_person_name: null,
    running_person_email: null,
    running_created_at: null,
    last_run_status: null,
    last_run_changed_files: null,
    last_run_agent_id: null,
    last_run_agent_name: null,
    parent_title: null,
    parent_root_id: null,
    helper_run_id: null,
    helper_swarm_id: null,
    helper_lead_agent: null,
    helper_lead_task_id: null,
    helper_person_name: null,
    helper_person_email: null,
    ...over,
  }) as TaskRow;

describe('a task summary', () => {
  it('has no parent and no helperOf for a task no lead started', () => {
    expect(toTaskSummary(row(), refs)).toMatchObject({ parent: null, helperOf: null });
  });

  it("names its parent, with the title the reader may see: in the task's own team by default, else as the reader reaches it", () => {
    const sameTeam = row({ parent: 'DEV-12', parent_title: 'Rebuild the pricing page', parent_root_id: ENGINEERING });
    expect(toTaskSummary(sameTeam, refs).parent).toEqual({ id: 'DEV-12', title: 'Rebuild the pricing page' });
    const elsewhere = row({ parent: 'SAL-4', parent_title: 'Quarterly targets', parent_root_id: SALES });
    expect(toTaskSummary(elsewhere, refs).parent).toEqual({ id: 'SAL-4', title: null });
    expect(toTaskSummary(elsewhere, refs, (rootId) => rootId === SALES).parent).toEqual({ id: 'SAL-4', title: 'Quarterly targets' });
    // A parent whose task is gone keeps its ID.
    expect(toTaskSummary(row({ parent: 'DEV-9' }), refs).parent).toEqual({ id: 'DEV-9', title: null });
  });

  it("says which lead started its newest helper run, never a chat lead's chat", () => {
    const helper = {
      helper_run_id: '3f8e1c2a-0000-4000-8000-000000000003',
      helper_swarm_id: '9a1b2c3d-0000-4000-8000-000000000003',
      helper_lead_agent: { id: 'claude-code', name: 'Claude Code' },
      helper_person_name: 'Alex Morgan',
      helper_person_email: 'alex@acme.example',
    };
    expect(toTaskSummary(row({ ...helper, helper_lead_task_id: 'DEV-12' }), refs).helperOf).toEqual({
      runId: helper.helper_run_id,
      swarmId: helper.helper_swarm_id,
      leadAgent: { id: 'claude-code', name: 'Claude Code' },
      leadTaskId: 'DEV-12',
      startedFor: 'Alex Morgan',
    });
    expect(toTaskSummary(row({ ...helper, helper_person_name: ' ' }), refs).helperOf).toMatchObject({ leadTaskId: null, startedFor: 'alex@acme.example' });
    // Only the file that owns the ID has runs.
    expect(toTaskSummary(row({ ...helper, owns_id: false }), refs).helperOf).toBeNull();
  });
});

describe('who started the last run', () => {
  it('is on the summary, as a single task has it', () => {
    const casey = { type: 'user' as const, id: 'casey', name: 'Casey Reed' };
    const named = (ref: string | null | undefined) => (ref === 'user:casey' ? casey : null);
    expect(toTaskSummary(row({ started_by: 'user:casey' }), named).startedBy).toEqual(casey);
    expect(toTaskSummary(row(), named).startedBy).toBeNull();
  });
});

describe("a task's last run", () => {
  const ran = { last_run_status: 'finished', last_run_changed_files: 2, last_run_agent_id: 'claude-code', last_run_agent_name: 'Claude Code' };

  it('names its agent, whoever the task is assigned to', () => {
    expect(toTaskSummary(row(ran), refs).lastRun).toEqual({ status: 'finished', changedFiles: 2, agent: { id: 'claude-code', name: 'Claude Code' } });
  });

  it('has no agent when the run says none, and there is none for a file that only copies the ID', () => {
    expect(toTaskSummary(row({ ...ran, last_run_agent_name: null }), refs).lastRun).toEqual({ status: 'finished', changedFiles: 2, agent: null });
    expect(toTaskSummary(row({ ...ran, owns_id: false }), refs).lastRun).toBeNull();
    expect(toTaskSummary(row(), refs).lastRun).toBeNull();
  });
});

describe("a task's parent in its last good read", () => {
  it('is kept, and shown from there when the file can no longer give it', () => {
    expect(lastGoodFrom({ id: 'DEV-13', title: 'Table', parent: 'DEV-12' }, 3)?.fields.parent).toBe('DEV-12');
    const good = showTask(parseTaskFile('---\nid: DEV-13\ntitle: Table\nparent: DEV-12\n---\n', 'DEV-13 Table.md'), 3, null);
    const broken = showTask(parseTaskFile('---\nid: DEV-13\ntitle: Table\nparent: later\n---\n', 'DEV-13 Table.md'), 4, good.lastGood);
    expect(broken.view).toMatchObject({ parent: 'DEV-12', unreadFields: ['parent'], lastGoodVersion: 3 });
  });
});
