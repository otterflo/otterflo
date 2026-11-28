import { beforeEach, describe, expect, it } from 'vitest';
import { FAKE_MAIL_HOSTS, FAKE_MAIL_PASSWORD, FakeMailClient } from '../fake-mail-client.js';
import { MailError, type MailLogin, type MailResult, type MessageDetail, type MessageSummary, type SentMail } from '../mail-client.js';

const login: MailLogin = {
  email: 'sales@acme.example',
  displayName: 'Acme Sales',
  password: FAKE_MAIL_PASSWORD,
  imap: { host: 'imap.acme.example', port: 993, security: 'tls' },
  smtp: { host: 'smtp.acme.example', port: 465, security: 'tls' },
};
const INBOX = (uid: number) => `INBOX/1700000001/${uid}`;

const data = <T>(result: MailResult): T => {
  expect(result.found).toBe(true);
  return result.data as T;
};

const thrown = async (work: Promise<unknown>): Promise<MailError> => {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(MailError);
    return error as MailError;
  }
  throw new Error('it did not throw');
};

let fake: FakeMailClient;
beforeEach(() => {
  fake = new FakeMailClient();
});

describe('FakeMailClient.check', () => {
  it('passes a good login', async () => {
    await expect(fake.check(login)).resolves.toEqual({
      ok: true,
      reason: null,
      checks: [
        { id: 'sign_in', ok: true, detail: 'imap.acme.example', problem: null },
        { id: 'inbox', ok: true, detail: '3 emails · 5 folders', problem: null },
        { id: 'send', ok: true, detail: 'smtp.acme.example', problem: null },
      ],
    });
  });

  it('skips send without SMTP', async () => {
    const result = await fake.check({ ...login, smtp: undefined });
    expect(result.ok).toBe(true);
    expect(result.checks[2]).toEqual({ id: 'send', ok: null, detail: null, problem: null });
  });

  it.each([
    ['wrong', 'imap.acme.example', 'imap_auth_failed', 'Wrong password for sales@acme.example.'],
    ['anything-else', 'imap.acme.example', 'imap_auth_failed', 'Wrong password for sales@acme.example.'],
    ['app-password-required', 'imap.acme.example', 'app_password_required', 'This server wants an app password. Make one in your mail settings.'],
    ['imap-disabled', 'imap.acme.example', 'imap_disabled', 'IMAP is turned off for this mailbox.'],
    ['too-many-attempts', 'imap.acme.example', 'too_many_attempts', 'imap.acme.example turned the sign-in away after too many tries. Wait a few minutes, then try again.'],
    [FAKE_MAIL_PASSWORD, FAKE_MAIL_HOSTS.unreachable, 'unreachable', 'Port 993 on closed.acme.example is closed.'],
    [FAKE_MAIL_PASSWORD, FAKE_MAIL_HOSTS.notFound, 'unreachable', "missing.acme.example couldn't be found."],
    [FAKE_MAIL_PASSWORD, FAKE_MAIL_HOSTS.tlsError, 'tls_error', "The certificate for bad-certificate.acme.example isn't valid."],
    [FAKE_MAIL_PASSWORD, FAKE_MAIL_HOSTS.privateNetwork, 'host_not_allowed', "mail.acme.internal isn't allowed: it is on a private network."],
    [FAKE_MAIL_PASSWORD, '10.0.0.5', 'host_not_allowed', "10.0.0.5 isn't allowed: it is on a private network."],
  ])('fails sign-in with password %s at %s: %s', async (password, host, reason, problem) => {
    const result = await fake.check({ ...login, password, imap: { ...login.imap, host } });
    expect(result).toEqual({
      ok: false,
      reason,
      checks: [
        { id: 'sign_in', ok: false, detail: null, problem },
        { id: 'inbox', ok: null, detail: null, problem: null },
        { id: 'send', ok: null, detail: null, problem: null },
      ],
    });
  });

  it('allows private hosts when they are allowed', async () => {
    const open = new FakeMailClient({ allowPrivateHosts: true });
    await expect(open.check({ ...login, imap: { ...login.imap, host: FAKE_MAIL_HOSTS.privateNetwork } })).resolves.toMatchObject({ ok: true });
  });

  it('fails send on its own', async () => {
    const wrong = await fake.check({ ...login, smtp: { ...login.smtp!, password: 'wrong-smtp' } });
    expect(wrong.reason).toBe('smtp_auth_failed');
    expect(wrong.checks.map((c) => c.ok)).toEqual([true, true, false]);
    expect(wrong.checks[2]!.problem).toBe('Wrong password for sales@acme.example on smtp.acme.example.');
    const closed = await fake.check({ ...login, smtp: { host: FAKE_MAIL_HOSTS.unreachable, port: 587, security: 'starttls' } });
    expect(closed.reason).toBe('unreachable');
    expect(closed.checks[2]!.problem).toBe('Port 587 on closed.acme.example is closed.');
  });
});

