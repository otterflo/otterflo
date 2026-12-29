// A change an agent makes in an account can be done and its answer lost: the mail server takes the
// email and goes quiet, the connect service's answer doesn't come through, a custom plugin's server
// hangs up. Then nobody can tell whether it was done, and the agent hears just that, never "try
// again": the email would go out twice. This file decides which it was, and has the words.
// Framework-free.
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { CustomPluginError } from './custom-plugin-error.js';
import { MailError } from './mail/mail-client.js';

/**
 * Whether a call that ended with `error` may have been done all the same. It surely wasn't when
 * | what ended it                | surely not done                                                          |
 * | ---------------------------- | ------------------------------------------------------------------------ |
 * | a refusal of ours            | always: it comes before anything goes out                                |
 * | the mail server              | it didn't have the whole message or change yet, or it answered no        |
 * | the connect service          | the request never left, or it was turned down (4xx, but no 408 or 409)   |
 * | a custom plugin's server     | never reached, or it turned the request down (`CustomPluginError.code`)   |
 * When in doubt, it may have been.
 */
export function mayBeDone(error: unknown): boolean {
  if (error instanceof ToolError || error instanceof AppError) return false;
  if (error instanceof MailError) return error.mayBeDone;
  if (error instanceof CustomPluginError) return codeMayBeDone(error.code);
  if (error instanceof CloudError) {
    if (error.notSent || error.code === 'not_linked') return false;
    // 408 gave up on it, and 409 says that this very call was made before.
    return error.status < 400 || error.status >= 500 || error.status === 408 || error.status === 409;
  }
  return true;
}

/** `plugin_calls.error_code` of a change whose answer was lost: what is told of it later goes by these. */
const LOST_CODES = new Set(['unreachable', 'unavailable', 'server_error', 'unsure']);

export const codeMayBeDone = (code: string | null): boolean => code !== null && LOST_CODES.has(code);

/** What an action keeps of a call that failed: a code, never words. One of LOST_CODES exactly when its answer was `lost`. */
export function errorCode(error: unknown, lost: boolean): string {
  // Ours, from before anything went out: why the connect service can't be used now.
  if (error instanceof AppError && typeof error.details?.reason === 'string') return error.details.reason;
  const code = (error as { code?: string }).code ?? 'failed';
  if (lost) return LOST_CODES.has(code) ? code : 'unsure';
  if (!LOST_CODES.has(code)) return code;
  if (error instanceof MailError) return error.busy ? 'mail_busy' : 'mail_unreachable';
  return 'cloud_unreachable';
}

/** What an agent hears of a change without an answer; `which` call of several it was. */
export const unanswered = (which: string | null = null): string =>
  which
    ? `No answer came back for ${which}, so nobody can tell whether it was done; any after it did not run. Tell the person you work for, and don't make that call again unless they ask.`
    : "No answer came back, so nobody can tell whether it was done. Tell the person you work for, and don't call it again unless they ask.";

/** The call that comes after `done` ones, of `all`; null when there is only one. */
export const nextCall = (done: number, all: number): string | null => (all > 1 ? `call ${done + 1} of ${all}` : null);

/** What an agent hears when it asks how a slow change went, and nobody says. */
export const NO_ANSWER_YET =
  'This call has no answer right now, so nobody can tell yet whether it was done. Ask for its answer again in a minute. ' +
  "If none comes, tell the person you work for, and don't run the API again unless they ask.";

/** The answers a slow call's own end can have: it surely wasn't done, or is no longer kept. Any other error is only about reading it. */
const OWN_ANSWERS = new Set(['invalid', 'account_needs_reconnect', 'missing_capability', 'account_rate_limited', 'not_found']);

export const isOwnAnswer = (error: unknown): boolean => error instanceof CloudError && !error.notSent && OWN_ANSWERS.has(error.code);
