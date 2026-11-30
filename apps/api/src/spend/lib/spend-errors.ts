import { AppError, type ErrorCode } from '../../common/lib/errors.js';

/** The error codes spend adds (contracts/spend.md, "Starting a run"). */
export type SpendErrorCode = 'budget_spent' | 'run_budget_over_cap' | 'model_unpriced' | 'included_spent';

/** An AppError with one of spend's own codes, which the common ErrorCode list names. */
export function spendError(code: SpendErrorCode & ErrorCode, message: string, status: number, details: Record<string, unknown>): AppError {
  return new AppError(code, message, status, details);
}