describe('FakeMailClient.run: reads', () => {
  it('imap.folders', async () => {
    const result = await fake.run(login, 'imap.folders', {});
    const { folders } = data<{ folders: Array<{ path: string; role: string | null; messages: number; unseen: number }> }>(result);
    expect(result.items).toBe(5);
    expect(folders.map((f) => [f.path, f.role])).toEqual([
      ['INBOX', 'inbox'],
      ['Sent', 'sent'],
      ['Drafts', 'drafts'],
      ['Trash', 'trash'],
      ['Archive', 'archive'],
    ]);
    expect(folders[0]).toMatchObject({ messages: 3, unseen: 2 });
  });

  it('imap.search, page by page', async () => {
    const unread = data<{ total: number; messages: MessageSummary[] }>(await fake.run(login, 'imap.search', { unseen: true }));
    expect(unread.total).toBe(2);
    expect(unread.messages.map((m) => m.uid)).toEqual([3, 2]);

    const first = await fake.run(login, 'imap.search', { limit: 2 });
    const page1 = data<{ messages: MessageSummary[]; nextCursor: string | null }>(first);
    expect(page1.messages.map((m) => m.id)).toEqual([INBOX(3), INBOX(2)]);
    expect(first.nextCursor).toBe(page1.nextCursor);
    const page2 = data<{ messages: MessageSummary[]; nextCursor: string | null }>(await fake.run(login, 'imap.search', { limit: 2, cursor: page1.nextCursor }));
    expect(page2.messages.map((m) => m.id)).toEqual([INBOX(1)]);
    expect(page2.nextCursor).toBeNull();

    const bad = await thrown(fake.run(login, 'imap.search', { folder: 'Sent', cursor: page1.nextCursor }));
    expect(bad).toMatchObject({ code: 'bad_input', message: 'This cursor belongs to another search. Start again without it.' });
  });

  it('imap.search filters and misses', async () => {
    const riley = data<{ messages: MessageSummary[] }>(await fake.run(login, 'imap.search', { from: 'riley hayes' }));
    expect(riley.messages).toHaveLength(2);
    expect(data<{ total: number }>(await fake.run(login, 'imap.search', { text: 'agenda', flagged: true })).total).toBe(1);
    expect(data<{ total: number }>(await fake.run(login, 'imap.search', { since: '2026-11-21', before: '2026-11-22' })).total).toBe(1);
    await expect(fake.run(login, 'imap.search', { subject: 'nothing like this' })).resolves.toEqual({ found: false, data: null, reason: 'no_results', items: 0 });
    await expect(fake.run(login, 'imap.search', { folder: 'Receipts' })).resolves.toMatchObject({ found: false, reason: 'folder_not_found' });
  });

  it('imap.message', async () => {
    const message = data<MessageDetail>(await fake.run(login, 'imap.message', { id: INBOX(3) }));
    expect(message).toMatchObject({
      id: INBOX(3),
      from: { name: 'Sam Taylor', address: 'sam@acme.example' },
      to: [{ name: 'Acme Sales', address: 'sales@acme.example' }],
      subject: 'Agenda for Monday',
      flagged: true,
      seen: false,
      hasAttachments: true,
      text: 'The agenda is attached.\r\n',
      html: '<p>The agenda is <b>attached</b>.</p>',
      textTruncated: false,
    });
    expect(message.attachments).toEqual([{ partId: '3', filename: 'agenda.txt', mimeType: 'text/plain', size: 32, contentId: null, inline: false }]);
    await expect(fake.run(login, 'imap.message', { id: INBOX(99) })).resolves.toMatchObject({ found: false, reason: 'not_found' });
    await expect(fake.run(login, 'imap.message', { id: 'INBOX/1600000000/1' })).resolves.toMatchObject({ found: false, reason: 'not_found' });
  });

  it('imap.message cuts long bodies', async () => {
    const sent = data<SentMail>(await fake.run(login, 'imap.send', { to: ['riley@northwind.example'], subject: 'Long', text: 'word '.repeat(100) }));
    const message = data<MessageDetail>(await fake.run(login, 'imap.message', { id: sent.sentId!, maxBodyChars: 100 }));
    expect(message.text).toHaveLength(100);
    expect(message.textTruncated).toBe(true);
  });

  it('imap.thread, oldest first, across Inbox and Sent', async () => {
    const thread = data<{ root: string; messages: MessageSummary[] }>(await fake.run(login, 'imap.thread', { id: INBOX(2) }));
    expect(thread.root).toBe('<pricing-1@northwind.example>');
    expect(thread.messages.map((m) => m.id)).toEqual([INBOX(1), 'Sent/1700000002/1', INBOX(2)]);
    const alone = data<{ messages: MessageSummary[] }>(await fake.run(login, 'imap.thread', { id: INBOX(3) }));
    expect(alone.messages.map((m) => m.id)).toEqual([INBOX(3)]);
  });

  it('imap.mailbox_info', async () => {
    const info = data<{ email: string; smtpHost: string | null; roles: Array<{ role: string; path: string }> }>(await fake.run(login, 'imap.mailbox_info', {}));
    expect(info).toMatchObject({ email: 'sales@acme.example', smtpHost: 'smtp.acme.example' });
    expect(info.roles.map((r) => r.role)).toEqual(['inbox', 'sent', 'drafts', 'trash', 'archive']);
    const noSmtp = data<{ smtpHost: string | null }>(await fake.run({ ...login, smtp: undefined }, 'imap.mailbox_info', {}));
    expect(noSmtp.smtpHost).toBeNull();
  });
});

