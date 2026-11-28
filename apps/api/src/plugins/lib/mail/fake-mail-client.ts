// A mail client with no network, for the end-to-end suites and development: in-memory
// mailboxes keyed by email, each seeded with a short conversation, and logins that pass or fail
// on purpose. Its checks and calls answer exactly as ImapMailClient's do (the same inputs,
// shapes, misses, errors and sentences); what it sends is kept in `sent`. Framework-free.
import { isIP } from 'node:net';
import { isPrivateAddress } from '../../../model-providers/lib/private-endpoints.js';
import { failureOf, inboxDetail, mailErrorOf, MailProblemError, runMailChecks, type MailCause, type MailServer } from './checks.js';
import { normalizeMailHost } from './host-guard.js';
import {
  MailError,
  parseMailInput,
  type FolderRole,
  type MailAddress,
  type MailCheckResult,
  type MailClient,
  type MailInput,
  type MailLogin,
  type MailProblem,
  type MailResult,
  type MailSku,
  type MessageDetail,
  type MessageSummary,
  type SentMail,
} from './mail-client.js';
import {
  addressOf,
  canceledError,
  checkAttachmentSize,
  cut,
  decodeAttachments,
  decodeSearchCursor,
  DESTINATION_ROLES,
  encodeSearchCursor,
  flagFields,
  formatMessageId,
  forwardBodies,
  forwardSubject,
  found,
  groupByFolder,
  imapFlagOf,
  miss,
  newMessageId,
  noSmtpError,
  parseMessageId,
  replyRecipients,
  replyReferences,
  replySubject,
  roleOf,
  SENDING_SKUS,
  type OutgoingAttachment,
} from './mail-shapes.js';

/** The password every fake mailbox takes. */
export const FAKE_MAIL_PASSWORD = 'correct-app-password';

/** Passwords that fail sign-in with a given problem. Any other wrong password is `imap_auth_failed`. */
export const FAKE_MAIL_PASSWORDS: Readonly<Record<string, MailProblem>> = {
  wrong: 'imap_auth_failed',
  'app-password-required': 'app_password_required',
  'imap-disabled': 'imap_disabled',
  'too-many-attempts': 'too_many_attempts',
};

/** Hosts (IMAP or SMTP) that fail on purpose. Hosts ending in `.internal` are private networks. */
export const FAKE_MAIL_HOSTS = {
  unreachable: 'closed.acme.example',
  tlsError: 'bad-certificate.acme.example',
  notFound: 'missing.acme.example',
  privateNetwork: 'mail.acme.internal',
} as const;

/** Recipients at this domain are refused by the fake outgoing server. */
export const FAKE_REJECTED_DOMAIN = '.invalid';

export interface FakeAttachment {
  filename: string;
  mimeType: string;
  content: Buffer;
  inline?: boolean;
  contentId?: string;
}

export interface FakeMessage {
  uid: number;
  flags: Set<string>;
  internalDate: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: MailAddress | null;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo: MailAddress[];
  subject: string | null;
  date: string | null;
  text: string | null;
  html: string | null;
  attachments: FakeAttachment[];
}

export interface FakeFolder {
  path: string;
  specialUse: string | null;
  uidValidity: number;
  uidNext: number;
  subscribed: boolean;
  messages: FakeMessage[];
}

export interface FakeMailbox {
  email: string;
  folders: FakeFolder[];
}

/** One email the fake sent, for assertions. */
export interface FakeSentMail {
  sku: 'imap.send' | 'imap.reply' | 'imap.forward';
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string | null;
  html: string | null;
  messageId: string;
  inReplyTo: string | null;
  references: string[];
  attachments: Array<{ filename: string; mimeType: string; size: number }>;
}

export interface FakeMailClientOptions {
  /** ALLOW_PRIVATE_MAIL_HOSTS: `.internal` hosts and private addresses pass when true (default false). */
  allowPrivateHosts?: boolean;
}

const FIRST_UIDVALIDITY = 1700000001;

const person = (name: string | null, address: string): MailAddress => ({ name, address });

