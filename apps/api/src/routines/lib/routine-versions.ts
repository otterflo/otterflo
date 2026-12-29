// The record of a routine's changes (contracts/routines.md, "Changes"): what a change is, in the shape
// PATCH takes, and the one place that writes it. Every writer of a routine calls it, in the
// transaction of its change and under the routine's lock (routine-lock.ts). Framework-free, so the
// plugins and tasks modules call it too.
import type { EntityManager } from 'typeorm';
import { type Actor, actorAgent } from '../../auth/lib/actor.js';
import type { Routine } from '../entities/routine.entity.js';
import type { KeeperInput, LaneInput } from './lanes.js';
import { LIMITS, type PausedReason, type RoutineBudget, type Trigger } from './routine-types.js';
import type { TriggerInput } from './triggers.js';

/** Held in code, not by the table, so a later version can add one. */
export const VERSION_KINDS = ['created', 'changed', 'paused', 'resumed', 'taken_over'] as const;
export type VersionKind = (typeof VERSION_KINDS)[number];

/** Who changed a routine. All null: Otterflo itself (three failures, an owner who left, a disconnected account). */
export interface ChangedBy {
  userId: string | null;
  /** The agent that did it for them. */
  agent: { id: string; name: string } | null;
  /** That agent's run, and the chat it worked in. */
  runId: string | null;
  chatId: string | null;
}

export const BY_OTTERFLO: ChangedBy = { userId: null, agent: null, runId: null, chatId: null };

/** A change the caller makes themselves: with a key, the key's for them. */
export const byActor = (actor: Actor): ChangedBy => ({ userId: actor.userId, agent: actorAgent(actor), runId: actor.run?.id ?? null, chatId: null });

/** What a routine does, field by field as PATCH takes it: sending a version's `before` undoes it. */
export interface RoutineFields {
  name: string;
  description: string;
  folder: { teamId: string; projectId: string | null };
  agent: { id: string; model: { provider: string; id: string }; effort: string | null; where: string | null };
  mode: Routine['mode'];
  planFirst: boolean;
  budget: Partial<RoutineBudget>;
  instruction: string;
  action: { kind: 'chat' } | { kind: 'task'; title: string; description: string; status: string };
  triggers: TriggerInput[];
  limits: { maxRunsPerDay?: number; maxLanesAtOnce?: number; maxHelpers?: number };
  lanes: LaneInput[];
  keeper: KeeperInput | null;
}

/** A version's field: PATCH's, or a webhook's secret that was replaced (which is said, never shown). */
export type VersionField = keyof RoutineFields | 'webhookSecret';

export interface RoutineChange {
  fields: VersionField[];
  before: Partial<RoutineFields> | null;
  after: Partial<RoutineFields> | null;
}

/** A replaced webhook secret: that it happened, and nothing of either secret. */
export const SECRET_REPLACED: RoutineChange = { fields: ['webhookSecret'], before: null, after: null };

export type DescribedRoutine = Pick<
  Routine,
  | 'name'
  | 'description'
  | 'teamId'
  | 'projectId'
  | 'agent'
  | 'mode'
  | 'planFirst'
  | 'budget'
  | 'instruction'
  | 'action'
  | 'triggers'
  | 'maxRunsPerDay'
  | 'maxLanesAtOnce'
  | 'maxHelpers'
  | 'lanes'
  | 'keeper'
>;

/** A trigger as PATCH takes it: no next slot, and no webhook id or address. */
export function triggerInput(trigger: Trigger): TriggerInput {
  switch (trigger.kind) {
    case 'schedule':
      return { id: trigger.id, kind: trigger.kind, cron: trigger.cron, timeZone: trigger.timeZone };
    case 'event':
      return { id: trigger.id, kind: trigger.kind, on: [...trigger.on], path: trigger.path, status: trigger.status ? [...trigger.status] : null };
    case 'webhook':
      return { id: trigger.id, kind: trigger.kind };
    case 'github':
      return { id: trigger.id, kind: trigger.kind, on: [...trigger.on] };
    case 'plugin':
      return {
        id: trigger.id,
        kind: trigger.kind,
        accountId: trigger.accountId,
        event: trigger.event,
        conditions: trigger.conditions.map((condition) => ({ field: condition.field, op: condition.op, values: [...condition.values] })),
      };
  }
}

/** Everything a routine does, field by field. Its state, next slots, chat and failures aren't what it does. */
export function describeRoutine(row: DescribedRoutine): RoutineFields {
  return {
    name: row.name,
    description: row.description,
    folder: { teamId: row.teamId, projectId: row.projectId },
    agent: { id: row.agent.id, model: { provider: row.agent.model.provider, id: row.agent.model.id }, effort: row.agent.effort ?? null, where: row.agent.where ?? null },
    mode: row.mode,
    planFirst: row.planFirst === true,
    budget: { maxCostCents: row.budget?.maxCostCents ?? null, maxMinutes: row.budget?.maxMinutes ?? null },
    instruction: row.instruction,
    action:
      row.action.kind === 'chat' ? { kind: 'chat' } : { kind: 'task', title: row.action.title, description: row.action.description, status: row.action.status },
    triggers: row.triggers.map(triggerInput),
    limits: { maxRunsPerDay: row.maxRunsPerDay, maxLanesAtOnce: row.maxLanesAtOnce, maxHelpers: row.maxHelpers },
    lanes: row.lanes.map((lane) => ({
      id: lane.id,
      name: lane.name,
      folder: { teamId: lane.teamId },
      keeperId: lane.keeperId,
      inputs: lane.inputs.map((input) => ({ name: input.name, value: input.value })),
    })),
    keeper: row.keeper
      ? {
          userId: row.keeper.userId,
          backupUserId: row.keeper.backupUserId,
          deadline: row.keeper.deadline ? { time: row.keeper.deadline.time, day: row.keeper.deadline.day, timeZone: row.keeper.deadline.timeZone } : null,
        }
      : null,
  };
}