describe('FakeMailClient.run: writes', () => {
  it('imap.create_draft', async () => {
    const draft = data<{ id: string; folder: string }>(await fake.run(login, 'imap.create_draft', { to: ['riley@northwind.example'], subject: 'Pricing', text: 'Draft' }));
    expect(draft).toMatchObject({ id: 'Drafts/1700000003/1', folder: 'Drafts' });
    const read = data<MessageDetail>(await fake.run(login, 'imap.message', { id: draft.id }));
    expect(read).toMatchObject({ draft: true, seen: true, subject: 'Pricing' });
    expect(fake.sent).toHaveLength(0);
  });

  it('imap.send records the email and files it in Sent', async () => {
    const result = await fake.run(login, 'imap.send', {
      to: ['riley@northwind.example'],
      cc: ['sam@acme.example'],
      subject: 'Pricing for the team plan',
      text: 'Here it is.',
      attachments: [{ filename: 'pricing.txt', mimeType: 'text/plain', contentBase64: Buffer.from('$20').toString('base64') }],
    });
    const sent = data<SentMail>(result);
    expect(sent).toMatchObject({ sent: true, accepted: ['riley@northwind.example', 'sam@acme.example'], rejected: [], filed: true, sentId: 'Sent/1700000002/2' });
    expect(sent.messageId).toMatch(/^<[0-9a-f-]+@acme\.example>$/);
    expect(fake.sent).toEqual([
      {
        sku: 'imap.send',
        from: 'sales@acme.example',
        to: ['riley@northwind.example'],
        cc: ['sam@acme.example'],
        bcc: [],
        subject: 'Pricing for the team plan',
        text: 'Here it is.',
        html: null,
        messageId: sent.messageId,
        inReplyTo: null,
        references: [],
        attachments: [{ filename: 'pricing.txt', mimeType: 'text/plain', size: 3 }],
      },
    ]);
    expect(fake.calls).toEqual([{ email: 'sales@acme.example', sku: 'imap.send' }]);
  });

  it('imap.send without a Sent copy, and with refused recipients', async () => {
    const quiet = data<SentMail>(await fake.run(login, 'imap.send', { to: ['riley@northwind.example'], subject: 'Hi', text: 'Hi', saveToSent: false }));
    expect(quiet).toMatchObject({ filed: false, sentId: null });
    const partly = data<SentMail>(await fake.run(login, 'imap.send', { to: ['riley@northwind.example', 'nobody@acme.invalid'], subject: 'Hi', text: 'Hi' }));
    expect(partly).toMatchObject({ accepted: ['riley@northwind.example'], rejected: ['nobody@acme.invalid'] });
    await expect(fake.run(login, 'imap.send', { to: ['nobody@acme.invalid'], subject: 'Hi', text: 'Hi' })).resolves.toMatchObject({ found: false, reason: 'recipients_rejected' });
    expect(fake.sent).toHaveLength(2);
  });

  it('imap.reply threads the reply and marks the original answered', async () => {
    const result = await fake.run(login, 'imap.reply', { id: INBOX(2), text: 'Monday works.' });
    expect(data<SentMail>(result).accepted).toEqual(['riley@northwind.example']);
    expect(fake.sent[0]).toMatchObject({
      sku: 'imap.reply',
      to: ['riley@northwind.example'],
      cc: [],
      subject: 'Re: Pricing for the team plan',
      inReplyTo: '<pricing-3@northwind.example>',
      references: ['<pricing-1@northwind.example>', '<pricing-2@acme.example>', '<pricing-3@northwind.example>'],
    });
    expect(data<MessageDetail>(await fake.run(login, 'imap.message', { id: INBOX(2) })).answered).toBe(true);
    await expect(fake.run(login, 'imap.reply', { id: INBOX(99), text: 'Hi' })).resolves.toMatchObject({ found: false, reason: 'not_found' });
  });

  it('imap.reply to a message this mailbox sent goes to its recipients', async () => {
    await fake.run(login, 'imap.reply', { id: 'Sent/1700000002/1', text: 'One more thing.', replyAll: true, cc: ['sam@acme.example'] });
    expect(fake.sent[0]).toMatchObject({ to: ['riley@northwind.example'], cc: ['sam@acme.example'], subject: 'Re: Pricing for the team plan' });
  });

  it('imap.forward keeps the attachments unless told not to', async () => {
    await fake.run(login, 'imap.forward', { id: INBOX(3), to: ['dana@acme.example'], note: 'See the agenda below.' });
    expect(fake.sent[0]).toMatchObject({ sku: 'imap.forward', to: ['dana@acme.example'], subject: 'Fwd: Agenda for Monday', attachments: [{ filename: 'agenda.txt', size: 22 }] });
    expect(fake.sent[0]!.text).toMatch(/^See the agenda below\.\n\n---------- Forwarded message ----------\nFrom: Sam Taylor <sam@acme\.example>/);
    expect(fake.sent[0]!.html).toContain('<p>The agenda is <b>attached</b>.</p>');
    expect(data<MessageDetail>(await fake.run(login, 'imap.message', { id: INBOX(3) })).flags).toContain('$Forwarded');
    await fake.run(login, 'imap.forward', { id: INBOX(3), to: ['dana@acme.example'], includeAttachments: false, saveToSent: false });
    expect(fake.sent[1]!.attachments).toEqual([]);
  });

  it('imap.move gives new ids, and misses what is gone', async () => {
    const moved = data<{ folder: string; moved: Array<{ id: string; newId: string }>; missing: string[] }>(
      await fake.run(login, 'imap.move', { ids: [INBOX(1), INBOX(99)], to: 'archive' }),
    );
    expect(moved).toEqual({ folder: 'Archive', moved: [{ id: INBOX(1), newId: 'Archive/1700000005/1' }], missing: [INBOX(99)] });
    await expect(fake.run(login, 'imap.message', { id: INBOX(1) })).resolves.toMatchObject({ found: false, reason: 'not_found' });
    expect(data<MessageDetail>(await fake.run(login, 'imap.message', { id: 'Archive/1700000005/1' })).subject).toBe('Pricing for the team plan');
    await expect(fake.run(login, 'imap.move', { ids: [INBOX(2)], to: 'junk' })).resolves.toMatchObject({ found: false, reason: 'folder_not_found' });
    await expect(fake.run(login, 'imap.move', { ids: [INBOX(99)], to: 'Trash' })).resolves.toMatchObject({ found: false, reason: 'not_found' });
  });

  it('imap.update_flags', async () => {
    const result = data<{ updated: string[]; missing: string[] }>(await fake.run(login, 'imap.update_flags', { ids: [INBOX(2), INBOX(98)], add: ['seen', '$Important'] }));
    expect(result).toEqual({ updated: [INBOX(2)], missing: [INBOX(98)] });
    expect(data<MessageDetail>(await fake.run(login, 'imap.message', { id: INBOX(2) })).flags).toEqual(['\\Seen', '$Important']);
    await fake.run(login, 'imap.update_flags', { ids: [INBOX(2)], remove: ['seen'] });
    expect(data<MessageDetail>(await fake.run(login, 'imap.message', { id: INBOX(2) })).seen).toBe(false);
    await expect(fake.run(login, 'imap.update_flags', { ids: [INBOX(98)], add: ['seen'] })).resolves.toMatchObject({ found: false, reason: 'not_found' });
  });
});

