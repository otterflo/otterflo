import { describe, expect, it } from 'vitest';
import {
  asLaneTemplate,
  checkLanedRoutine,
  copyDifference,
  type CopyCandidate,
  deadlineCron,
  deadlineText,
  dueAt,
  firstHolder,
  freeSlots,
  groupCopies,
  isLate,
  LANE_TASK_ACTION,
  LaneError,
  laneInstruction,
  nameWithoutFolder,
  newLaneId,
  normalizeKeeper,
  normalizeLanes,
  pickToStart,
  planLanes,
  renderLane,
  resultState,
} from '../lanes.js';
import type { Lane, Trigger } from '../routine-types.js';

const FERNWAY = '00000000-0000-4000-8000-0000000000f1';
const HEARTH = '00000000-0000-4000-8000-0000000000f2';
const COPPERVALE = '00000000-0000-4000-8000-0000000000f3';
const ALEX = '00000000-0000-4000-8000-00000000a1e0';
const SAM = '00000000-0000-4000-8000-00000000a5a0';
const JORDAN = '00000000-0000-4000-8000-00000000a7d0';

const ids = (...list: string[]) => {
  const queue = [...list];
  return () => queue.shift()!;
};
const lane = (id: string, name: string, teamId: string, extra: Partial<Lane> = {}): Lane => ({ id, name, teamId, keeperId: null, inputs: [], ...extra });
const schedule: Trigger = { id: 't1', kind: 'schedule', cron: '0 9 * * 1', timeZone: 'Europe/London', nextAt: null };
const task = { ...LANE_TASK_ACTION };

