// Asking to go over a monthly budget (contracts/spend.md, "Asking to go over"): the shapes and
// rules of spend requests and grants, without the database. Framework-free with relative imports
// only, so entity files can use it.

import type { PermissionMode, RunBudget, RunMode, RunModel, RunWhere } from '../../runs/lib/run-types.js';
import type { Effort } from '../../runs/lib/effort.js';
import { AUTO_MODEL } from '../../model-providers/lib/routing-catalog.js';
import type { BudgetState } from './spend-types.js';

/**
 * How a request is stored. `deciding` is a request an owner or admin is answering now (its run is
 * starting); it reads as `pending`. A `pending` one past its `expiresAt` reads as `expired`.
 */
export const REQUEST_STATUSES = ['pending', 'deciding', 'allowed', 'raised', 'denied', 'expired'] as const;
export type StoredRequestStatus = (typeof REQUEST_STATUSES)[number];

/** A request's status as clients see it. */
export const SHOWN_REQUEST_STATUSES = ['pending', 'allowed', 'raised', 'denied', 'expired'] as const;
export type RequestStatus = (typeof SHOWN_REQUEST_STATUSES)[number];

/** What an owner or admin answers: let the one run go over, raise the budget for the month, or no. */
export const DECISIONS = ['allow', 'raise', 'deny'] as const;
export type Decision = (typeof DECISIONS)[number];

/** A grant is a raise of a budget for a month, or one run allowed past it. */
export const GRANT_KINDS = ['raise', 'allow_run'] as const;
export type GrantKind = (typeof GRANT_KINDS)[number];

/** What a request starts once it is allowed: a task run, or a chat message that starts one. */
export const REQUEST_KINDS = ['task', 'chat'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** How long a request waits for an answer. */
export const REQUEST_DAYS = 7;

/** A `deciding` request whose answer never finished (the API stopped) can be answered again after this. */
export const DECIDING_MS = 2 * 60_000;

/** What a stopped chat run is asked when it carries on: a message from its person. */
export const CARRY_ON = 'Carry on where you stopped.';

/** The run a request starts, as it was checked when the person asked. */
export interface TaskStart {
  kind: 'task';
  taskId: string;
  /** The task's title and folder when the person asked, for the approver's card. */
  title: string;
  folder: string;
  agent: { id: string; name: string };
  /** The model it was checked on: on Auto, Auto's default (`auto` says so). */
  model: RunModel;
  /** It starts on Auto (contracts/model-routing.md). Absent from requests before Auto: on `model`. */
  auto?: boolean;
  /** The effort it starts at. Absent from requests before effort: the defaults. */
  effort?: Effort;
  budget: RunBudget;
  mode: RunMode;
  where: RunWhere | null;
  /** The run plans first (contracts/agent-runs.md, "Plan first"). Absent on requests from before. */
  planFirst?: boolean;
  /** The run asks before every change (contracts/agent-runs.md, "Ask"). Absent without it. */
  permissionMode?: PermissionMode;
}

export interface ChatStart {
  kind: 'chat';
  chatId: string;
  /** The chat's title when the person asked: shown to them, never to the approver. */
  title: string | null;
  /** The message to send, which starts the run. */
  content: string;
  attachments: Array<{ nodeId: string }>;
  agent: { id: string; name: string };
  /** As TaskStart's. */
  model: RunModel;
  auto?: boolean;
  effort?: Effort;
  budget: RunBudget;
  /** The message's run plans first (contracts/agent-runs.md, "Plan first"). Absent on requests from before. */
  planFirst?: boolean;
  /** The message's run asks before every change (contracts/agent-runs.md, "Ask"). Absent without it. */
  permissionMode?: PermissionMode;
}

export type RequestStart = TaskStart | ChatStart;

/**
 * The model a run starts on again (a request's run, a stopped run carried on): Auto when the run
 * was on Auto, whose `model` is only Auto's default (contracts/model-routing.md), else its model.
 */
export function startModel(run: { model: RunModel; auto?: boolean | null }): RunModel {
  return run.auto ? { ...AUTO_MODEL } : { provider: run.model.provider, id: run.model.id };
}

/** The status a client sees. */
export function shownStatus(stored: StoredRequestStatus, expiresAt: Date, now: Date = new Date()): RequestStatus {
  if (stored === 'deciding') return 'pending';
  if (stored === 'pending' && expiresAt.getTime() <= now.getTime()) return 'expired';
  return stored;
}

/**
 * Budgets as one run's slices see them: a budget the run was allowed past counts its limit plus
 * the allowance (the run's person's single-run cap when it was allowed). Every other budget, and
 * every other run, sees the budget as it is.
 */
export function withAllowances<T extends Pick<BudgetState, 'budgetId' | 'limitCents'>>(budgets: readonly T[], allowances: ReadonlyMap<string, number>): T[] {
  return budgets.map((budget) => {
    const extra = allowances.get(budget.budgetId);
    return extra ? { ...budget, limitCents: budget.limitCents + extra } : budget;
  });
}