const FIELDS: ReadonlyArray<keyof RoutineFields> = [
  'name',
  'description',
  'folder',
  'agent',
  'mode',
  'planFirst',
  'budget',
  'instruction',
  'action',
  'triggers',
  'limits',
  'lanes',
  'keeper',
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether two descriptions are the same to the letter, ids and order too. */
export const sameFields = (a: RoutineFields, b: RoutineFields): boolean => same(a, b);

/** A field as it is compared: triggers and lanes sent again without their ids are the same ones, and triggers have no order. */
function compared(field: keyof RoutineFields, fields: RoutineFields): unknown {
  if (field === 'triggers') {
    return fields.triggers
      .map(({ id: _id, on, status, ...trigger }) => JSON.stringify({ ...trigger, on: on ? [...on].sort() : null, status: status ? [...status].sort() : null }))
      .sort();
  }
  if (field === 'lanes') return fields.lanes.map(({ id: _id, ...lane }) => lane);
  return fields[field];
}

/** The parts of an object that differ: the money without the minutes that stayed. */
function changedParts<T extends object>(from: T, to: T): { before: Partial<T>; after: Partial<T> } {
  const keys = (Object.keys(to) as Array<keyof T>).filter((key) => !same(from[key], to[key]));
  const pick = (source: T) => Object.fromEntries(keys.map((key) => [key, source[key]])) as Partial<T>;
  return { before: pick(from), after: pick(to) };
}

/** What changed from one description to the next, only the fields that did; null when nothing did. */
export function changeBetween(from: RoutineFields, to: RoutineFields): RoutineChange | null {
  const fields = FIELDS.filter((field) => !same(compared(field, from), compared(field, to)));
  if (!fields.length) return null;
  const before: Partial<Record<keyof RoutineFields, unknown>> = {};
  const after: Partial<Record<keyof RoutineFields, unknown>> = {};
  for (const field of fields) {
    // PATCH merges these two over what the routine has, so the parts that stayed are left out.
    const parts = field === 'budget' ? changedParts(from.budget, to.budget) : field === 'limits' ? changedParts(from.limits, to.limits) : null;
    before[field] = parts ? parts.before : from[field];
    after[field] = parts ? parts.after : to[field];
  }
  return { fields, before: before as Partial<RoutineFields>, after: after as Partial<RoutineFields> };
}

/** A change to record. */
export interface NewVersion {
  /** The routine as it is after the change: `teamId` is the folder it is in then. */
  routine: Pick<Routine, 'id' | 'workspaceId' | 'teamId'>;
  kind: VersionKind;
  by: ChangedBy;
  /** Why it was paused. */
  reason?: PausedReason | null;
  /** For `changed`. */
  change?: RoutineChange | null;
}

/**
 * Records a change and answers its number, 1, 2, 3 per routine. In the transaction of the change,
 * which holds the routine's lock: two changes never take one number, and their times follow their
 * numbers. The newest LIMITS.versionsKept stay.
 */
export async function recordVersion(manager: Pick<EntityManager, 'query'>, version: NewVersion): Promise<number> {
  const { routine, by } = version;
  const change = version.change ?? { fields: [], before: null, after: null };
  const rows: Array<{ version: number }> = await manager.query(
    `INSERT INTO "routine_versions" ("routine_id", "workspace_id", "team_id", "version", "kind", "reason", "changed_by", "agent", "run_id", "chat_id",
       "fields", "before", "after", "created_at")
     SELECT $1::uuid, $2::uuid, $3::uuid, COALESCE(max("version"), 0) + 1, $4::text, $5::text, $6::uuid, $7::jsonb, $8::uuid, $9::uuid,
       $10::text[], $11::jsonb, $12::jsonb, clock_timestamp()
     FROM "routine_versions" WHERE "routine_id" = $1::uuid
     RETURNING "version"`,
    [
      routine.id,
      routine.workspaceId,
      routine.teamId,
      version.kind,
      version.reason ?? null,
      by.userId,
      by.agent ? JSON.stringify({ id: by.agent.id, name: by.agent.name }) : null,
      by.runId,
      by.chatId,
      change.fields,
      change.before ? JSON.stringify(change.before) : null,
      change.after ? JSON.stringify(change.after) : null,
    ],
  );
  const made = rows[0]!.version;
  if (made > LIMITS.versionsKept) {
    await manager.query(`DELETE FROM "routine_versions" WHERE "routine_id" = $1 AND "version" <= $2`, [routine.id, made - LIMITS.versionsKept]);
  }
  return made;
}
