// What a sending comes to when the mail server goes quiet or hangs up: the real client and the real
// SMTP library against a scripted server on this machine.
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import nodemailer from 'nodemailer';
import { afterEach, describe, expect, it } from 'vitest';
import { ImapMailClient } from '../imap-mail-client.js';
import { MailError, type MailLogin, type MailSku } from '../mail-client.js';

const login: MailLogin = {
  email: 'sales@acme.example',
  password: 'correct-app-password',
  imap: { host: '127.0.0.1', port: 993, security: 'tls' },
  smtp: { host: '127.0.0.1', port: 465, security: 'tls' },
};
const mail = { to: ['sam@acme.example'], subject: 'Your notes are back', text: 'Try the export again.' };

/** Where in the exchange the server stops playing along, and how. */
type Step = 'greeting' | 'EHLO' | 'MAIL' | 'RCPT' | 'DATA' | 'text';
type Turn = (socket: Socket, go: () => void) => void;

const open: Array<{ server: Server; sockets: Set<Socket> }> = [];

/** An SMTP server that answers yes to everything, except where `turns` says otherwise. */
async function smtpServer(turns: Partial<Record<Step, Turn>> = {}) {
  const taken: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    const say = (step: Step, line: string) => {
      const go = () => void (socket.writable && socket.write(`${line}\r\n`));
      const turn = turns[step];
      if (turn) turn(socket, go);
      else go();
    };
    let buffer = '';
    let text = false;
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        const end = buffer.indexOf(text ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + (text ? 5 : 2));
        if (text) {
          text = false;
          taken.push(line);
          say('text', '250 2.0.0 Taken');
        } else if (/^EHLO/i.test(line)) say('EHLO', '250 mail.acme.example');
        else if (/^MAIL/i.test(line)) say('MAIL', '250 2.1.0 Ok');
        else if (/^RCPT/i.test(line)) say('RCPT', '250 2.1.5 Ok');
        else if (/^DATA/i.test(line)) {
          text = true;
          say('DATA', '354 Go on');
        } else socket.write('250 Ok\r\n');
      }
    });
    say('greeting', '220 mail.acme.example ESMTP');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push({ server, sockets });
  return { port: (server.address() as AddressInfo).port, taken };
}

/** The real client, with SMTP on `port` and an IMAP server that never answers. */
function clientFor(port: number, callTimeoutMs = 400): ImapMailClient {
  const client = new ImapMailClient({ allowPrivateHosts: true, callTimeoutMs });
  client.smtpTransport = async () => nodemailer.createTransport({ host: '127.0.0.1', port, secure: false, ignoreTLS: true, connectionTimeout: 2000, greetingTimeout: 2000, socketTimeout: 2000 });
  client.connectImap = () => new Promise(() => undefined);
  return client;
}

