// The IMAP form's checks (contracts/plugins.md, "IMAP mailboxes", "The checks"): what went
// wrong, as PrimaryAPI's reason and a plain sentence, and how the three checks chain. Pure: the
// clients pass in the steps and the errors their libraries throw. Never quotes the password,
// nor the server's own words.
import { MailError, type MailCheck, type MailCheckId, type MailCheckResult, type MailLogin, type MailProblem } from './mail-client.js';

export type MailServer = 'imap' | 'smtp';

/** What happened, finer than the problem: it picks the sentence. */
export type MailCause =
  | 'auth'
  | 'app_password'
  | 'imap_disabled'
  | 'rate_limited'
  | 'certificate'
  | 'no_starttls'
  | 'tls'
  | 'refused'
  | 'no_route'
  | 'not_found'
  | 'timeout'
  | 'closed'
  | 'private_host'
  | 'other';

export interface MailFailure {
  /** null: something the checks have no word for (an odd answer, a refused command). */
  problem: MailProblem | null;
  cause: MailCause;
}

/** A failure that already knows what it is: the host guard's, the fake client's. */
export class MailProblemError extends Error {
  constructor(
    readonly problem: MailProblem,
    readonly cause: MailCause,
    message: string = problem,
  ) {
    super(message);
    this.name = 'MailProblemError';
  }
}

const CAUSE_PROBLEM: Record<Exclude<MailCause, 'auth' | 'other'>, MailProblem> = {
  app_password: 'app_password_required',
  imap_disabled: 'imap_disabled',
  rate_limited: 'too_many_attempts',
  certificate: 'tls_error',
  no_starttls: 'tls_error',
  tls: 'tls_error',
  refused: 'unreachable',
  no_route: 'unreachable',
  not_found: 'unreachable',
  timeout: 'unreachable',
  closed: 'unreachable',
  private_host: 'host_not_allowed',
};

/** A failure from its cause, for the server it happened on. */
export function failureOf(cause: MailCause, server: MailServer): MailFailure {
  if (cause === 'other') return { problem: null, cause };
  if (cause === 'auth') return { problem: server === 'imap' ? 'imap_auth_failed' : 'smtp_auth_failed', cause };
  // An outgoing server has no IMAP to turn off: its refusal is a refused password.
  if (cause === 'imap_disabled' && server === 'smtp') return { problem: 'smtp_auth_failed', cause: 'auth' };
  return { problem: CAUSE_PROBLEM[cause], cause };
}

/* ───────────────────────────── reading library errors ───────────────────────────── */

interface ErrorFacts {
  codes: Set<string>;
  /** Messages and server text, only ever matched, never shown. */
  text: string;
  authFailed: boolean;
  tlsFailed: boolean;
  smtpCode: number | null;
  serverCode: string | null;
}

/** What imapflow, nodemailer and Node say about an error, through its causes. */
function factsOf(error: unknown): ErrorFacts {
  const facts: ErrorFacts = { codes: new Set(), text: '', authFailed: false, tlsFailed: false, smtpCode: null, serverCode: null };
  const seen = new Set<unknown>();
  const texts: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (!value || typeof value !== 'object' || seen.has(value) || depth > 4) return;
    seen.add(value);
    const e = value as Record<string, unknown>;
    for (const key of ['code', 'originalCode', 'errno'] as const) {
      if (typeof e[key] === 'string') facts.codes.add((e[key] as string).toUpperCase());
    }
    for (const key of ['message', 'responseText', 'response', 'serverResponseCode', 'reason'] as const) {
      if (typeof e[key] === 'string') texts.push(e[key] as string);
    }
    if (e.authenticationFailed === true) facts.authFailed = true;
    if (e.tlsFailed === true) facts.tlsFailed = true;
    if (typeof e.responseCode === 'number' && facts.smtpCode === null) facts.smtpCode = e.responseCode;
    if (typeof e.serverResponseCode === 'string' && facts.serverCode === null) facts.serverCode = e.serverResponseCode.toUpperCase();
    visit(e.cause, depth + 1);
    visit(e._err, depth + 1);
    visit(e.parserError, depth + 1);
  };
  visit(error, 0);
  facts.text = texts.join(' \n ');
  return facts;
}