describe('lanes as sent', () => {
  it('keeps the ids of lanes the routine has, gives new ones theirs, and tidies names and inputs', () => {
    const existing = [lane('ln_AAAAAAAAAA', 'Fernway', FERNWAY)];
    const lanes = normalizeLanes(
      [
        { id: 'ln_AAAAAAAAAA', name: '  Fernway ', folder: { teamId: FERNWAY } },
        { name: 'Hearth & Co.', folder: { teamId: HEARTH }, keeperId: JORDAN, inputs: [{ name: ' Project ', value: ' Holiday drop ' }] },
      ],
      existing,
      ids('ln_BBBBBBBBBB'),
    );
    expect(lanes).toEqual([
      { id: 'ln_AAAAAAAAAA', name: 'Fernway', teamId: FERNWAY, keeperId: null, inputs: [] },
      { id: 'ln_BBBBBBBBBB', name: 'Hearth & Co.', teamId: HEARTH, keeperId: JORDAN, inputs: [{ name: 'Project', value: 'Holiday drop' }] },
    ]);
    expect(newLaneId()).toMatch(/^ln_[A-Za-z0-9]{10}$/);
  });

  it('refuses project folders, a folder two lanes share, names used twice, and ids it has no lane for', () => {
    const refuse = (inputs: Parameters<typeof normalizeLanes>[0], message: RegExp) => expect(() => normalizeLanes(inputs, [])).toThrow(message);
    refuse([{ name: 'Fernway', folder: { teamId: FERNWAY, projectId: HEARTH } }], /A lane's folder is a team folder, such as \/Fernway/);
    refuse(
      [
        { name: 'Fernway', folder: { teamId: FERNWAY } },
        { name: 'Fernway again', folder: { teamId: FERNWAY } },
      ],
      /Fernway and Fernway again work in the same folder/,
    );
    refuse(
      [
        { name: 'Fernway', folder: { teamId: FERNWAY } },
        { name: 'FERNWAY', folder: { teamId: HEARTH } },
      ],
      /Two lanes are called FERNWAY/,
    );
    refuse([{ id: 'ln_ZZZZZZZZZZ', name: 'Fernway', folder: { teamId: FERNWAY } }], /This routine has no lane ln_ZZZZZZZZZZ/);
    refuse(
      [{ name: 'Fernway', folder: { teamId: FERNWAY }, inputs: [{ name: 'Project', value: 'A' }, { name: 'project', value: 'B' }] }],
      /Fernway has two inputs called project/,
    );
    refuse(Array.from({ length: 51 }, (_, i) => ({ name: `Client ${i}`, folder: { teamId: `t${i}` } })), /at most 50 lanes/);
  });

  it('needs a task action, schedules or webhooks, and a run a day for each lane', () => {
    const lanes = [lane('ln_AAAAAAAAAA', 'Fernway', FERNWAY), lane('ln_BBBBBBBBBB', 'Hearth & Co.', HEARTH)];
    expect(() => checkLanedRoutine(lanes, task, [schedule, { id: 'w', kind: 'webhook' }], 24)).not.toThrow();
    expect(() => checkLanedRoutine(lanes, { kind: 'chat' }, [schedule], 24)).toThrow(/makes a task in each lane's folder/);
    expect(() => checkLanedRoutine(lanes, task, [{ id: 'e', kind: 'event', on: ['file.created'], path: null, status: null }], 24)).toThrow(
      'A routine with lanes starts on a schedule, a webhook or Run now.',
    );
    expect(() => checkLanedRoutine(lanes, task, [schedule], 1)).toThrow('This routine has 2 lanes, so it needs at least 2 runs a day.');
    // No lanes: nothing to check.
    expect(() => checkLanedRoutine([], { kind: 'chat' }, [{ id: 'e', kind: 'event', on: ['file.created'], path: null, status: null }], 1)).not.toThrow();
  });
});

describe('the keeper', () => {
  it('takes a deadline as a time, an optional day and a time zone (the first schedule’s by default)', () => {
    expect(normalizeKeeper({ userId: ALEX, backupUserId: SAM, deadline: { time: '11:30' } }, 'Europe/London')).toEqual({
      userId: ALEX,
      backupUserId: SAM,
      deadline: { time: '11:30', day: null, timeZone: 'Europe/London' },
    });
    expect(normalizeKeeper({ userId: ALEX }, 'UTC')).toEqual({ userId: ALEX, backupUserId: null, deadline: null });
    expect(() => normalizeKeeper({ userId: ALEX, backupUserId: ALEX }, 'UTC')).toThrow('The backup is someone other than the keeper.');
    expect(() => normalizeKeeper({ userId: ALEX, deadline: { time: '25:00' } }, 'UTC')).toThrow(LaneError);
    expect(() => normalizeKeeper({ userId: ALEX, deadline: { time: '17:00', timeZone: 'Mars/Olympus' } }, 'UTC')).toThrow(/is not a time zone/);
  });

  it('works out a result’s deadline after its firing, in the deadline’s time zone', () => {
    const byHalfEleven = { time: '11:30', day: null, timeZone: 'Europe/London' } as const;
    // Monday 7 December 2026, 9:00 in London (GMT): kept by 11:30 the same morning.
    expect(dueAt(byHalfEleven, new Date('2026-12-07T09:00:00Z'))?.toISOString()).toBe('2026-12-07T11:30:00.000Z');
    // A run now at noon: the next day's 11:30.
    expect(dueAt(byHalfEleven, new Date('2026-12-07T12:00:00Z'))?.toISOString()).toBe('2026-12-08T11:30:00.000Z');
    // "by Monday 5 pm" after a Friday slot: the Monday after.
    const byMonday = { time: '17:00', day: 'monday', timeZone: 'America/New_York' } as const;
    expect(deadlineCron(byMonday)).toBe('0 17 * * 1');
    expect(dueAt(byMonday, new Date('2026-12-04T14:00:00Z'))?.toISOString()).toBe('2026-12-07T22:00:00.000Z');
    // Summer time: 11:30 in London is 10:30 UTC.
    expect(dueAt(byHalfEleven, new Date('2026-07-06T08:00:00Z'))?.toISOString()).toBe('2026-07-06T10:30:00.000Z');
    expect(dueAt(null, new Date())).toBeNull();
    expect(deadlineText(byHalfEleven)).toBe('by 11:30');
    expect(deadlineText(byMonday)).toBe('by Monday 17:00');
  });

  it('hands a result to the keeper, else the backup when the keeper is away, else the owner', () => {
    const can = (...people: string[]) => (userId: string) => people.includes(userId);
    expect(firstHolder({ keeperId: JORDAN, backupId: SAM, ownerId: ALEX, canTake: can(JORDAN, SAM) })).toEqual({ holderId: JORDAN, handed: null });
    expect(firstHolder({ keeperId: JORDAN, backupId: SAM, ownerId: ALEX, canTake: can(SAM) })).toEqual({ holderId: SAM, handed: 'away' });
    expect(firstHolder({ keeperId: JORDAN, backupId: SAM, ownerId: ALEX, canTake: can() })).toEqual({ holderId: ALEX, handed: 'away' });
    expect(firstHolder({ keeperId: JORDAN, backupId: null, ownerId: ALEX, canTake: can() })).toEqual({ holderId: ALEX, handed: 'away' });
    // No keeper, or the owner keeps: the owner holds it.
    expect(firstHolder({ keeperId: null, backupId: SAM, ownerId: ALEX, canTake: can() })).toEqual({ holderId: ALEX, handed: null });
    expect(firstHolder({ keeperId: ALEX, backupId: SAM, ownerId: ALEX, canTake: can() })).toEqual({ holderId: ALEX, handed: null });
  });
});

describe('a firing with lanes', () => {
  const lanes = [lane('ln_C', 'Coppervale', COPPERVALE), lane('ln_F', 'Fernway', FERNWAY), lane('ln_H', 'Hearth & Co.', HEARTH)];

  it('fans out one result per lane, in order, skipping only the lanes whose last run still goes', () => {
    expect(planLanes(lanes, new Set()).map(({ lane: l, status }) => [l.name, status])).toEqual([
      ['Coppervale', 'queued'],
      ['Fernway', 'queued'],
      ['Hearth & Co.', 'queued'],
    ]);
    expect(planLanes(lanes, new Set(['ln_F'])).map(({ lane: l, status }) => [l.name, status])).toEqual([
      ['Coppervale', 'queued'],
      ['Fernway', 'skipped'],
      ['Hearth & Co.', 'queued'],
    ]);
  });

  it('starts at most maxLanesAtOnce at once: the oldest firing first, then the lanes’ order', () => {
    expect(freeSlots(3, 0)).toBe(3);
    expect(freeSlots(3, 2)).toBe(1);
    expect(freeSlots(3, 5)).toBe(0);
    const monday = new Date('2026-12-07T09:00:00Z');
    const tuesday = new Date('2026-12-08T09:00:00Z');
    const queued = [
      { id: 'r-tue-0', firingCreatedAt: tuesday, position: 0 },
      { id: 'r-mon-2', firingCreatedAt: monday, position: 2 },
      { id: 'r-mon-1', firingCreatedAt: monday, position: 1 },
    ];
    expect(pickToStart(queued, 2).map((row) => row.id)).toEqual(['r-mon-1', 'r-mon-2']);
    expect(pickToStart(queued, 0)).toEqual([]);
    expect(pickToStart(queued, 10).map((row) => row.id)).toEqual(['r-mon-1', 'r-mon-2', 'r-tue-0']);
  });

  it('tells each lane’s run its lane, its inputs and that it works in its folder only', () => {
    expect(renderLane('Report for {{lane}}, {{ LANE }} and {{date}}', 'Fernway')).toBe('Report for Fernway, Fernway and {{date}}');
    const text = laneInstruction({
      routineName: 'Monday client report',
      instruction: "Write this week's report for {{lane}}.",
      lane: { name: 'Fernway', inputs: [{ name: 'Project', value: 'Spring launch' }, { name: 'Numbers', value: 'Fernway analytics,\nby channel' }] },
      folderPath: '/Fernway',
      fired: 'FIRED',
    });
    expect(text).toBe(
      [
        'The routine "Monday client report" made this task for its lane "Fernway", and asks:',
        "Write this week's report for Fernway.",
        "This lane's inputs:\n- Project: Spring launch\n- Numbers: Fernway analytics, by channel",
        'This run works in /Fernway only: it can\'t open other folders.',
        'FIRED',
      ].join('\n\n'),
    );
  });
});

describe('results', () => {
  const finished = { status: 'finished', finishedAt: new Date() };

  it('say queued, running, waiting for review, done, failed or skipped', () => {
    expect(resultState('queued', null, false)).toBe('queued');
    expect(resultState('starting', null, false)).toBe('queued');
    expect(resultState('skipped', null, false)).toBe('skipped');
    expect(resultState('failed_to_start', null, false)).toBe('failed');
    expect(resultState('started', { status: 'waiting_approval', finishedAt: null }, false)).toBe('running');
    // A lead whose turn is over while the agents it started still work goes on: it hasn't failed.
    expect(resultState('started', { status: 'waiting_helpers', finishedAt: null }, false)).toBe('running');
    expect(resultState('started', finished, false)).toBe('review');
    expect(resultState('started', finished, true)).toBe('done');
    expect(resultState('started', { status: 'failed', finishedAt: new Date() }, false)).toBe('failed');
    expect(resultState('started', { status: 'stopped', finishedAt: new Date() }, false)).toBe('failed');
  });

  it('are late once their deadline passes unhandled, and stay late', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    const due = new Date('2026-12-07T11:30:00Z');
    expect(isLate(null, due, 'review', now)).toBe(true);
    expect(isLate(null, due, 'running', now)).toBe(true);
    expect(isLate(null, due, 'done', now)).toBe(false);
    expect(isLate(null, new Date('2026-12-07T13:00:00Z'), 'review', now)).toBe(false);
    expect(isLate(due, due, 'done', now)).toBe(true);
    expect(isLate(null, null, 'review', now)).toBe(false);
  });
});

describe('copies', () => {
  const copy = (id: string, teamId: string, folderName: string, extra: Partial<CopyCandidate> = {}): CopyCandidate => ({
    id,
    name: `Monday client report: ${folderName}`,
    ownerId: ALEX,
    teamId,
    projectId: null,
    folderName,
    instruction: `Write this week's report for ${folderName}. Save it in /${folderName}/reports.`,
    action: { kind: 'chat' },
    triggers: [schedule],
    agent: { id: 'otterflo', name: 'Otterflo', model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } },
    mode: 'ask_before_changes',
    budget: { maxCostCents: 200, maxMinutes: null },
    maxRunsPerDay: 24,
    lanes: [],
    combinedIntoId: null,
    updatedAt: new Date(0),
    ...extra,
  });

  it('reads a folder’s name as {{lane}}, and takes it out of a name', () => {
    expect(asLaneTemplate('Report for Hearth & Co. in /HEARTH & CO./reports', 'Hearth & Co.')).toBe('Report for {{lane}} in /{{lane}}/reports');
    expect(nameWithoutFolder('Monday client report: Fernway', 'Fernway')).toBe('Monday client report');
    expect(nameWithoutFolder('Fernway · weekly status', 'Fernway')).toBe('weekly status');
    expect(nameWithoutFolder('Weekly report (Fernway)', 'Fernway')).toBe('Weekly report');
    expect(nameWithoutFolder('Weekly report for Fernway', 'Fernway')).toBe('Weekly report');
    expect(nameWithoutFolder('Weekly report', 'Fernway')).toBe('Weekly report');
  });

  it('groups routines that differ only by their folder, one per folder', () => {
    const groups = groupCopies([
      copy('3', HEARTH, 'Hearth & Co.'),
      copy('1', FERNWAY, 'Fernway'),
      copy('2', COPPERVALE, 'Coppervale'),
      // Another person's, another time, and one in a project folder: not copies of these.
      copy('4', FERNWAY, 'Fernway', { ownerId: SAM }),
      copy('5', HEARTH, 'Hearth & Co.', { triggers: [{ ...schedule, cron: '0 10 * * 1' }] }),
      copy('6', COPPERVALE, 'Coppervale', { projectId: FERNWAY }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ name: 'Monday client report', instruction: "Write this week's report for {{lane}}. Save it in /{{lane}}/reports." });
    expect(groups[0]!.copies.map((c) => c.folderName)).toEqual(['Coppervale', 'Fernway', 'Hearth & Co.']);
  });

  it('never groups routines with lanes already, combined ones, or ones in the same folder', () => {
    expect(groupCopies([copy('1', FERNWAY, 'Fernway'), copy('2', FERNWAY, 'Fernway')])).toEqual([]);
    expect(groupCopies([copy('1', FERNWAY, 'Fernway'), copy('2', HEARTH, 'Hearth & Co.', { combinedIntoId: 'r' })])).toEqual([]);
    expect(groupCopies([copy('1', FERNWAY, 'Fernway', { lanes: [lane('ln_A', 'A', HEARTH)] }), copy('2', HEARTH, 'Hearth & Co.')])).toEqual([]);
  });

  it('says how two routines differ besides their folder', () => {
    const fernway = copy('1', FERNWAY, 'Fernway');
    expect(copyDifference(fernway, copy('2', HEARTH, 'Hearth & Co.'))).toBeNull();
    expect(copyDifference(fernway, copy('2', HEARTH, 'Hearth & Co.', { instruction: 'Something else.' }))).toBe(
      'Monday client report: Fernway and Monday client report: Hearth & Co. have different instructions, besides their folders.',
    );
    expect(copyDifference(fernway, copy('2', HEARTH, 'Hearth & Co.', { mode: 'full_access' }))).toMatch(/run in different modes/);
    expect(copyDifference(fernway, copy('2', FERNWAY, 'Fernway'))).toMatch(/are in the same folder/);
    expect(copyDifference(fernway, copy('2', HEARTH, 'Hearth & Co.', { projectId: FERNWAY }))).toMatch(/is in a project folder/);
  });
});