/** A new mailbox: INBOX with three messages, Sent with one, and empty Drafts, Trash and Archive. */
export function seedMailbox(email: string, displayName: string | null = null): FakeMailbox {
  const domain = email.split('@')[1] ?? 'acme.example';
  const me = person(displayName, email);
  const riley = person('Riley Hayes', 'riley@northwind.example');
  const sam = person('Sam Taylor', 'sam@acme.example');
  const message = (uid: number, fields: Partial<FakeMessage> & Pick<FakeMessage, 'internalDate'>): FakeMessage => ({
    uid,
    flags: new Set(),
    messageId: null,
    inReplyTo: null,
    references: [],
    from: null,
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: null,
    date: fields.internalDate,
    text: null,
    html: null,
    attachments: [],
    ...fields,
  });
  const folder = (path: string, specialUse: string | null, offset: number, messages: FakeMessage[]): FakeFolder => ({
    path,
    specialUse,
    uidValidity: FIRST_UIDVALIDITY + offset,
    uidNext: messages.reduce((max, m) => Math.max(max, m.uid), 0) + 1,
    subscribed: true,
    messages,
  });
  const first = '<pricing-1@northwind.example>';
  const answer = `<pricing-2@${domain}>`;
  return {
    email,
    folders: [
      folder('INBOX', null, 0, [
        message(1, {
          internalDate: '2026-11-20T15:00:00.000Z',
          flags: new Set(['\\Seen']),
          messageId: first,
          from: riley,
          to: [me],
          subject: 'Pricing for the team plan',
          text: 'Hi, could you send pricing for a team of 12?\r\n\r\nRiley\r\n',
        }),
        message(2, {
          internalDate: '2026-11-21T09:30:00.000Z',
          messageId: '<pricing-3@northwind.example>',
          inReplyTo: answer,
          references: [first, answer],
          from: riley,
          to: [me],
          subject: 'Re: Pricing for the team plan',
          text: 'Thanks! Can we start on Monday?\r\n\r\nRiley\r\n',
        }),
        message(3, {
          internalDate: '2026-11-22T14:30:00.000Z',
          flags: new Set(['\\Flagged']),
          messageId: '<agenda-1@acme.example>',
          from: sam,
          to: [me],
          subject: 'Agenda for Monday',
          text: 'The agenda is attached.\r\n',
          html: '<p>The agenda is <b>attached</b>.</p>',
          attachments: [{ filename: 'agenda.txt', mimeType: 'text/plain', content: Buffer.from('1. Welcome\n2. Pricing\n') }],
        }),
      ]),
      folder('Sent', '\\Sent', 1, [
        message(1, {
          internalDate: '2026-11-20T16:00:00.000Z',
          flags: new Set(['\\Seen']),
          messageId: answer,
          inReplyTo: first,
          references: [first],
          from: me,
          to: [riley],
          subject: 'Re: Pricing for the team plan',
          text: 'Hi Riley, the team plan is $20 a person each month.\r\n',
        }),
      ]),
      folder('Drafts', '\\Drafts', 2, []),
      folder('Trash', '\\Trash', 3, []),
      folder('Archive', '\\Archive', 4, []),
    ],
  };
}

/** An attachment's size as the server reports it: base64-encoded. */
const base64Size = (bytes: number) => Math.ceil(bytes / 3) * 4;

const sizeOf = (m: FakeMessage) =>
  Buffer.byteLength(`${m.subject ?? ''}${m.text ?? ''}${m.html ?? ''}`) + 400 + m.attachments.reduce((sum, a) => sum + base64Size(a.content.length), 0);

function summaryOf(folder: FakeFolder, m: FakeMessage): MessageSummary {
  return {
    id: formatMessageId(folder.path, folder.uidValidity, m.uid),
    folder: folder.path,
    uid: m.uid,
    messageId: m.messageId,
    inReplyTo: m.inReplyTo,
    from: m.from,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    date: m.date,
    receivedAt: m.internalDate,
    ...flagFields(m.flags),
    size: sizeOf(m),
    hasAttachments: m.attachments.some((a) => !a.inline),
  };
}

const contains = (haystack: string | null | undefined, needle: string) => !!haystack && haystack.toLowerCase().includes(needle.toLowerCase());
const addressMatches = (a: MailAddress | null, needle: string) => !!a && (contains(a.name, needle) || contains(a.address, needle));

type FakeHandler<S extends MailSku> = (box: FakeMailbox, login: MailLogin, input: MailInput<S>) => MailResult;

export class FakeMailClient implements MailClient {
  /** What was sent, oldest first. */
  readonly sent: FakeSentMail[] = [];
  /** Every call that reached a mailbox: who and which API. */
  readonly calls: Array<{ email: string; sku: MailSku }> = [];
  private readonly mailboxes = new Map<string, FakeMailbox>();
  private readonly allowPrivateHosts: boolean;

