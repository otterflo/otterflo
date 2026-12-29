import { describe, expect, it } from 'vitest';
import type { Trigger } from '../routine-types.js';
import { changeBetween, describeRoutine, type DescribedRoutine, sameFields } from '../routine-versions.js';

const TEAM = '6f0f8a52-0000-4000-8000-000000000001';
const OTHER_TEAM = '6f0f8a52-0000-4000-8000-000000000002';

const base: DescribedRoutine = {
  name: 'Weekly bug digest',
  description: '',
  teamId: TEAM,
  projectId: null,
  agent: { id: 'otterflo', name: 'Otterflo', model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } },
  mode: 'auto',
  planFirst: false,
  budget: { maxCostCents: null, maxMinutes: 30 },
  instruction: 'Write the digest.',
  action: { kind: 'chat' },
  triggers: [
    { id: 'a1', kind: 'schedule', cron: '38 8 * * 1', timeZone: 'America/New_York', nextAt: '2026-12-28T13:38:00.000Z' },
    { id: 'b2', kind: 'webhook' },
  ],
  maxRunsPerDay: 24,
  maxLanesAtOnce: 3,
  maxHelpers: 0,
  lanes: [],
  keeper: null,
};

const change = (next: Partial<DescribedRoutine>, from: DescribedRoutine = base) => changeBetween(describeRoutine(from), describeRoutine({ ...from, ...next }));

describe('what a routine does, as PATCH takes it', () => {
  it('has every field PATCH takes, and nothing of a next slot, a webhook’s address or the agent’s name', () => {
    expect(describeRoutine(base)).toEqual({
      name: 'Weekly bug digest',
      description: '',
      folder: { teamId: TEAM, projectId: null },
      agent: { id: 'otterflo', model: { provider: 'anthropic', id: 'claude-sonnet-5-5' }, effort: null, where: null },
      mode: 'auto',
      planFirst: false,
      budget: { maxCostCents: null, maxMinutes: 30 },
      instruction: 'Write the digest.',
      action: { kind: 'chat' },
      triggers: [
        { id: 'a1', kind: 'schedule', cron: '38 8 * * 1', timeZone: 'America/New_York' },
        { id: 'b2', kind: 'webhook' },
      ],
      limits: { maxRunsPerDay: 24, maxLanesAtOnce: 3, maxHelpers: 0 },
      lanes: [],
      keeper: null,
    });
  });

  it('writes the other triggers, lanes and a keeper as they are sent', () => {
    const triggers: Trigger[] = [
      { id: 'c3', kind: 'event', on: ['file.created'], path: 'reports/*.csv', status: null },
      { id: 'd4', kind: 'github', on: ['check.failed'] },
      { id: 'e5', kind: 'plugin', accountId: OTHER_TEAM, event: 'email.received', conditions: [{ field: 'from', op: 'at', values: ['acme.example'] }] },
    ];
    const described = describeRoutine({
      ...base,
      action: { kind: 'task', title: '{{routine}}', description: 'Do it.', status: 'todo' },
      triggers,
      lanes: [{ id: 'ln_4Hq9TzW2aB', name: 'Fernway', teamId: OTHER_TEAM, keeperId: null, inputs: [{ name: 'Client', value: 'Fernway' }] }],
      keeper: { userId: TEAM, backupUserId: null, deadline: { time: '11:30', day: 'monday', timeZone: 'UTC' } },
    });
    expect(described.triggers).toEqual([
      { id: 'c3', kind: 'event', on: ['file.created'], path: 'reports/*.csv', status: null },
      { id: 'd4', kind: 'github', on: ['check.failed'] },
      { id: 'e5', kind: 'plugin', accountId: OTHER_TEAM, event: 'email.received', conditions: [{ field: 'from', op: 'at', values: ['acme.example'] }] },
    ]);
    expect(described.lanes).toEqual([{ id: 'ln_4Hq9TzW2aB', name: 'Fernway', folder: { teamId: OTHER_TEAM }, keeperId: null, inputs: [{ name: 'Client', value: 'Fernway' }] }]);
    expect(described.keeper).toEqual({ userId: TEAM, backupUserId: null, deadline: { time: '11:30', day: 'monday', timeZone: 'UTC' } });
    expect(described.action).toEqual({ kind: 'task', title: '{{routine}}', description: 'Do it.', status: 'todo' });
  });
});

