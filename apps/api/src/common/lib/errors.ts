import { HttpException } from '@nestjs/common';
import { isPoolTimeout } from '../../database/lib/pg-pool.js';

/**
 * Error codes in `{ "error": { "code", "message" } }` (contracts/product-api.md).
 * `rate_limited` and `internal` are additions for 429 and 500 responses; `unavailable` is a 503
 * worth trying again in a moment (the agent queue is down).
 */
export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'conflict'
  | 'last_owner'
  | 'storage_unavailable'
  | 'unavailable'
  | 'rate_limited'
  | 'budget_spent'
  | 'run_budget_over_cap'
  | 'model_unpriced'
  | 'email_unverified'
  | 'no_model'
  | 'included_spent'
  | 'invalid_grant'
  | 'authorization_pending' | 'slow_down' | 'expired_token' | 'access_denied' | 'sandbox_time_spent' // runner sign-in codes (RFC 8628) and sandbox time (contracts/run-locations.md)
  | 'machines_off' | 'claude_code_unavailable' | 'signed_in' | 'terminal_open' | 'no_machine' | 'machine_signed_out' // a person's cloud machine (contracts/agent-runs.md)
  | 'workspace_suspended' // a workspace the server's admins suspended (contracts/product-api.md, "Suspended workspaces")
  | 'internal'
  // Otterflo Cloud's own codes, passed on as the cloud answered them (contracts/cloud-services.md, "The wire").
  | 'service_off'
  | 'instance_revoked'
  | 'server_mismatch'
  | 'upgrade_required'
  | 'plan_limit'
  | 'storage_in_use'
  // Billing (contracts/plans-and-billing.md): a top-up the card declined.
  | 'payment_failed'
  // Runs that start runs (contracts/agent-swarms.md, "Errors"): the helper tools' codes, also on REST.
  | 'helpers_off' | 'depth' | 'limit_total' | 'limit_retries' | 'helper_budget'
  | 'scope_overlap' | 'scope_outside' | 'scope_held' | 'agent_unavailable' | 'agent_off' | 'mode_above_lead'
  | 'team' | 'place' | 'plan_not_allowed' | 'ended' | 'stopped_by_person' | 'busy'
  // Memory (contracts/memory.md, "REST"): a file with no room for another fact, and a fact Otterflo never stores.
  | 'memory_full' | 'memory_refused'
  // Skills (contracts/skills.md, "REST"): a use of a skill the scan holds, and a skill past its limits.
  | 'skill_held' | 'skill_too_large'
  // Dictation (contracts/product-api.md, "Dictation"): a recording too long or too large, nothing to transcribe it with now,
  // an empty transcript, and a provider that couldn't transcribe it.
  | 'too_large' | 'dictation_unavailable' | 'nothing_heard' | 'transcription_failed'
  // Git parity, steps 2 to 4, listed once here so no two streams edit this list: a turn's changes and Undo this turn
  // (contracts/git-changes.md, "Errors"), people's GitHub accounts (contracts/github-accounts.md, "Errors") and pull
  // request review (contracts/pull-request-review.md, "Errors"). `not_built`: a stub's answer until its stream builds it.
  | 'run_active' | 'already_undone' | 'nothing_to_undo' | 'undo_unavailable' | 'not_pushed'
  | 'github_reconnect' | 'github_account_required' | 'github_no_access' | 'github_sso_required' | 'github_account_in_use'
  | 'method_not_allowed' | 'head_moved' | 'not_mergeable' | 'fork' | 'auto_merge_off' | 'nothing_to_wait_for' | 'draft_outdated' | 'no_conversation'
  | 'not_built';

/** An error with a contract code. Extra `details` are added next to `code` and `message`. */
export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super({ error: { code, message, ...details } }, status);
    // HttpException would otherwise name the message after the class.
    this.message = message;
  }
}

export const unauthorized = (message = 'Sign in, or send a workspace API key as a bearer token.') =>
  new AppError('unauthorized', message, 401);

export const forbidden = (message: string) => new AppError('forbidden', message, 403);

export const notFound = (message = 'Not found.') => new AppError('not_found', message, 404);

export const invalid = (message: string, details?: Record<string, unknown>) =>
  new AppError('invalid', message, 400, details);

export const conflict = (message: string, details?: Record<string, unknown>) =>
  new AppError('conflict', message, 409, details);

