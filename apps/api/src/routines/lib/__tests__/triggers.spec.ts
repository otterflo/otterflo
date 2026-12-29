import { describe, expect, it } from 'vitest';
import type { Trigger } from '../routine-types.js';
import { hasWebhook, nextRunOf, normalizeTriggers, TriggerError, withNextSlots } from '../triggers.js';

const now = new Date('2026-11-23T08:00:00Z');

describe('triggers', () => {
  it('fills in ids, tidy schedules with their next slot, and tidy event filters', () => {
    const [schedule, event, webhook] = normalizeTriggers(
      [
        { kind: 'schedule', cron: '0  9 * * 1' },
        { kind: 'event', on: ['file.updated', 'file.updated', 'task.status_changed'], path: '/reports/*.csv', status: ['done'] },
        { kind: 'webhook' },
      ],
      [],
      now,
    );
    expect(schedule).toEqual({ id: expect.any(String), kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC', nextAt: '2026-11-23T09:00:00.000Z' });
    expect(event).toEqual({ id: expect.any(String), kind: 'event', on: ['file.updated', 'task.status_changed'], path: 'reports/*.csv', status: ['done'] });
    expect(webhook).toEqual({ id: expect.any(String), kind: 'webhook' });
    expect(new Set([schedule!.id, event!.id, webhook!.id]).size).toBe(3);
  });

  it('keeps the id of an existing trigger of the same kind, and only then', () => {
    const existing: Trigger[] = [{ id: 'keep-me', kind: 'webhook' }];
    expect(normalizeTriggers([{ id: 'keep-me', kind: 'webhook' }], existing, now)[0]!.id).toBe('keep-me');
    expect(normalizeTriggers([{ id: 'keep-me', kind: 'schedule', cron: '0 9 * * *' }], existing, now)[0]!.id).not.toBe('keep-me');
    expect(normalizeTriggers([{ id: 'made-up', kind: 'webhook' }], existing, now)[0]!.id).not.toBe('made-up');
  });

  it('refuses none, more than five, two webhooks, missing fields and fields of another kind', () => {
    const refuse = (inputs: Parameters<typeof normalizeTriggers>[0], message: RegExp) =>
      expect(() => normalizeTriggers(inputs, [], now)).toThrow(message);
    refuse([], /at least one trigger/);
    refuse(Array.from({ length: 6 }, () => ({ kind: 'webhook' as const })), /at most 5/);
    refuse([{ kind: 'webhook' }, { kind: 'webhook' }], /at most one webhook/);
    refuse([{ kind: 'schedule' }], /needs cron/);
    refuse([{ kind: 'schedule', cron: '* * * * *' }], /at most every 5 minutes/);
    refuse([{ kind: 'schedule', cron: '0 9 * * 1', on: ['file.created'] }], /on isn't for schedule triggers/);
    refuse([{ kind: 'event', on: [] }], /needs on/);
    refuse([{ kind: 'event', on: ['file.created'], status: ['done'] }], /status filters task events/);
    refuse([{ kind: 'event', on: ['file.created'], path: '../x' }], /"\." or "\.\."/);
    refuse([{ kind: 'webhook', cron: '0 9 * * 1', timeZone: 'UTC' }], /cron, timeZone aren't for webhook triggers/);
    expect(() => normalizeTriggers([{ kind: 'webhook' }, { kind: 'webhook' }], [], now)).toThrow(TriggerError);
  });

  it('works out the next run, and moves schedules on from now', () => {
    const triggers = normalizeTriggers([{ kind: 'schedule', cron: '0 9 * * 1' }, { kind: 'schedule', cron: '30 8 * * *' }, { kind: 'webhook' }], [], now);
    expect(nextRunOf(triggers)?.toISOString()).toBe('2026-11-23T08:30:00.000Z');
    expect(nextRunOf([{ id: 'w', kind: 'webhook' }])).toBeNull();
    expect(hasWebhook(triggers)).toBe(true);
    const later = withNextSlots(triggers, new Date('2026-11-23T10:00:00Z'));
    expect(nextRunOf(later)?.toISOString()).toBe('2026-11-24T08:30:00.000Z');
  });

  it("takes one GitHub trigger, on a task's pull request comments, failed checks or both", () => {
    const [github] = normalizeTriggers([{ kind: 'github', on: ['check.failed', 'pull_request.comment', 'check.failed'] }], [], now);
    expect(github).toEqual({ id: expect.any(String), kind: 'github', on: ['check.failed', 'pull_request.comment'] });
    expect(() => normalizeTriggers([{ kind: 'github', on: [] }], [], now)).toThrow(TriggerError);
    expect(() => normalizeTriggers([{ kind: 'github', on: ['file.created'] }], [], now)).toThrow(/a GitHub trigger needs on/);
    expect(() => normalizeTriggers([{ kind: 'github', on: ['check.failed'], path: 'x' }], [], now)).toThrow(/path isn't for github triggers/);
    expect(() => normalizeTriggers([{ kind: 'github', on: ['check.failed'] }, { kind: 'github', on: ['pull_request.comment'] }], [], now)).toThrow(/at most one GitHub/);
    // And an event trigger doesn't take GitHub's events.
    expect(() => normalizeTriggers([{ kind: 'event', on: ['file.created', 'check.failed'] }], [], now)).toThrow(/an event trigger needs on/);
  });

  it('keeps a GitHub trigger sent with only its id, as an agent sends the ones it leaves alone', () => {
    const existing: Trigger[] = [
      { id: 'gh', kind: 'github', on: ['check.failed'] },
      { id: 'mon', kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC', nextAt: null },
    ];
    const [kept, moved] = normalizeTriggers([{ id: 'gh', kind: 'github' }, { id: 'mon', kind: 'schedule', cron: '0 9 * * 2' }], existing, now);
    expect(kept).toEqual(existing[0]);
    expect(moved).toMatchObject({ id: 'mon', cron: '0 9 * * 2' });
    // With on it changes; without an id it has, on is needed as for a new one.
    expect(normalizeTriggers([{ id: 'gh', kind: 'github', on: ['pull_request.comment'] }], existing, now)[0]).toEqual({ id: 'gh', kind: 'github', on: ['pull_request.comment'] });
    for (const input of [{ kind: 'github' as const }, { id: 'mon', kind: 'github' as const }, { id: 'made-up', kind: 'github' as const }, { id: 'gh', kind: 'github' as const, on: [] }]) {
      expect(() => normalizeTriggers([input], existing, now)).toThrow(/a GitHub trigger needs on/);
    }
    // What isn't a GitHub trigger's still isn't.
    expect(() => normalizeTriggers([{ id: 'gh', kind: 'github', path: 'x' }], existing, now)).toThrow(/path isn't for github triggers/);
  });
});
