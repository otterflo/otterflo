// Checking and filling in a routine's triggers (contracts/routines.md, "Triggers").
// Framework-free.
import { randomUUID } from 'node:crypto';
import { TASK_STATUSES } from '../../tasks/lib/task-file.js';
import { checkGlob, GlobError } from './glob.js';
import { checkSchedule, nextSlot, ScheduleError } from './cron.js';
import { GITHUB_TRIGGER_EVENTS, type GithubTriggerEvent } from '../../github/lib/github-types.js';
import { isUuid } from '../../common/lib/ids.js';
import { ConditionError, isPluginEvent, normalizeConditions } from './plugin-triggers.js';
import { EVENT_KINDS, type EventKind, LIMITS, type Trigger, type TriggerKind } from './routine-types.js';

/** A trigger as a request sends it. */
export interface TriggerInput {
  id?: string;
  kind: TriggerKind;
  cron?: string;
  timeZone?: string;
  on?: string[];
  path?: string | null;
  status?: string[] | null;
  /** For `plugin`: the app account, its event and the conditions on what the item holds. */
  accountId?: string;
  event?: string;
  conditions?: unknown;
}

/** Why triggers can't be used, in words for a person. */
export class TriggerError extends Error {}

const TASK_EVENTS: readonly EventKind[] = ['task.created', 'task.status_changed'];

const newTriggerId = () => randomUUID().replace(/-/g, '').slice(0, 16);

/**
 * Checks triggers and fills them in: ids (kept when the input names an existing trigger of the
 * same kind), tidy schedules with their next slot after `now`, tidy globs. 1 to 5, and at most
 * one webhook.
 */
export function normalizeTriggers(inputs: TriggerInput[], existing: readonly Trigger[], now: Date): Trigger[] {
  if (!inputs.length) throw new TriggerError('A routine needs at least one trigger: a schedule, an event, a webhook or a plugin.');
  if (inputs.length > LIMITS.triggers) throw new TriggerError(`A routine has at most ${LIMITS.triggers} triggers.`);
  if (inputs.filter((input) => input.kind === 'webhook').length > 1) throw new TriggerError('A routine has at most one webhook.');
  if (inputs.filter((input) => input.kind === 'github').length > 1) throw new TriggerError('A routine has at most one GitHub trigger.');
  const used = new Set<string>();
  return inputs.map((input, index) => {
    const where = `triggers[${index}]`;
    const kept = input.id ? existing.find((trigger) => trigger.id === input.id && trigger.kind === input.kind) : undefined;
    let id = kept?.id ?? newTriggerId();
    if (used.has(id)) id = newTriggerId();
    used.add(id);
    const foreign = (fields: Array<keyof TriggerInput>) => {
      if (input.kind !== 'plugin') fields = [...fields, 'accountId', 'event', 'conditions'];
      const given = fields.filter((field) => input[field] !== undefined && input[field] !== null);
      if (given.length) throw new TriggerError(`${where}: ${given.join(', ')} ${given.length === 1 ? "isn't" : "aren't"} for ${input.kind} triggers.`);
    };
    switch (input.kind) {
      case 'schedule': {
        foreign(['on', 'path', 'status']);
        if (!input.cron) throw new TriggerError(`${where}: a schedule needs cron, such as "0 9 * * 1".`);
        const timeZone = input.timeZone?.trim() || 'UTC';
        try {
          const cron = checkSchedule(input.cron, timeZone);
          return { id, kind: 'schedule', cron, timeZone, nextAt: nextSlot(cron, timeZone, now)?.toISOString() ?? null };
        } catch (error) {
          if (error instanceof ScheduleError) throw new TriggerError(`${where}: ${error.message}`);
          throw error;
        }
      }
      case 'event': {
        foreign(['cron', 'timeZone']);
        const on = [...new Set(input.on ?? [])].filter((kind): kind is EventKind => (EVENT_KINDS as readonly string[]).includes(kind));
        if (!on.length || on.length !== new Set(input.on ?? []).size) {
          throw new TriggerError(`${where}: an event trigger needs on: one or more of ${EVENT_KINDS.join(', ')}.`);
        }
        let path: string | null = null;
        if (input.path !== undefined && input.path !== null) {
          try {
            path = checkGlob(input.path);
          } catch (error) {
            if (error instanceof GlobError) throw new TriggerError(`${where}: ${error.message}`);
            throw error;
          }
        }
        const status = input.status ? [...new Set(input.status)].filter((value) => (TASK_STATUSES as readonly string[]).includes(value)) : null;
        if (status?.length && !on.some((kind) => TASK_EVENTS.includes(kind))) {
          throw new TriggerError(`${where}: status filters task events. Add task.created or task.status_changed to on, or leave status out.`);
        }
        return { id, kind: 'event', on, path, status: status?.length ? status : null };
      }
      case 'webhook':
        foreign(['cron', 'timeZone', 'on', 'path', 'status']);
        return { id, kind: 'webhook' };
      case 'plugin': {
        foreign(['cron', 'timeZone', 'on', 'path', 'status']);
        // Sent with only its id: kept as it is (an agent's update_routine keeps it so).
        if (kept?.kind === 'plugin' && input.accountId === undefined && input.event === undefined && input.conditions === undefined) return { ...kept, id };
        if (!isUuid(input.accountId)) throw new TriggerError(`${where}: a plugin trigger needs accountId: an app account of this workspace.`);
        if (!isPluginEvent(input.event)) throw new TriggerError(`${where}: a plugin trigger needs event, such as email.received.`);
        try {
          return { id, kind: 'plugin', accountId: input.accountId.toLowerCase(), event: input.event, conditions: normalizeConditions(input.conditions, input.event, where) };
        } catch (error) {
          if (error instanceof ConditionError) throw new TriggerError(error.message);
          throw error;
        }
      }
      case 'github': {
        foreign(['cron', 'timeZone', 'path', 'status']);
        // Kept with only its id, as a plugin trigger is: the tools' `on` has no GitHub events to send back.
        if (kept?.kind === 'github' && input.on === undefined) return { ...kept, id };
        const on = [...new Set(input.on ?? [])].filter((kind): kind is GithubTriggerEvent => (GITHUB_TRIGGER_EVENTS as readonly string[]).includes(kind));
        if (!on.length || on.length !== new Set(input.on ?? []).size) {
          throw new TriggerError(`${where}: a GitHub trigger needs on: ${GITHUB_TRIGGER_EVENTS.join(', ')} or both.`);
        }
        return { id, kind: 'github', on };
      }
    }
  });
}

/** The schedules' next slots, from `now`: after a resume, or a take-over. */
export function withNextSlots(triggers: readonly Trigger[], now: Date): Trigger[] {
  return triggers.map((trigger) =>
    trigger.kind === 'schedule' ? { ...trigger, nextAt: nextSlot(trigger.cron, trigger.timeZone, now)?.toISOString() ?? null } : trigger,
  );
}

/** The earliest next slot of the schedules, or null. */
export function nextRunOf(triggers: readonly Trigger[]): Date | null {
  const times = triggers.flatMap((trigger) => (trigger.kind === 'schedule' && trigger.nextAt ? [new Date(trigger.nextAt).getTime()] : []));
  return times.length ? new Date(Math.min(...times)) : null;
}

export const hasWebhook = (triggers: readonly Trigger[]) => triggers.some((trigger) => trigger.kind === 'webhook');

export const pluginTriggers = (triggers: readonly Trigger[]) => triggers.filter((trigger) => trigger.kind === 'plugin');