/** 409: the change would leave a workspace without an owner. */
export const lastOwner = (message = 'A workspace needs an owner. Make someone else an owner first.') =>
  new AppError('last_owner', message, 409);

export const rateLimited = (message = 'Too many requests. Slow down and try again.') =>
  new AppError('rate_limited', message, 429);

/**
 * 400: a desktop sign-in code that is wrong, used, expired, or doesn't match its verifier
 * (contracts/desktop.md, "Signing in"). One answer for all of them, as OAuth's `invalid_grant`.
 */
export const invalidGrant = (message = 'This sign-in code is not valid. Sign in from the app again.') =>
  new AppError('invalid_grant', message, 400);

export const storageUnavailable = (message = 'The storage service is unavailable. Try again shortly.') =>
  new AppError('storage_unavailable', message, 503);

/** 403: the caller's email address isn't verified yet (contracts/onboarding.md). */
export const emailUnverified = (message = 'Verify your email address first: enter the code we sent you.') =>
  new AppError('email_unverified', message, 403);

/** 409: the workspace has no model the built-in agent can use (contracts/onboarding.md). */
export const noModel = (message = 'This workspace has no model yet. Add one in Settings · Models.') => new AppError('no_model', message, 409);

/** 503: something the API needs (such as the agent queue) is down for a moment. Try again. */
export const unavailable = (message: string) => new AppError('unavailable', message, 503);

const CODE_BY_STATUS: Record<number, ErrorCode> = {
  400: 'invalid',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'not_found',
  409: 'conflict',
  413: 'invalid',
  415: 'invalid',
  422: 'invalid',
  429: 'rate_limited',
  // Better Auth's routes when the database pool is full (auth/lib/auth-pool.ts).
  503: 'unavailable',
};

export function codeForStatus(status: number): ErrorCode {
  return CODE_BY_STATUS[status] ?? (status >= 500 ? 'internal' : 'invalid');
}

export interface ErrorBody {
  status: number;
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

function firstMessage(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join('; ') || undefined;
  return undefined;
}

/** Better Auth's APIError, matched by shape so a second copy of the package still matches. */
function isBetterAuthError(error: unknown): error is { statusCode: number; message: string; body?: { message?: string } } {
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { name?: unknown }).name === 'APIError' &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  );
}

/** The status, code and message for anything a request can throw. */
/** A full database pool: no connection came free in time (database/lib/pg-pool.ts). */
function isDatabaseBusy(exception: unknown): boolean {
  return isPoolTimeout(exception) || (!!exception && typeof exception === 'object' && isPoolTimeout((exception as { cause?: unknown }).cause));
}

export function toErrorBody(exception: unknown): ErrorBody {
  // Worth trying again in a moment, not a failure of the request itself.
  if (isDatabaseBusy(exception)) return { status: 503, code: 'unavailable', message: 'The database is busy. Try again in a moment.' };
  if (exception instanceof AppError) {
    return {
      status: exception.getStatus(),
      code: exception.code,
      message: exception.message,
      details: exception.details,
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const message =
      (typeof response === 'object' && response !== null
        ? firstMessage((response as { message?: unknown }).message)
        : firstMessage(response)) ?? exception.message;
    return { status, code: codeForStatus(status), message: status >= 500 ? 'Something went wrong.' : message };
  }
  if (isBetterAuthError(exception)) {
    const status = exception.statusCode;
    return {
      status,
      code: codeForStatus(status),
      message: exception.body?.message ?? exception.message ?? 'Request failed.',
    };
  }
  // body-parser and other http-errors: { status, expose, message }.
  if (exception && typeof exception === 'object') {
    const { status, statusCode, expose, message, type } = exception as {
      status?: unknown;
      statusCode?: unknown;
      expose?: unknown;
      message?: unknown;
      type?: unknown;
    };
    const httpStatus = typeof status === 'number' ? status : typeof statusCode === 'number' ? statusCode : undefined;
    if (httpStatus && httpStatus >= 400 && httpStatus < 500 && expose !== false) {
      const text =
        type === 'entity.too.large'
          ? 'The request body is too large.'
          : type === 'entity.parse.failed'
            ? 'The request body is not valid JSON.'
            : typeof message === 'string'
              ? message
              : 'Bad request.';
      return { status: httpStatus, code: codeForStatus(httpStatus), message: text };
    }
  }
  return { status: 500, code: 'internal', message: 'Something went wrong.' };
}
