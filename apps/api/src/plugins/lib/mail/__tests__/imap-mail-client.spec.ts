// ImapMailClient without a network: its session pool, what it refuses before connecting, and the
// messages it composes (read back with mailparser).
import { simpleParser } from 'mailparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeMessage, ImapMailClient, SessionPool, type PoolSession } from '../imap-mail-client.js';
import { MailError, type MailLogin } from '../mail-client.js';

const login: MailLogin = {
  email: 'sales@acme.example',
  displayName: 'Acme Sales',
  password: 'correct-app-password',
  imap: { host: '127.0.0.1', port: 993, security: 'tls' },
  smtp: { host: '127.0.0.1', port: 465, security: 'tls' },
};

class Session implements PoolSession {
  usable = true;
  closed = false;
  constructor(readonly n: number) {}
  close() {
    this.closed = true;
    this.usable = false;
  }
}

const opener = () => {
  let n = 0;
  const open = vi.fn(async () => new Session(++n));
  return open;
};

const pending = async <T>(promise: Promise<T>) => {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return !settled;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('SessionPool', () => {
  it('opens at most two sessions per mailbox and queues the third call', async () => {
    const pool = new SessionPool<Session>(2, 60_000);
    const open = opener();
    const a = await pool.acquire('imap.acme.example|sales', 'f', open);
    const b = await pool.acquire('imap.acme.example|sales', 'f', open);
    const third = pool.acquire('imap.acme.example|sales', 'f', open);
    expect(await pending(third)).toBe(true);
    // Another mailbox isn't held up.
    const other = await pool.acquire('imap.acme.example|alex', 'f', open);
    expect(other.n).toBe(3);
    pool.release('imap.acme.example|sales', a, 'f', true);
    expect(await third).toBe(a);
    expect(open).toHaveBeenCalledTimes(3);
    expect(pool.open('imap.acme.example|sales')).toEqual({ busy: 2, idle: 0 });
    pool.release('imap.acme.example|sales', b, 'f', true);
    expect(pool.open('imap.acme.example|sales')).toEqual({ busy: 1, idle: 1 });
  });

  it('reuses an idle session for the same login only', async () => {
    const pool = new SessionPool<Session>(2, 60_000);
    const open = opener();
    const first = await pool.acquire('k', 'old-password', open);
    pool.release('k', first, 'old-password', true);
    expect(await pool.acquire('k', 'old-password', open)).toBe(first);
    pool.release('k', first, 'old-password', true);
    const fresh = await pool.acquire('k', 'new-password', open);
    expect(fresh).not.toBe(first);
    expect(first.closed).toBe(true);
  });

  it('closes a session after 60 seconds unused', async () => {
    vi.useFakeTimers();
    const pool = new SessionPool<Session>(2, 60_000);
    const session = await pool.acquire('k', 'f', opener());
    pool.release('k', session, 'f', true);
    vi.advanceTimersByTime(59_999);
    expect(session.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(session.closed).toBe(true);
    expect(pool.open('k')).toEqual({ busy: 0, idle: 0 });
  });

  it('drops sessions the server closed, and broken ones', async () => {
    const pool = new SessionPool<Session>(2, 60_000);
    const open = opener();
    const a = await pool.acquire('k', 'f', open);
    pool.release('k', a, 'f', true);
    a.usable = false;
    const b = await pool.acquire('k', 'f', open);
    expect(b).not.toBe(a);
    pool.release('k', b, 'f', false);
    expect(b.closed).toBe(true);
    expect(pool.open('k')).toEqual({ busy: 0, idle: 0 });
  });

  it('frees the slot when opening fails, and lets a waiting call give up', async () => {
    const pool = new SessionPool<Session>(1, 60_000);
    await expect(pool.acquire('k', 'f', async () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    const held = await pool.acquire('k', 'f', opener());
    const controller = new AbortController();
    const waiting = pool.acquire('k', 'f', opener(), controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'failed', message: 'The call was canceled.' });
    pool.release('k', held, 'f', true);
    expect(pool.open('k')).toEqual({ busy: 0, idle: 1 });
    pool.closeAll();
    expect(held.closed).toBe(true);
  });
});

describe('ImapMailClient before connecting', () => {
  const client = new ImapMailClient({ allowPrivateHosts: false, resolve: async () => ['10.0.0.5'] });

  it('refuses a private host in the checks', async () => {
    await expect(client.check(login)).resolves.toEqual({
      ok: false,
      reason: 'host_not_allowed',
      checks: [
        { id: 'sign_in', ok: false, detail: null, problem: "127.0.0.1 isn't allowed: it is on a private network." },
        { id: 'inbox', ok: null, detail: null, problem: null },
        { id: 'send', ok: null, detail: null, problem: null },
      ],
    });
    const named = await client.check({ ...login, imap: { ...login.imap, host: 'imap.acme.example' } });
    expect(named.checks[0]!.problem).toBe("imap.acme.example isn't allowed: it is on a private network.");
  });

  it('refuses a private host in a call', async () => {
    const error = await client.run(login, 'imap.folders', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailError);
    expect(error).toMatchObject({ code: 'failed', message: "127.0.0.1 isn't allowed: it is on a private network." });
  });

  it('checks the input first', async () => {
    await expect(client.run(login, 'imap.search', { limit: 0 })).rejects.toMatchObject({ code: 'bad_input' });
    await expect(client.run({ ...login, smtp: undefined }, 'imap.send', { to: ['riley@northwind.example'], subject: 'Hi', text: 'Hi' })).rejects.toMatchObject({
      code: 'bad_input',
      message: "sales@acme.example has no outgoing (SMTP) server, so it can't send email.",
    });
  });
});

describe('composeMessage', () => {
  it('sends without Bcc and files with it, under one Message-ID', async () => {
    const { wire, copy, messageId } = await composeMessage(login, {
      to: ['riley@northwind.example'],
      cc: ['sam@acme.example'],
      bcc: ['dana@acme.example'],
      subject: 'Re: Pricing for the team plan',
      text: 'Monday works.',
      html: '<p>Monday works.</p>',
      inReplyTo: '<pricing-3@northwind.example>',
      references: ['<pricing-1@northwind.example>', '<pricing-3@northwind.example>'],
      attachments: [{ filename: 'pricing.txt', contentType: 'text/plain', content: Buffer.from('$20 a person') }],
    });
    expect(messageId).toMatch(/^<[0-9a-f-]+@acme\.example>$/);
    expect(wire.toString()).not.toMatch(/^Bcc:/im);
    expect(copy.toString()).toMatch(/^Bcc: dana@acme\.example/im);
    expect(wire.toString()).not.toMatch(/^X-Mailer:/im);

    const parsed = await simpleParser(wire);
    expect(parsed.messageId).toBe(messageId);
    expect(parsed.from?.value).toEqual([{ name: 'Acme Sales', address: 'sales@acme.example' }]);
    expect(parsed.subject).toBe('Re: Pricing for the team plan');
    expect(parsed.inReplyTo).toBe('<pricing-3@northwind.example>');
    expect(parsed.references).toEqual(['<pricing-1@northwind.example>', '<pricing-3@northwind.example>']);
    expect(parsed.text?.trim()).toBe('Monday works.');
    expect(parsed.attachments.map((a) => [a.filename, a.content.toString()])).toEqual([['pricing.txt', '$20 a person']]);
    expect((await simpleParser(copy)).messageId).toBe(messageId);
  });
});