describe('FakeMailClient.run: errors', () => {
  it('refuses bad input before anything else', async () => {
    expect(await thrown(fake.run({ ...login, password: 'wrong' }, 'imap.search', { limit: 0 }))).toMatchObject({ code: 'bad_input' });
    expect(await thrown(fake.run(login, 'imap.folders', { connection: 'conn_1' }))).toMatchObject({ code: 'bad_input' });
    expect(fake.calls).toEqual([]);
  });

  it('refuses to send without SMTP', async () => {
    const error = await thrown(fake.run({ ...login, smtp: undefined }, 'imap.send', { to: ['riley@northwind.example'], subject: 'Hi', text: 'Hi' }));
    expect(error).toMatchObject({ code: 'bad_input', message: "sales@acme.example has no outgoing (SMTP) server, so it can't send email." });
  });

  it('says a refused password needs a new one', async () => {
    expect(await thrown(fake.run({ ...login, password: 'wrong' }, 'imap.folders', {}))).toMatchObject({ code: 'auth_failed', message: 'Wrong password for sales@acme.example.' });
    expect(await thrown(fake.run({ ...login, password: 'imap-disabled' }, 'imap.folders', {}))).toMatchObject({ code: 'auth_failed' });
    const smtp = await thrown(fake.run({ ...login, smtp: { ...login.smtp!, password: 'wrong-smtp' } }, 'imap.send', { to: ['riley@northwind.example'], subject: 'Hi', text: 'Hi' }));
    expect(smtp).toMatchObject({ code: 'auth_failed', message: 'Wrong password for sales@acme.example on smtp.acme.example.' });
    expect(fake.sent).toEqual([]);
  });

  it('says a server out of reach is unreachable, and a private one failed', async () => {
    expect(await thrown(fake.run({ ...login, imap: { ...login.imap, host: FAKE_MAIL_HOSTS.unreachable } }, 'imap.folders', {}))).toMatchObject({
      code: 'unreachable',
      message: 'Port 993 on closed.acme.example is closed.',
    });
    expect(await thrown(fake.run({ ...login, password: 'too-many-attempts' }, 'imap.folders', {}))).toMatchObject({ code: 'unreachable' });
    expect(await thrown(fake.run({ ...login, imap: { ...login.imap, host: FAKE_MAIL_HOSTS.privateNetwork } }, 'imap.folders', {}))).toMatchObject({
      code: 'failed',
      message: "mail.acme.internal isn't allowed: it is on a private network.",
    });
  });

  it('stops when canceled', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await thrown(fake.run(login, 'imap.folders', {}, controller.signal))).toMatchObject({ code: 'failed', message: 'The call was canceled.' });
  });
});

describe('FakeMailClient mailboxes', () => {
  it('keeps one mailbox per address, and forgets them on reset', async () => {
    const other: MailLogin = { ...login, email: 'alex@acme.example', displayName: undefined };
    await fake.run(login, 'imap.update_flags', { ids: [INBOX(2)], add: ['seen'] });
    expect(data<{ total: number }>(await fake.run(other, 'imap.search', { unseen: true })).total).toBe(2);
    expect(data<{ total: number }>(await fake.run(login, 'imap.search', { unseen: true })).total).toBe(1);
    expect(fake.mailbox('SALES@acme.example').folders[0]!.messages).toHaveLength(3);
    fake.reset();
    expect(data<{ total: number }>(await fake.run(login, 'imap.search', { unseen: true })).total).toBe(2);
    expect(fake.calls).toHaveLength(1);
  });
});