afterEach(async () => {
  for (const { server, sockets } of open.splice(0)) {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe('an email the server took', () => {
  it('counts as sent when only filing its copy takes too long', async () => {
    const { port, taken } = await smtpServer();
    await expect(clientFor(port).run(login, 'imap.send', mail)).resolves.toEqual({
      found: true,
      data: { sent: true, messageId: expect.stringMatching(/@acme\.example>$/), accepted: ['sam@acme.example'], rejected: [], filed: false, sentId: null },
      items: 1,
    });
    expect(taken).toHaveLength(1);
  });
});

describe('a sending without an answer', () => {
  const hangUp: Turn = (socket) => socket.destroy();
  const quiet: Turn = () => undefined;
  const failure = async (turns: Partial<Record<Step, Turn>>, input: Record<string, unknown> = mail) => {
    const { port, taken } = await smtpServer(turns);
    const error = await clientFor(port).run(login, 'imap.send', input).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(MailError);
    return { mayBeDone: (error as MailError).mayBeDone, taken: taken.length };
  };

  it('surely didn’t go out before the server had its whole text', async () => {
    for (const step of ['greeting', 'EHLO', 'MAIL', 'RCPT', 'DATA'] satisfies Step[]) {
      for (const [how, turn] of [['hangs up', hangUp], ['goes quiet', quiet]] as const) {
        expect(await failure({ [step]: turn }), `${how} at ${step}`).toEqual({ mayBeDone: false, taken: 0 });
      }
    }
  });

  it('surely didn’t go out with half its text sent', async () => {
    const attachments = [{ filename: 'export.bin', contentType: 'application/octet-stream', contentBase64: Buffer.alloc(6 * 1024 * 1024, 7).toString('base64') }];
    // It takes the start of the text and reads no further.
    const half = (end: Turn): Turn => (socket, go) => {
      go();
      socket.once('data', () => {
        socket.pause();
        end(socket, go);
      });
    };
    expect(await failure({ DATA: half(quiet) }, { ...mail, attachments })).toEqual({ mayBeDone: false, taken: 0 });
    expect(await failure({ DATA: half(hangUp) }, { ...mail, attachments })).toEqual({ mayBeDone: false, taken: 0 });
  });

  it('may have gone out once the server had its whole text', async () => {
    expect(await failure({ text: hangUp })).toEqual({ mayBeDone: true, taken: 1 });
    expect(await failure({ text: quiet })).toEqual({ mayBeDone: true, taken: 1 });
  });

  it('didn’t go out when the server answered no, also after the text', async () => {
    for (const line of ['554 5.7.1 Refused', '421 4.3.2 Shutting down']) {
      const { port } = await smtpServer({ text: (socket) => socket.end(`${line}\r\n`) });
      await expect(clientFor(port).run(login, 'imap.send', mail), line).resolves.toMatchObject({ found: false, reason: 'message_rejected' });
    }
    // Hung up in the middle of its answer, which had said no already.
    expect(await failure({ text: (socket) => socket.end('421 4.3.2 Shutting down') })).toEqual({ mayBeDone: false, taken: 1 });
  });

  it('didn’t go out when nothing listens there', async () => {
    const { port } = await smtpServer();
    const { server } = open.pop()!;
    await new Promise((resolve) => server.close(resolve));
    await expect(clientFor(port).run(login, 'imap.send', mail)).rejects.toMatchObject({ code: 'unreachable', mayBeDone: false });
  });
});

describe('a change to the mailbox without an answer', () => {
  /** An IMAP session on INBOX whose connection is lost over `lost`, as imapflow reports it: a draft's throws, a move's and a flag's answer false. */
  const mailbox = (over: object) => {
    const client = new ImapMailClient({ allowPrivateHosts: true, callTimeoutMs: 200 });
    const session = {
      usable: true,
      mailbox: { path: 'INBOX', uidValidity: 7n },
      capabilities: new Map(),
      list: async () => [
        { path: 'INBOX', name: 'INBOX', delimiter: '/', flags: new Set(), subscribed: true, specialUse: '\\Inbox' },
        { path: 'Drafts', name: 'Drafts', delimiter: '/', flags: new Set(), subscribed: true, specialUse: '\\Drafts' },
        { path: 'Archive', name: 'Archive', delimiter: '/', flags: new Set(), subscribed: true, specialUse: '\\Archive' },
      ],
      getMailboxLock: async () => ({ release: () => undefined }),
      search: async () => [1],
      fetchAll: async () => [{ uid: 1 }],
      close: () => undefined,
      logout: async () => undefined,
      on: () => undefined,
      ...over,
    };
    client.connectImap = (async () => session) as unknown as ImapMailClient['connectImap'];
    return { client, session };
  };
  const calls: Array<[string, Record<string, unknown>, string]> = [
    ['imap.create_draft', mail, 'append'],
    ['imap.move', { ids: ['INBOX/7/1'], to: 'Archive' }, 'messageMove'],
    ['imap.update_flags', { ids: ['INBOX/7/1'], add: ['seen'] }, 'messageFlagsAdd'],
  ];

  it('may have been made when the connection was lost over it', async () => {
    for (const [sku, input, method] of calls) {
      const { client, session } = mailbox({
        [method]: async () => {
          session.usable = false;
          if (method === 'append') throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' });
          return false;
        },
      });
      await expect(client.run(login, sku as MailSku, input), sku).rejects.toMatchObject({ mayBeDone: true });
      const slow = mailbox({ [method]: () => new Promise(() => undefined) });
      await expect(slow.client.run(login, sku as MailSku, input), sku).rejects.toMatchObject({ code: 'unreachable', mayBeDone: true });
    }
  });

  it('surely wasn’t when the server refused it, or was lost before it', async () => {
    const reasons: Record<string, string> = { 'imap.move': 'move_refused', 'imap.update_flags': 'flags_refused' };
    for (const [sku, input, method] of calls) {
      const refused = mailbox({
        [method]: async () => {
          if (method === 'append') throw Object.assign(new Error('Command failed'), { responseStatus: 'NO' });
          return false;
        },
      });
      const answer = refused.client.run(login, sku as MailSku, input);
      if (reasons[sku]) await expect(answer, sku).resolves.toMatchObject({ found: false, reason: reasons[sku] });
      else await expect(answer, sku).rejects.toMatchObject({ mayBeDone: false });
      const before = mailbox({ list: () => Promise.reject(Object.assign(new Error('Connection not available'), { code: 'NoConnection' })), getMailboxLock: () => Promise.reject(Object.assign(new Error('Connection not available'), { code: 'NoConnection' })) });
      await expect(before.client.run(login, sku as MailSku, input), sku).rejects.toMatchObject({ mayBeDone: false });
    }
  });
});

describe('a sending that took too long', () => {
  it('never goes out after the call has failed', async () => {
    let late: () => void = () => undefined;
    const { port, taken } = await smtpServer({ RCPT: (_socket, go) => (late = go) });
    await expect(clientFor(port).run(login, 'imap.send', mail)).rejects.toMatchObject({ code: 'unreachable' });
    late();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(taken).toEqual([]);
  });
});
