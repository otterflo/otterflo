import { describe, expect, it } from 'vitest';
import { CloudError, notLinked } from '../../../cloud/lib/cloud-wire.js';
import { conflict } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import { CustomPluginError } from '../custom-plugin-error.js';
import { codeMayBeDone, errorCode, isOwnAnswer, mayBeDone, nextCall, NO_ANSWER_YET, unanswered } from '../lost-answers.js';
import { MailError } from '../mail/mail-client.js';

const cloud = (status: number, code: string, notSent = false) => new CloudError(status, code, 'No.', null, null, null, notSent);

/** What ended a call, whether it may have been done all the same, and the code its action keeps. */
const CASES: Array<[string, unknown, boolean, string]> = [
  ['a refusal of ours', new ToolError('No.'), false, 'failed'],
  ['the server isn’t linked', conflict('Not linked.'), false, 'conflict'],
  ['plugins this server can’t use now', conflict('Off.', { reason: 'service_off' }), false, 'service_off'],
  // The mail server
  ['a mail server that was never reached', new MailError('unreachable', 'No.'), false, 'mail_unreachable'],
  ['a mail server that turns sign-ins away for now', new MailError('unreachable', 'No.', false, true), false, 'mail_busy'],
  ['a refused sign-in to the mailbox', new MailError('auth_failed', 'No.'), false, 'auth_failed'],
  ['an input the mailbox can’t take', new MailError('bad_input', 'No.'), false, 'bad_input'],
  ['a mail server that failed before it had the email', new MailError('failed', 'No.'), false, 'failed'],
  ['a mail server that went quiet with the whole email', new MailError('unreachable', 'No.', true), true, 'unreachable'],
  ['a mail server that failed with the whole email', new MailError('failed', 'No.', true), true, 'unsure'],
  // The connect service
  ['the connect service was never reached', cloud(0, 'unreachable', true), false, 'cloud_unreachable'],
  ['it failed before the call was sent', cloud(503, 'unavailable', true), false, 'cloud_unreachable'],
  ['no link', notLinked(), false, 'not_linked'],
  ['an input it refused', cloud(400, 'invalid'), false, 'invalid'],
  ['a sign-in it refused', cloud(401, 'unauthorized'), false, 'unauthorized'],
  ['a permission the account lacks', cloud(403, 'missing_capability'), false, 'missing_capability'],
  ['an account to connect again', cloud(403, 'account_needs_reconnect'), false, 'account_needs_reconnect'],
  ['plugins turned off', cloud(403, 'service_off'), false, 'service_off'],
  ['the plan’s limit', cloud(403, 'plan_limit'), false, 'plan_limit'],
  ['nothing there', cloud(404, 'not_found'), false, 'not_found'],
  ['an input that doesn’t fit', cloud(422, 'invalid'), false, 'invalid'],
  ['an account the provider limits', cloud(429, 'account_rate_limited'), false, 'account_rate_limited'],
  ['its answer didn’t come through', cloud(0, 'unreachable'), true, 'unreachable'],
  ['its answer can’t be read', cloud(200, 'unreachable'), true, 'unreachable'],
  ['a redirect', cloud(302, 'redirect'), true, 'unsure'],
  ['it gave up waiting', cloud(408, 'failed'), true, 'unsure'],
  ['this very call was made before', cloud(409, 'conflict'), true, 'unsure'],
  ['it failed itself', cloud(500, 'internal'), true, 'unsure'],
  ['a proxy before it failed', cloud(502, 'unavailable'), true, 'unavailable'],
  ['the provider failed or took too long', cloud(503, 'unavailable'), true, 'unavailable'],
  // A custom plugin's server
  ['a plugin whose server was never reached', new CustomPluginError('plugin_unreachable', 'No.'), false, 'plugin_unreachable'],
  ['a plugin that asks for a new sign-in', new CustomPluginError('account_needs_reconnect', 'No.'), false, 'account_needs_reconnect'],
  ['a plugin whose server went quiet', new CustomPluginError('server_error', 'No.'), true, 'server_error'],
  // Anything nobody thought of
  ['any other error', new Error('odd'), true, 'unsure'],
];

describe('mayBeDone', () => {
  it.each(CASES)('%s', (_what, error, lost, code) => {
    expect(mayBeDone(error)).toBe(lost);
    expect(errorCode(error, lost)).toBe(code);
    // What is told of it later goes by the code alone.
    expect(codeMayBeDone(code)).toBe(lost);
  });

  it('claims nothing for an action without an error, or one that never ran', () => {
    for (const code of [null, '', 'no_longer_allowed', 'task_team', 'too_big', 'workspace_suspended', 'tool_error', 'plugin_unreachable']) expect(codeMayBeDone(code), String(code)).toBe(false);
  });
});

describe('isOwnAnswer', () => {
  it('knows how a slow call ended from a failure to read it', () => {
    for (const one of [cloud(400, 'invalid'), cloud(403, 'missing_capability'), cloud(403, 'account_needs_reconnect'), cloud(429, 'account_rate_limited'), cloud(404, 'not_found')]) expect(isOwnAnswer(one), one.code).toBe(true);
    // Turned down or not, these say nothing about the call itself.
    for (const one of [cloud(0, 'unreachable'), cloud(0, 'unreachable', true), cloud(401, 'unauthorized'), notLinked(), cloud(403, 'service_off'), cloud(403, 'plan_limit'), cloud(429, 'rate_limited'), cloud(500, 'internal'), cloud(503, 'unavailable'), conflict('Off.')]) {
      expect(isOwnAnswer(one)).toBe(false);
    }
  });
});

describe('unanswered', () => {
  it('says that nobody knows, and leaves another try to the person', () => {
    expect(unanswered(nextCall(0, 1))).toBe("No answer came back, so nobody can tell whether it was done. Tell the person you work for, and don't call it again unless they ask.");
    expect(unanswered(nextCall(1, 3))).toBe(
      "No answer came back for call 2 of 3, so nobody can tell whether it was done; any after it did not run. Tell the person you work for, and don't make that call again unless they ask.",
    );
    // A slow one's answer can be asked for again, which makes nothing twice.
    expect(NO_ANSWER_YET).toBe(
      "This call has no answer right now, so nobody can tell yet whether it was done. Ask for its answer again in a minute. If none comes, tell the person you work for, and don't run the API again unless they ask.",
    );
    for (const words of [unanswered(), unanswered('call 1 of 2'), NO_ANSWER_YET]) expect(words).not.toMatch(/try again/i);
  });
});