  constructor(options: FakeMailClientOptions = {}) {
    this.allowPrivateHosts = options.allowPrivateHosts ?? false;
  }

  /** The mailbox of an address, seeded the first time. */
  mailbox(email: string, displayName: string | null = null): FakeMailbox {
    const key = email.toLowerCase();
    let box = this.mailboxes.get(key);
    if (!box) {
      box = seedMailbox(email, displayName);
      this.mailboxes.set(key, box);
    }
    return box;
  }

  /** Forgets every mailbox and every sent email. */
  reset(): void {
    this.mailboxes.clear();
    this.sent.length = 0;
    this.calls.length = 0;
  }

  async check(login: MailLogin): Promise<MailCheckResult> {
    return runMailChecks(login, {
      signIn: async () => {
        this.signIn(login, 'imap');
        return normalizeMailHost(login.imap.host);
      },
      inbox: async () => {
        const box = this.mailbox(login.email, login.displayName ?? null);
        const inbox = box.folders.find((f) => f.path === 'INBOX');
        return inboxDetail(inbox?.messages.length ?? 0, box.folders.length);
      },
      send: login.smtp
        ? async () => {
            this.signIn(login, 'smtp');
            return normalizeMailHost(login.smtp!.host);
          }
        : null,
    });
  }

  async run(login: MailLogin, sku: MailSku, input: Record<string, unknown>, signal?: AbortSignal): Promise<MailResult> {
    const parsed = parseMailInput(sku, input);
    if (SENDING_SKUS.has(sku) && !login.smtp) throw noSmtpError(login);
    if (signal?.aborted) throw canceledError();
    let server: MailServer = 'imap';
    try {
      this.signIn(login, 'imap');
      if (SENDING_SKUS.has(sku)) {
        server = 'smtp';
        this.signIn(login, 'smtp');
        server = 'imap';
      }
    } catch (error) {
      throw mailErrorOf(error, server, login);
    }
    const box = this.mailbox(login.email, login.displayName ?? null);
    this.calls.push({ email: login.email, sku });
    return (FAKE_HANDLERS[sku] as FakeHandler<MailSku>).call(this, box, login, parsed as MailInput<MailSku>);
  }

  /** Throws what the real client would meet signing in to this server. */
  private signIn(login: MailLogin, server: MailServer): void {
    const settings = server === 'imap' ? login.imap : login.smtp!;
    const host = normalizeMailHost(settings.host);
    const fail = (cause: MailCause): never => {
      const failure = failureOf(cause, server);
      throw new MailProblemError(failure.problem ?? 'unreachable', failure.cause);
    };
    const literal = isIP(host) !== 0;
    if (!this.allowPrivateHosts && (host.endsWith('.internal') || host === 'localhost' || host.endsWith('.localhost') || (literal && isPrivateAddress(host)))) {
      fail('private_host');
    }
    if (host === FAKE_MAIL_HOSTS.unreachable) fail('refused');
    if (host === FAKE_MAIL_HOSTS.notFound) fail('not_found');
    if (host === FAKE_MAIL_HOSTS.tlsError) fail('certificate');
    const password = server === 'imap' ? login.password : (login.smtp?.password ?? login.password);
    if (password === FAKE_MAIL_PASSWORD) return;
    const named = server === 'imap' ? FAKE_MAIL_PASSWORDS[password] : undefined;
    if (named === 'app_password_required') fail('app_password');
    if (named === 'imap_disabled') fail('imap_disabled');
    if (named === 'too_many_attempts') fail('rate_limited');
    fail('auth');
  }

  /* ───────────────────────────── in-memory mail ───────────────────────────── */

