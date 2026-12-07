import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { eventFingerprint, parseRemoteEvents, remoteEventData } from '../remote-events.js';
import { runnerIdOf, RUN_WHERE_PATTERN, whereOf } from '../run-types.js';

const RUNNER = '3f8e1c2a-0000-4000-8000-000000000001';

describe("a remote runner's events", () => {
  it('takes only the types a runner sends, numbered going up, checked as a whole batch', () => {
    const ok = parseRemoteEvents([{ seq: 4, type: 'run.started', data: {} }, { seq: 7, type: 'message.delta', data: { text: 'Hi' } }]);
    expect(ok.map((event) => [event.seq, event.type])).toEqual([[4, 'run.started'], [7, 'message.delta']]);
    for (const type of ['approval.resolved', 'run.stopped', 'post.created', 'nope']) {
      expect(() => parseRemoteEvents([{ seq: 1, type: 'run.started', data: {} }, { seq: 2, type, data: {} }])).toThrow(AppError);
    }
    expect(() => parseRemoteEvents([])).toThrow(AppError);
    expect(() => parseRemoteEvents([{ seq: 1, type: 'step.started', data: [] }])).toThrow(AppError);
    expect(() => parseRemoteEvents(Array.from({ length: 101 }, (_, i) => ({ seq: i + 1, type: 'message.delta', data: { text: 'x' } })))).toThrow(AppError);
    // The agent's thinking and plan, from a server's runner or a Mac.
    const progress = parseRemoteEvents([
      { seq: 1, type: 'thought.delta', data: { text: 'Checking the tests.' } },
      { seq: 2, type: 'plan.updated', data: { entries: [{ content: 'Fix the date format', status: 'in_progress' }] } },
    ]);
    expect(progress.map((event) => event.type)).toEqual(['thought.delta', 'plan.updated']);
    // Every event has its number, whole, from 1, going up.
    for (const seqs of [[undefined], [0], [1.5], ['2'], [2, 2], [3, 1]]) {
      expect(() => parseRemoteEvents(seqs.map((seq) => ({ seq, type: 'message.delta', data: { text: 'x' } }))), JSON.stringify(seqs)).toThrow(AppError);
    }
  });

  it('tells a repeat of an event from another event under the same number', () => {
    const delta = { type: 'message.delta' as const, data: { text: 'Hi' } };
    expect(eventFingerprint(delta)).toBe(eventFingerprint({ type: 'message.delta', data: { text: 'Hi' } }));
    expect(eventFingerprint(delta)).not.toBe(eventFingerprint({ type: 'message.delta', data: { text: 'Hi!' } }));
    expect(eventFingerprint(delta)).not.toBe(eventFingerprint({ type: 'message.completed', data: { text: 'Hi' } }));
  });

  it("can't narrow a shared chat's hidden parts, stand in for the MCP server's cards, or claim files outside its folder", () => {
    const task = { kind: 'task' as const, folder: '/Marketing/Spring launch' };
    // Its input goes; the paths it shows stay, as they hide nothing (a reader sees only those they open).
    expect(remoteEventData('step.started', { stepId: 's1', tool: { name: 'read' }, input: { path: '/General/a.md' }, paths: ['/General/a.md'] }, task)).toEqual({
      stepId: 's1',
      tool: { name: 'read' },
      paths: ['/General/a.md'],
    });
    expect(remoteEventData('approval.requested', { approval: { id: 'a', tool: 'shell', source: 'mcp' } }, task)).toEqual({
      approval: { id: 'a', tool: 'shell', source: 'worker' },
    });
    const finished = remoteEventData(
      'run.finished',
      {
        status: 'finished',
        changedFiles: ['/Marketing/Spring launch/plan.md', '/Marketing/Spring launch', '/Marketing/Spring launchpad/x.md', '/Finance/salaries.csv'],
        conflicts: ['/Finance/q4.xlsx'],
      },
      task,
    );
    expect(finished).toEqual({ status: 'finished', changedFiles: ['/Marketing/Spring launch/plan.md', '/Marketing/Spring launch'], conflicts: [] });
    // A chat run copies nothing in, so it changed nothing.
    expect(remoteEventData('run.failed', { error: 'x', changedFiles: ['/General/a.md'] }, { kind: 'chat', folder: null })).toEqual({ error: 'x', changedFiles: [] });
    expect(remoteEventData('run.failed', { error: 'x' }, task)).toEqual({ error: 'x' });
    // A lead parked on a server keeps its changed files inside its folder too (contracts/agent-swarms.md).
    expect(
      remoteEventData('run.parked', { turn: 1, changedFiles: ['/Marketing/Spring launch/plan.md', '/Finance/q4.xlsx'], conflicts: [] }, task),
    ).toEqual({ turn: 1, changedFiles: ['/Marketing/Spring launch/plan.md'], conflicts: [] });
    expect(parseRemoteEvents([{ seq: 1, type: 'run.parked', data: { turn: 1 } }])[0]!.type).toBe('run.parked');
  });
});

describe("a moved run's report of its branches (contracts/github.md, \"Moving keeps the code\")", () => {
  const MOUNT = '4c1f8f4e-1111-4000-8000-000000000001';
  const mac = { kind: 'task' as const, folder: '/Engineering', mac: true };

  it('keeps pushed and unpushed on a stopped run, well formed only', () => {
    const data = remoteEventData(
      'run.finished',
      {
        status: 'stopped',
        summary: 'Stopped.',
        pushed: [{ mountId: MOUNT, branch: 'otterflo/ENG-1-fix', sha: 'A'.repeat(40) }, { mountId: 'nope', branch: 'x', sha: 'b'.repeat(40) }],
        unpushed: [{ mountId: MOUNT, branch: 'otterflo/ENG-1-fix', reason: 'git_push is off' }, { mountId: MOUNT, branch: 'has space', reason: 'x' }, 'junk'],
      },
      mac,
    );
    expect(data.pushed).toEqual([{ mountId: MOUNT, branch: 'otterflo/ENG-1-fix', sha: 'a'.repeat(40) }]);
    expect(data.unpushed).toEqual([{ mountId: MOUNT, branch: 'otterflo/ENG-1-fix', reason: 'git_push is off' }]);
  });

  it('drops them from a run that finished, and when they are not lists', () => {
    const finished = remoteEventData('run.finished', { status: 'finished', pushed: [{ mountId: MOUNT, branch: 'b', sha: 'a'.repeat(40) }] }, mac);
    expect('pushed' in finished).toBe(false);
    const odd = remoteEventData('run.finished', { status: 'stopped', pushed: 'all of it', unpushed: { a: 1 } }, mac);
    expect('pushed' in odd || 'unpushed' in odd).toBe(false);
  });
});

describe('where a run goes', () => {
  it('names a remote runner as runner:<id>', () => {
    expect(runnerIdOf(`runner:${RUNNER.toUpperCase()}`)).toBe(RUNNER);
    expect(runnerIdOf('runner')).toBeNull();
    expect(runnerIdOf('docker')).toBeNull();
    expect(runnerIdOf(null)).toBeNull();
    expect(RUN_WHERE_PATTERN.test(`runner:${RUNNER}`)).toBe(true);
    expect(RUN_WHERE_PATTERN.test('runner:nope')).toBe(false);
    expect(RUN_WHERE_PATTERN.test('docker')).toBe(true);
    expect(whereOf({ kind: 'runner', runnerId: RUNNER })).toBe(`runner:${RUNNER}`);
    expect(whereOf({ kind: 'docker' })).toBe('docker');
    expect(whereOf(null)).toBeNull();
  });
});
