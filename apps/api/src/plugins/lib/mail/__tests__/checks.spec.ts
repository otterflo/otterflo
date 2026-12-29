import { describe, expect, it, vi } from 'vitest';
import {
  classifyMailError,
  failureSentence,
  inboxDetail,
  mailErrorOf,
  MailProblemError,
  runMailChecks,
  type MailServer,
} from '../checks.js';
import { MailError, type MailLogin } from '../mail-client.js';

const login: MailLogin = {
  email: 'sales@acme.example',
  password: 'hunter2-secret',
  imap: { host: 'imap.acme.example', port: 993, security: 'tls' },
  smtp: { host: 'smtp.acme.example', port: 465, security: 'tls' },
};

const error = (message: string, fields: Record<string, unknown> = {}) => Object.assign(new Error(message), fields);

/** What imapflow throws when LOGIN is refused. */
const refusedLogin = (response: string, serverResponseCode = 'AUTHENTICATIONFAILED') =>
  error('Authentication failed', { authenticationFailed: true, serverResponseCode, response });

const describeError = (e: unknown, server: MailServer) => {
  const failure = classifyMailError(e, server);
  return { problem: failure.problem, sentence: failureSentence(failure, server, login) };
};

describe('classifyMailError and its sentences', () => {
  it.each([
    ['a refused IMAP login', refusedLogin('NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)'), 'imap', 'imap_auth_failed', 'Wrong password for sales@acme.example.'],
    [
      'an app password asked for',
      refusedLogin('NO [ALERT] Application-specific password required: https://support.example/answer (Failure)', 'ALERT'),
      'imap',
      'app_password_required',
      'This server wants an app password. Make one in your mail settings.',
    ],
    [
      'IMAP turned off',
      refusedLogin('NO [ALERT] Your account is not enabled for IMAP use. Please enable your account for IMAP access. (Failure)', 'ALERT'),
      'imap',
      'imap_disabled',
      'IMAP is turned off for this mailbox.',
    ],
    [
      'too many sign-ins',
      refusedLogin('NO [LIMIT] Too many login attempts, try again later', 'LIMIT'),
      'imap',
      'too_many_attempts',
      'imap.acme.example turned the sign-in away after too many tries. Wait a few minutes, then try again.',
    ],
    [
      'a refused SMTP login',
      error('Invalid login: 535 5.7.8 Authentication credentials invalid', { code: 'EAUTH', responseCode: 535, response: '535 5.7.8 Authentication credentials invalid' }),
      'smtp',
      'smtp_auth_failed',
      'Wrong password for sales@acme.example on smtp.acme.example.',
    ],
    [
      'an SMTP app password asked for',
      error('Invalid login', { code: 'EAUTH', responseCode: 534, response: '534-5.7.9 Application-specific password required.' }),
      'smtp',
      'app_password_required',
      'This server wants an app password. Make one in your mail settings.',
    ],
    ['a self-signed certificate', error('self-signed certificate', { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), 'imap', 'tls_error', "The certificate for imap.acme.example isn't valid."],
    [
      'a certificate for another name',
      error("Hostname/IP does not match certificate's altnames", { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }),
      'imap',
      'tls_error',
      "The certificate for imap.acme.example isn't valid.",
    ],
    [
      "an expired certificate behind nodemailer's code",
      error('certificate has expired', { code: 'ESOCKET', originalCode: 'CERT_HAS_EXPIRED' }),
      'smtp',
      'tls_error',
      "The certificate for smtp.acme.example isn't valid.",
    ],
    ['no STARTTLS', error('Server does not support STARTTLS', { tlsFailed: true }), 'imap', 'tls_error', "imap.acme.example doesn't offer a secure connection (STARTTLS) on port 993."],
    ['a closed port', error('connect ECONNREFUSED 203.0.113.10:993', { code: 'ECONNREFUSED' }), 'imap', 'unreachable', 'Port 993 on imap.acme.example is closed.'],
    [
      "a closed port behind nodemailer's code",
      error('connect ECONNREFUSED 203.0.113.10:465', { code: 'ESOCKET', originalCode: 'ECONNREFUSED' }),
      'smtp',
      'unreachable',
      'Port 465 on smtp.acme.example is closed.',
    ],
    ['an unknown name', error('getaddrinfo ENOTFOUND imap.acme.example', { code: 'ENOTFOUND' }), 'imap', 'unreachable', "imap.acme.example couldn't be found."],
    ['a timeout', error('Connection timed out', { code: 'CONNECT_TIMEOUT' }), 'imap', 'unreachable', "imap.acme.example didn't answer on port 993."],
    ['no route', error('connect EHOSTUNREACH', { code: 'EHOSTUNREACH' }), 'imap', 'unreachable', "imap.acme.example can't be reached on port 993."],
    ['a dropped connection', error('Connection not available', { code: 'NoConnection' }), 'imap', 'unreachable', 'imap.acme.example closed the connection on port 993.'],
    ['a private host', new MailProblemError('host_not_allowed', 'private_host'), 'imap', 'host_not_allowed', "imap.acme.example isn't allowed: it is on a private network."],
    ['a private SMTP host', new MailProblemError('host_not_allowed', 'private_host'), 'smtp', 'host_not_allowed', "smtp.acme.example isn't allowed: it is on a private network."],
  ] as const)('%s', (_name, e, server, problem, sentence) => {
    expect(describeError(e, server)).toEqual({ problem, sentence });
  });

  it('reads causes nested in the error', () => {
    const wrapped = error('Upgrade failed', { cause: error('unable to verify the first certificate', { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
    expect(classifyMailError(wrapped, 'imap')).toEqual({ problem: 'tls_error', cause: 'certificate' });
  });

  it('has no word for something it does not know', () => {
    expect(classifyMailError(new Error('Unexpected response'), 'imap')).toEqual({ problem: null, cause: 'other' });
    expect(classifyMailError('a string', 'imap')).toEqual({ problem: null, cause: 'other' });
  });

  it('uses the IMAP username, and the SMTP one when it differs', () => {
    const other: MailLogin = {
      ...login,
      imap: { ...login.imap, username: 'sales' },
      smtp: { host: 'smtp.acme.example', port: 587, security: 'starttls', username: 'outgoing' },
    };
    expect(failureSentence({ problem: 'imap_auth_failed', cause: 'auth' }, 'imap', other)).toBe('Wrong password for sales.');
    expect(failureSentence({ problem: 'smtp_auth_failed', cause: 'auth' }, 'smtp', other)).toBe('Wrong password for outgoing on smtp.acme.example.');
    expect(failureSentence({ problem: 'unreachable', cause: 'refused' }, 'smtp', other)).toBe('Port 587 on smtp.acme.example is closed.');
  });
});

describe('inboxDetail', () => {
  it('counts emails and folders', () => {
    expect(inboxDetail(1204, 6)).toBe('1,204 emails · 6 folders');
    expect(inboxDetail(1, 1)).toBe('1 email · 1 folder');
    expect(inboxDetail(0, 3)).toBe('0 emails · 3 folders');
  });
});

describe('runMailChecks', () => {
  it('passes all three', async () => {
    const result = await runMailChecks(login, {
      signIn: async () => 'imap.acme.example',
      inbox: async () => inboxDetail(1204, 6),
      send: async () => 'smtp.acme.example',
    });
    expect(result).toEqual({
      ok: true,
      reason: null,
      checks: [
        { id: 'sign_in', ok: true, detail: 'imap.acme.example', problem: null },
        { id: 'inbox', ok: true, detail: '1,204 emails · 6 folders', problem: null },
        { id: 'send', ok: true, detail: 'smtp.acme.example', problem: null },
      ],
    });
  });

  it('skips send without SMTP', async () => {
    const result = await runMailChecks(login, { signIn: async () => 'imap.acme.example', inbox: async () => '3 emails · 5 folders', send: null });
    expect(result.ok).toBe(true);
    expect(result.checks[2]).toEqual({ id: 'send', ok: null, detail: null, problem: null });
  });

  it('stops at a failed sign-in', async () => {
    const inbox = vi.fn(async () => 'never');
    const send = vi.fn(async () => 'never');
    const result = await runMailChecks(login, { signIn: async () => Promise.reject(refusedLogin('NO Invalid credentials')), inbox, send });
    expect(result).toEqual({
      ok: false,
      reason: 'imap_auth_failed',
      checks: [
        { id: 'sign_in', ok: false, detail: null, problem: 'Wrong password for sales@acme.example.' },
        { id: 'inbox', ok: null, detail: null, problem: null },
        { id: 'send', ok: null, detail: null, problem: null },
      ],
    });
    expect(inbox).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('stops at a failed inbox', async () => {
    const send = vi.fn(async () => 'never');
    const result = await runMailChecks(login, {
      signIn: async () => 'imap.acme.example',
      inbox: async () => Promise.reject(error('Connection not available', { code: 'NoConnection' })),
      send,
    });
    expect(result.reason).toBe('unreachable');
    expect(result.checks.map((c) => c.ok)).toEqual([true, false, null]);
    expect(send).not.toHaveBeenCalled();
  });

  it('says why send failed', async () => {
    const result = await runMailChecks(login, {
      signIn: async () => 'imap.acme.example',
      inbox: async () => '3 emails · 5 folders',
      send: async () => Promise.reject(error('Invalid login', { code: 'EAUTH', responseCode: 535 })),
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('smtp_auth_failed');
    expect(result.checks[2]).toEqual({ id: 'send', ok: false, detail: null, problem: 'Wrong password for sales@acme.example on smtp.acme.example.' });
  });

  it('counts an unknown failure as unreachable', async () => {
    const result = await runMailChecks(login, { signIn: async () => Promise.reject(new Error('Unexpected response')), inbox: async () => '', send: null });
    expect(result.reason).toBe('unreachable');
    expect(result.checks[0]!.problem).toBe("imap.acme.example answered in a way Otterflo couldn't use.");
  });
});

describe('mailErrorOf', () => {
  it('maps a failure to the code run() throws', () => {
    expect(mailErrorOf(refusedLogin('NO Invalid credentials'), 'imap', login)).toMatchObject({ code: 'auth_failed', message: 'Wrong password for sales@acme.example.' });
    expect(mailErrorOf(error('Invalid login', { code: 'EAUTH' }), 'smtp', login).code).toBe('auth_failed');
    expect(mailErrorOf(refusedLogin('NO [ALERT] Application-specific password required', 'ALERT'), 'imap', login).code).toBe('auth_failed');
    expect(mailErrorOf(error('refused', { code: 'ECONNREFUSED' }), 'imap', login)).toMatchObject({ code: 'unreachable', message: 'Port 993 on imap.acme.example is closed.' });
    expect(mailErrorOf(refusedLogin('NO [LIMIT] Too many', 'LIMIT'), 'imap', login).code).toBe('unreachable');
    expect(mailErrorOf(error('bad', { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), 'imap', login).code).toBe('failed');
    expect(mailErrorOf(new MailProblemError('host_not_allowed', 'private_host'), 'imap', login).code).toBe('failed');
    expect(mailErrorOf(new Error('Unexpected response'), 'imap', login)).toMatchObject({ code: 'failed', message: "imap.acme.example couldn't finish the call." });
  });

  it('leaves it to the call to say whether it may have been done, and tells a busy server from one out of reach', () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'EDNS', 'ETIMEDOUT', 'ECONNRESET']) {
      expect(mailErrorOf(error('Connection closed unexpectedly', { code }), 'smtp', login), code).toMatchObject({ code: 'unreachable', mayBeDone: false, busy: false });
    }
    expect(mailErrorOf(error('Too many failed logins, try again later', { code: 'EAUTH' }), 'smtp', login)).toMatchObject({ code: 'unreachable', mayBeDone: false, busy: true });
  });

  it('passes a MailError through', () => {
    const mine = new MailError('bad_input', 'No.');
    expect(mailErrorOf(mine, 'imap', login)).toBe(mine);
  });

  it('never repeats the password, even when the library does', () => {
    const leaky = refusedLogin(`NO LOGIN sales@acme.example ${login.password} refused`);
    Object.assign(leaky, { executedCommand: `A1 LOGIN sales@acme.example ${login.password}` });
    const thrown = mailErrorOf(leaky, 'imap', login);
    expect(thrown.message).not.toContain(login.password);
    const checked = describeError(leaky, 'imap');
    expect(checked.sentence).not.toContain(login.password);
  });
});