const CERTIFICATE_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REVOKED',
  'CERT_UNTRUSTED',
  'CERT_REJECTED',
  'CERT_SIGNATURE_FAILURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_DECRYPT_CERT_SIGNATURE',
  'INVALID_CA',
  'HOSTNAME_MISMATCH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_CERT_ALTNAME_FORMAT',
]);
const NOT_FOUND_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL', 'EAI_NODATA', 'EDNS', 'ENODATA']);
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ETIMEOUT', 'ESOCKETTIMEDOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ABORT_ERR']);
const NO_ROUTE_CODES = new Set(['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN', 'EADDRNOTAVAIL']);
const CLOSED_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'NOCONNECTION', 'ECONNECTIONCLOSED', 'CLOSEDAFTERCONNECTTEXT', 'ECONNECTION']);
const AUTH_SMTP_CODES = new Set([530, 534, 535, 538]);
const AUTH_SERVER_CODES = new Set(['AUTHENTICATIONFAILED', 'AUTHORIZATIONFAILED', 'EXPIRED', 'PRIVACYREQUIRED', 'CONTACTADMIN', 'UNAVAILABLE']);

const APP_PASSWORD = /application[- ]specific password|app[- ]specific password|app password|\bWEBALERT\b|web ?login required|log ?in (?:via|with|through) (?:your |a )?web browser|5\.7\.9\b/i;
const IMAP_DISABLED = /not enabled for imap|imap (?:access |use )?(?:is )?(?:disabled|not enabled|turned off|not allowed)|enable (?:your account for )?imap/i;
const RATE_LIMITED = /too many|rate[- ]?limit|try again later|temporarily (?:blocked|locked|unavailable|suspended)|\blimit\b|throttl/i;
const NO_STARTTLS = /does not support starttls|upgrading connection with starttls|required starttls|starttls (?:is )?(?:not|un)available/i;
const CERTIFICATE = /certificate|self[- ]signed|altnames|unable to verify the first/i;
const TLS = /\b(?:ssl|tls)\b|handshake|wrong version number|secure (?:connection|channel)/i;

/** What a library error means for a mailbox's checks. */
export function classifyMailError(error: unknown, server: MailServer): MailFailure {
  if (error instanceof MailProblemError) return { problem: error.problem, cause: error.cause };
  const facts = factsOf(error);
  const codes = [...facts.codes];
  if (codes.some((code) => CERTIFICATE_CODES.has(code) || code.startsWith('ERR_TLS_CERT')) || (CERTIFICATE.test(facts.text) && !facts.authFailed)) {
    return failureOf('certificate', server);
  }
  if (NO_STARTTLS.test(facts.text)) return failureOf('no_starttls', server);
  const auth =
    facts.authFailed ||
    facts.codes.has('EAUTH') ||
    (facts.smtpCode !== null && AUTH_SMTP_CODES.has(facts.smtpCode)) ||
    (facts.serverCode !== null && AUTH_SERVER_CODES.has(facts.serverCode));
  if (auth) {
    if (APP_PASSWORD.test(facts.text)) return failureOf('app_password', server);
    if (IMAP_DISABLED.test(facts.text)) return failureOf('imap_disabled', server);
    if (facts.serverCode === 'LIMIT' || RATE_LIMITED.test(facts.text)) return failureOf('rate_limited', server);
    return failureOf('auth', server);
  }
  if (facts.codes.has('ETHROTTLE') || facts.serverCode === 'LIMIT' || (facts.smtpCode === 421 && RATE_LIMITED.test(facts.text))) {
    return failureOf('rate_limited', server);
  }
  if (facts.codes.has('ECONNREFUSED')) return failureOf('refused', server);
  if (codes.some((code) => NOT_FOUND_CODES.has(code))) return failureOf('not_found', server);
  if (codes.some((code) => TIMEOUT_CODES.has(code))) return failureOf('timeout', server);
  if (codes.some((code) => NO_ROUTE_CODES.has(code))) return failureOf('no_route', server);
  if (
    facts.tlsFailed ||
    facts.codes.has('ETLS') ||
    facts.codes.has('EPROTO') ||
    facts.codes.has('CLOSEDAFTERCONNECTTLS') ||
    codes.some((code) => code.startsWith('ERR_SSL_') || code.startsWith('ERR_TLS_')) ||
    TLS.test(facts.text)
  ) {
    return failureOf('tls', server);
  }
  if (codes.some((code) => CLOSED_CODES.has(code)) || facts.codes.has('ESOCKET')) return failureOf('closed', server);
  return { problem: null, cause: 'other' };
}

/* ───────────────────────────── sentences ───────────────────────────── */

/** The server a check or call talks to, as the sentences name it. */
export function serverOf(login: MailLogin, server: MailServer): { host: string; port: number; username: string } {
  const imapUser = login.imap.username ?? login.email;
  if (server === 'imap' || !login.smtp) return { host: login.imap.host, port: login.imap.port, username: imapUser };
  return { host: login.smtp.host, port: login.smtp.port, username: login.smtp.username ?? imapUser };
}