describe('what changed', () => {
  it('is nothing when nothing did', () => {
    expect(change({})).toBeNull();
    // A next slot, a trigger list in another order, and triggers sent again without their ids are no change.
    const [schedule, webhook] = base.triggers as [Extract<Trigger, { kind: 'schedule' }>, Trigger];
    expect(change({ triggers: [{ ...schedule, nextAt: '2027-01-04T13:38:00.000Z' }, webhook] })).toBeNull();
    expect(change({ triggers: [webhook, schedule] })).toBeNull();
    expect(change({ triggers: [{ ...schedule, id: 'z9' }, { ...webhook, id: 'z8' }] })).toBeNull();
    const events: Trigger[] = [{ id: 'c3', kind: 'event', on: ['task.created', 'task.status_changed'], path: null, status: ['done', 'todo'] }];
    expect(change({ triggers: [{ ...events[0]!, id: 'c4', on: ['task.status_changed', 'task.created'], status: ['todo', 'done'] } as Trigger] }, { ...base, triggers: events })).toBeNull();
    // An agent stored before effort was, and one saved with none: the same.
    expect(change({ agent: { ...base.agent, effort: null, where: null } })).toBeNull();
  });

  it('holds only the fields that did, in PATCH’s order', () => {
    expect(change({ instruction: 'Put the customer first.', name: 'Bug digest' })).toEqual({
      fields: ['name', 'instruction'],
      before: { name: 'Weekly bug digest', instruction: 'Write the digest.' },
      after: { name: 'Bug digest', instruction: 'Put the customer first.' },
    });
    expect(change({ teamId: OTHER_TEAM })).toEqual({
      fields: ['folder'],
      before: { folder: { teamId: TEAM, projectId: null } },
      after: { folder: { teamId: OTHER_TEAM, projectId: null } },
    });
  });

  it('holds only the part of the budget and the limits that did, since PATCH merges them', () => {
    expect(change({ budget: { maxCostCents: 500, maxMinutes: 30 } })).toEqual({ fields: ['budget'], before: { budget: { maxCostCents: null } }, after: { budget: { maxCostCents: 500 } } });
    expect(change({ maxRunsPerDay: 48 })).toEqual({ fields: ['limits'], before: { limits: { maxRunsPerDay: 24 } }, after: { limits: { maxRunsPerDay: 48 } } });
  });

  it('holds the whole list of triggers, with their ids, so sending it back keeps them', () => {
    const [schedule, webhook] = base.triggers as [Extract<Trigger, { kind: 'schedule' }>, Trigger];
    const made = change({ triggers: [{ ...schedule, cron: '0 9 * * 1' }, webhook] });
    expect(made?.before?.triggers).toEqual([
      { id: 'a1', kind: 'schedule', cron: '38 8 * * 1', timeZone: 'America/New_York' },
      { id: 'b2', kind: 'webhook' },
    ]);
    expect(made?.after?.triggers?.[0]).toEqual({ id: 'a1', kind: 'schedule', cron: '0 9 * * 1', timeZone: 'America/New_York' });
  });

  it('sees lanes in another order, but not lanes sent again without their ids', () => {
    const lane = (id: string, name: string, teamId: string) => ({ id, name, teamId, keeperId: null, inputs: [] });
    const laned = { ...base, lanes: [lane('ln_aaaaaaaaaa', 'Fernway', TEAM), lane('ln_bbbbbbbbbb', 'Kestrel', OTHER_TEAM)] };
    expect(change({ lanes: [laned.lanes[1]!, laned.lanes[0]!] }, laned)?.fields).toEqual(['lanes']);
    expect(change({ lanes: laned.lanes.map((one, index) => ({ ...one, id: `ln_cccccccc0${index}` })) }, laned)).toBeNull();
  });
});

describe('two descriptions to the letter', () => {
  it('differ by an id too', () => {
    const other = { ...base, triggers: [{ ...base.triggers[0]!, id: 'z9' } as Trigger, base.triggers[1]!] };
    expect(sameFields(describeRoutine(base), describeRoutine({ ...base }))).toBe(true);
    expect(sameFields(describeRoutine(base), describeRoutine(other))).toBe(false);
  });
});