  /** @internal Records an outgoing email and files it, as ImapMailClient's sendAndFile does. */
  deliver(
    box: FakeMailbox,
    login: MailLogin,
    sku: FakeSentMail['sku'],
    mail: { to: string[]; cc?: string[]; bcc?: string[]; replyTo?: string; subject: string; text?: string; html?: string; inReplyTo?: string; references?: string[]; attachments: OutgoingAttachment[] },
    saveToSent: boolean,
    after?: () => void,
  ): MailResult {
    const recipients = [...new Set([...mail.to, ...(mail.cc ?? []), ...(mail.bcc ?? [])].map((a) => a.toLowerCase()))];
    const rejected = recipients.filter((a) => a.endsWith(FAKE_REJECTED_DOMAIN));
    const accepted = recipients.filter((a) => !a.endsWith(FAKE_REJECTED_DOMAIN));
    if (!accepted.length) return miss('recipients_rejected');
    const messageId = newMessageId(login.email);
    this.sent.push({
      sku,
      from: login.email,
      to: [...mail.to],
      cc: [...(mail.cc ?? [])],
      bcc: [...(mail.bcc ?? [])],
      subject: mail.subject,
      text: mail.text ?? null,
      html: mail.html ?? null,
      messageId,
      inReplyTo: mail.inReplyTo ?? null,
      references: [...(mail.references ?? [])],
      attachments: mail.attachments.map((a) => ({ filename: a.filename, mimeType: a.contentType, size: a.content.length })),
    });
    after?.();
    let filed = false;
    let sentId: string | null = null;
    const sent = folderWithRole(box, 'sent');
    if (saveToSent && sent) {
      const m = append(sent, {
        flags: new Set(['\\Seen']),
        messageId,
        inReplyTo: mail.inReplyTo ?? null,
        references: mail.references ?? [],
        from: { name: login.displayName ?? null, address: login.email },
        to: mail.to.map((a) => ({ name: null, address: a })),
        cc: (mail.cc ?? []).map((a) => ({ name: null, address: a })),
        bcc: (mail.bcc ?? []).map((a) => ({ name: null, address: a })),
        replyTo: mail.replyTo ? [{ name: null, address: mail.replyTo }] : [],
        subject: mail.subject,
        text: mail.text ?? null,
        html: mail.html ?? null,
        attachments: mail.attachments.map((a) => ({ filename: a.filename, mimeType: a.contentType, content: a.content })),
      });
      filed = true;
      sentId = formatMessageId(sent.path, sent.uidValidity, m.uid);
    }
    const data: SentMail = { sent: true, messageId, accepted, rejected, filed, sentId };
    return found(data, 1);
  }
}

function folderAt(box: FakeMailbox, path: string): FakeFolder | null {
  return box.folders.find((f) => f.path === path || (path.toUpperCase() === 'INBOX' && f.path === 'INBOX')) ?? null;
}

function folderWithRole(box: FakeMailbox, role: FolderRole): FakeFolder | null {
  return box.folders.find((f) => roleOf(f.path, f.specialUse) === role) ?? null;
}

/** The message an id names, or null when it moved, is gone, or its folder was rebuilt. */
function messageAt(box: FakeMailbox, id: string): { folder: FakeFolder; message: FakeMessage } | null {
  const ref = parseMessageId(id);
  if (!ref) return null;
  const folder = folderAt(box, ref.folder);
  if (!folder || String(folder.uidValidity) !== ref.uidValidity) return null;
  const message = folder.messages.find((m) => m.uid === ref.uid);
  return message ? { folder, message } : null;
}

function append(folder: FakeFolder, fields: Omit<FakeMessage, 'uid' | 'internalDate' | 'date'> & { date?: string | null }): FakeMessage {
  const now = new Date().toISOString();
  const message: FakeMessage = { ...fields, uid: folder.uidNext++, internalDate: now, date: fields.date ?? now };
  folder.messages.push(message);
  return message;
}

/** Ids by folder, each with its message when it is still there. */
function locate(box: FakeMailbox, ids: readonly string[]) {
  const { folders, invalid } = groupByFolder(ids);
  const present: Array<{ id: string; folder: FakeFolder; message: FakeMessage }> = [];
  const missing = [...invalid];
  for (const entries of folders.values()) {
    for (const entry of entries) {
      const hit = messageAt(box, entry.id);
      if (hit) present.push({ id: entry.id, ...hit });
      else missing.push(entry.id);
    }
  }
  return { present, missing };
}