/** The plain sentence for a failure (W123's `problem`). */
export function failureSentence(failure: MailFailure, server: MailServer, login: MailLogin): string {
  const { host, port, username } = serverOf(login, server);
  switch (failure.cause) {
    case 'auth':
      return server === 'imap' ? `Wrong password for ${username}.` : `Wrong password for ${username} on ${host}.`;
    case 'app_password':
      return 'This server wants an app password. Make one in your mail settings.';
    case 'imap_disabled':
      return 'IMAP is turned off for this mailbox.';
    case 'rate_limited':
      return `${host} turned the sign-in away after too many tries. Wait a few minutes, then try again.`;
    case 'certificate':
      return `The certificate for ${host} isn't valid.`;
    case 'no_starttls':
      return `${host} doesn't offer a secure connection (STARTTLS) on port ${port}.`;
    case 'tls':
      return `${host} couldn't set up a secure connection on port ${port}.`;
    case 'refused':
      return `Port ${port} on ${host} is closed.`;
    case 'no_route':
      return `${host} can't be reached on port ${port}.`;
    case 'not_found':
      return `${host} couldn't be found.`;
    case 'timeout':
      return `${host} didn't answer on port ${port}.`;
    case 'closed':
      return `${host} closed the connection on port ${port}.`;
    case 'private_host':
      return `${host} isn't allowed: it is on a private network.`;
    case 'other':
      return `${host} answered in a way Otterflo couldn't use.`;
  }
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** The `inbox` check's detail: "1,204 emails · 6 folders". */
export function inboxDetail(emails: number, folders: number): string {
  return `${count(emails, 'email', 'emails')} · ${count(folders, 'folder', 'folders')}`;
}

/* ───────────────────────────── the checks ───────────────────────────── */

/** Each check's work: it returns its detail, or throws what went wrong. */
export interface MailCheckSteps {
  signIn: () => Promise<string>;
  inbox: () => Promise<string>;
  /** null without SMTP: `send` is skipped (`ok: null`). */
  send: (() => Promise<string>) | null;
}

const SERVER_OF: Record<MailCheckId, MailServer> = { sign_in: 'imap', inbox: 'imap', send: 'smtp' };

/**
 * Runs the checks in order. A failed one stops the next ones (`ok: null`); the result's reason
 * is the failed one's. Something with no reason of its own counts as `unreachable`.
 */
export async function runMailChecks(login: MailLogin, steps: MailCheckSteps): Promise<MailCheckResult> {
  const plan: Array<[MailCheckId, (() => Promise<string>) | null]> = [
    ['sign_in', steps.signIn],
    ['inbox', steps.inbox],
    ['send', steps.send],
  ];
  const checks: MailCheck[] = [];
  let reason: MailProblem | null = null;
  for (const [id, step] of plan) {
    if (reason || !step) {
      checks.push({ id, ok: null, detail: null, problem: null });
      continue;
    }
    try {
      checks.push({ id, ok: true, detail: await step(), problem: null });
    } catch (error) {
      const server = SERVER_OF[id];
      const failure = classifyMailError(error, server);
      reason = failure.problem ?? 'unreachable';
      checks.push({ id, ok: false, detail: null, problem: failureSentence(failure, server, login) });
    }
  }
  return { ok: reason === null, reason, checks };
}

/* ───────────────────────────── errors of calls ───────────────────────────── */

const AUTH_PROBLEMS = new Set<MailProblem>(['imap_auth_failed', 'smtp_auth_failed', 'app_password_required', 'imap_disabled']);

/**
 * A call's failure as run() throws it: a refused login is 'auth_failed' (the account needs a
 * new password), a server out of reach or busy 'unreachable', anything else 'failed'. Whether it
 * may have been done all the same is the call's to say, not the error's.
 */
export function mailErrorOf(error: unknown, server: MailServer, login: MailLogin): MailError {
  if (error instanceof MailError) return error;
  const failure = classifyMailError(error, server);
  const sentence = failureSentence(failure, server, login);
  if (failure.problem && AUTH_PROBLEMS.has(failure.problem)) return new MailError('auth_failed', sentence);
  if (failure.problem === 'unreachable') return new MailError('unreachable', sentence);
  if (failure.problem === 'too_many_attempts') return new MailError('unreachable', sentence, false, true);
  if (failure.problem) return new MailError('failed', sentence);
  return new MailError('failed', `${serverOf(login, server).host} couldn't finish the call.`);
}
