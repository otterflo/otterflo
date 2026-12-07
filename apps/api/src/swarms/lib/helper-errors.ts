// The helper tools' errors (contracts/agent-swarms.md, "Errors"): a code and a plain message the
// agent can act on. The MCP tools put the code in `_meta.otterflo.error`; REST answers carry it as
// any error's `code`. Framework-free.
import { AppError, type ErrorCode } from '../../common/lib/errors.js';

export const HELPER_ERROR_CODES = [
  'helpers_off',
  'depth',
  'limit_total',
  'limit_retries',
  'helper_budget',
  'scope_overlap',
  'scope_outside',
  'scope_held',
  'agent_unavailable',
  'agent_off',
  'mode_above_lead',
  'team',
  'place',
  'plan_not_allowed',
  'not_found',
  'ended',
  'stopped_by_person',
  'busy',
] as const satisfies readonly ErrorCode[];
export type HelperErrorCode = (typeof HELPER_ERROR_CODES)[number];

/** The start checks of spend and run locations pass their own codes through as they are. */
export const PASSED_START_CODES = ['budget_spent', 'included_spent', 'sandbox_time_spent', 'model_unpriced'] as const satisfies readonly ErrorCode[];

/** Each code's HTTP status, for the REST routes. */
const STATUS: Record<HelperErrorCode, number> = {
  helpers_off: 403,
  depth: 403,
  limit_total: 409,
  limit_retries: 409,
  helper_budget: 403,
  scope_overlap: 409,
  scope_outside: 400,
  scope_held: 409,
  agent_unavailable: 400,
  agent_off: 400,
  mode_above_lead: 403,
  team: 403,
  place: 409,
  plan_not_allowed: 403,
  not_found: 404,
  ended: 409,
  stopped_by_person: 409,
  busy: 429,
};

/** An error of a helper tool, with its contract code. */
export function helperError(code: HelperErrorCode, message: string, details?: Record<string, unknown>): AppError {
  return new AppError(code, message, STATUS[code], details);
}

/** Whether an error carries one of the codes a helper tool answers with (its own, or a start check's). */
export function isHelperToolError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    ((HELPER_ERROR_CODES as readonly string[]).includes(error.code) || (PASSED_START_CODES as readonly string[]).includes(error.code))
  );
}

/** What a part of helpers that isn't built yet answers, rather than half working. */
export function notBuilt(what: string): AppError {
  return new AppError('unavailable', `${what} isn't built on this server yet.`, 503);
}