const FAKE_HANDLERS: { [S in MailSku]: FakeHandler<S> } = {
  'imap.folders': (box) => {
    const folders = box.folders.map((f) => ({
      path: f.path,
      name: f.path.split('/').pop() ?? f.path,
      delimiter: '/',
      role: roleOf(f.path, f.specialUse),
      messages: f.messages.length,
      unseen: f.messages.filter((m) => !m.flags.has('\\Seen')).length,
      subscribed: f.subscribed,
    }));
    return found({ folders, nextCursor: null }, folders.length, null);
  },

  'imap.search': (box, _login, input) => {
    const folder = folderAt(box, input.folder);
    if (!folder) return miss('folder_not_found');
    const before = input.cursor ? decodeSearchCursor(input.cursor, folder.path, folder.uidValidity) : null;
    const day = (iso: string) => iso.slice(0, 10);
    const all = folder.messages
      .filter((m) => {
        if (input.from && !addressMatches(m.from, input.from)) return false;
        if (input.to && !m.to.some((a) => addressMatches(a, input.to!))) return false;
        if (input.subject && !contains(m.subject, input.subject)) return false;
        if (input.text) {
          const haystack = [m.subject, m.text, m.html, ...[m.from, ...m.to, ...m.cc].map((a) => (a ? `${a.name ?? ''} ${a.address ?? ''}` : ''))].join(' ');
          if (!contains(haystack, input.text)) return false;
        }
        if (input.since && day(m.internalDate) < input.since) return false;
        if (input.before && day(m.internalDate) >= input.before) return false;
        if (input.unseen !== undefined && m.flags.has('\\Seen') === input.unseen) return false;
        if (input.flagged !== undefined && m.flags.has('\\Flagged') !== input.flagged) return false;
        return true;
      })
      .sort((a, b) => b.uid - a.uid);
    if (!all.length) return miss('no_results');
    const rest = before === null ? all : all.filter((m) => m.uid < before);
    const page = rest.slice(0, input.limit);
    const nextCursor = rest.length > page.length ? encodeSearchCursor(folder.path, folder.uidValidity, page[page.length - 1]!.uid) : null;
    const messages = page.map((m) => summaryOf(folder, m));
    return found({ folder: folder.path, total: all.length, messages, nextCursor }, messages.length, nextCursor);
  },

  'imap.message': (box, _login, input) => {
    const hit = messageAt(box, input.id);
    if (!hit) return miss('not_found');
    const { folder, message: m } = hit;
    const text = cut(m.text, input.maxBodyChars);
    const html = cut(m.html, input.maxBodyChars);
    let part = m.text !== null && m.html !== null ? 3 : 2;
    const detail: MessageDetail = {
      ...summaryOf(folder, m),
      references: m.references,
      replyTo: m.replyTo,
      bcc: m.bcc,
      text: text.value,
      html: html.value,
      textTruncated: text.truncated,
      htmlTruncated: html.truncated,
      attachments: m.attachments.map((a) => ({
        partId: String(part++),
        filename: a.filename,
        mimeType: a.mimeType,
        size: base64Size(a.content.length),
        contentId: a.contentId ?? null,
        inline: a.inline ?? false,
      })),
    };
    return found(detail, 1);
  },

  'imap.thread': (box, _login, input) => {
    const hit = messageAt(box, input.id);
    if (!hit) return miss('not_found');
    const own = hit.message;
    const ids = new Set([...own.references, own.inReplyTo, own.messageId].filter((id): id is string => !!id));
    const root = own.references[0] ?? own.inReplyTo ?? own.messageId ?? null;
    const sent = folderWithRole(box, 'sent');
    const folders = [...new Set([hit.folder, folderAt(box, 'INBOX'), sent].filter((f): f is FakeFolder => !!f))];
    const seen = new Set<string>();
    const messages: MessageSummary[] = [];
    for (const folder of folders) {
      for (const m of folder.messages) {
        const related = m === own || (m.messageId && ids.has(m.messageId)) || (m.inReplyTo && ids.has(m.inReplyTo)) || m.references.some((r) => ids.has(r));
        if (!related) continue;
        const summary = summaryOf(folder, m);
        const key = summary.messageId ?? summary.id;
        if (seen.has(key)) continue;
        seen.add(key);
        messages.push(summary);
      }
    }
    const when = (m: MessageSummary) => Date.parse(m.date ?? m.receivedAt ?? '') || 0;
    messages.sort((a, b) => when(a) - when(b));
    const list = messages.slice(-input.limit);
    return found({ root, messages: list, nextCursor: null }, list.length, null);
  },

  'imap.mailbox_info': (box, login) => {
    const roles = box.folders.flatMap((f) => {
      const role = roleOf(f.path, f.specialUse);
      return role ? [{ role, path: f.path }] : [];
    });
    return found(
      {
        email: login.email,
        imapHost: normalizeMailHost(login.imap.host),
        smtpHost: login.smtp ? normalizeMailHost(login.smtp.host) : null,
        capabilities: ['IDLE', 'IMAP4REV1', 'MOVE', 'SPECIAL-USE', 'UIDPLUS'],
        quota: null,
        roles,
      },
      1,
    );
  },

  'imap.create_draft': (box, login, input) => {
    const attachments = decodeAttachments(input.attachments);
    const drafts = folderWithRole(box, 'drafts');
    if (!drafts) return miss('folder_not_found');
    const messageId = newMessageId(login.email);
    const m = append(drafts, {
      flags: new Set(['\\Draft', '\\Seen']),
      messageId,
      inReplyTo: null,
      references: [],
      from: { name: login.displayName ?? null, address: login.email },
      to: input.to.map((a) => ({ name: null, address: a })),
      cc: (input.cc ?? []).map((a) => ({ name: null, address: a })),
      bcc: (input.bcc ?? []).map((a) => ({ name: null, address: a })),
      replyTo: input.replyTo ? [{ name: null, address: input.replyTo }] : [],
      subject: input.subject,
      text: input.text ?? null,
      html: input.html ?? null,
      attachments: attachments.map((a) => ({ filename: a.filename, mimeType: a.contentType, content: a.content })),
    });
    return found({ id: formatMessageId(drafts.path, drafts.uidValidity, m.uid), folder: drafts.path, messageId }, 1);
  },

  'imap.send': function (this: FakeMailClient, box, login, input) {
    const attachments = decodeAttachments(input.attachments);
    return this.deliver(box, login, 'imap.send', { ...input, attachments }, input.saveToSent);
  },

  'imap.reply': function (this: FakeMailClient, box, login, input) {
    const attachments = decodeAttachments(input.attachments);
    const hit = messageAt(box, input.id);
    if (!hit) return miss('not_found');
    const m = hit.message;
    const own = [login.email, login.imap.username ?? login.email].filter((a) => a.includes('@'));
    const { to, cc } = replyRecipients({ from: m.from, replyTo: m.replyTo, to: m.to, cc: m.cc }, own, input.replyAll, input.cc);
    if (!to.length) throw new MailError('bad_input', 'The original message has no sender to reply to.');
    return this.deliver(
      box,
      login,
      'imap.reply',
      {
        to,
        cc,
        subject: replySubject(m.subject),
        text: input.text,
        html: input.html,
        inReplyTo: m.messageId ?? undefined,
        references: replyReferences(m),
        attachments,
      },
      input.saveToSent,
      () => m.flags.add('\\Answered'),
    );
  },

  'imap.forward': function (this: FakeMailClient, box, login, input) {
    const hit = messageAt(box, input.id);
    if (!hit) return miss('not_found');
    const m = hit.message;
    const bodies = forwardBodies(input.note, { ...m, date: m.date });
    const attachments = input.includeAttachments ? m.attachments.map((a) => ({ filename: a.filename, contentType: a.mimeType, content: a.content })) : [];
    checkAttachmentSize(attachments, 'The original’s attachments');
    return this.deliver(
      box,
      login,
      'imap.forward',
      {
        to: input.to,
        cc: input.cc,
        bcc: input.bcc,
        subject: forwardSubject(m.subject),
        text: bodies.text,
        ...(bodies.html !== null ? { html: bodies.html } : {}),
        attachments,
      },
      input.saveToSent,
      () => m.flags.add('$Forwarded'),
    );
  },

  'imap.move': (box, _login, input) => {
    const wanted = input.to.trim();
    const destination =
      (DESTINATION_ROLES.has(wanted.toLowerCase()) ? folderWithRole(box, wanted.toLowerCase() as FolderRole) : null) ?? folderAt(box, wanted);
    if (!destination) return miss('folder_not_found');
    const { present, missing } = locate(box, input.ids);
    if (!present.length) return miss('not_found');
    const moved = present.map(({ id, folder, message }) => {
      if (folder === destination) return { id, newId: id };
      folder.messages.splice(folder.messages.indexOf(message), 1);
      const uid = destination.uidNext++;
      destination.messages.push({ ...message, uid });
      return { id, newId: formatMessageId(destination.path, destination.uidValidity, uid) };
    });
    return found({ folder: destination.path, moved, missing }, moved.length);
  },

  'imap.update_flags': (box, _login, input) => {
    const { present, missing } = locate(box, input.ids);
    if (!present.length) return miss('not_found');
    for (const { message } of present) {
      for (const flag of input.add ?? []) message.flags.add(imapFlagOf(flag));
      for (const flag of input.remove ?? []) message.flags.delete(imapFlagOf(flag));
    }
    return found({ updated: present.map((p) => p.id), missing }, present.length);
  },
};
