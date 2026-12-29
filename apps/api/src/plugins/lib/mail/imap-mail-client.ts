// Otterflo's own IMAP and SMTP client for direct mailboxes (contracts/plugins.md, "IMAP
// mailboxes"). imapflow speaks IMAP, nodemailer SMTP submission and MIME, mailparser reads
// messages. Always TLS with the certificate checked in full: implicit TLS on 993 and 465,
// STARTTLS required on 143 and 587 (no STARTTLS, no login), never plain text, never port 25.
// Every connection goes to the address the host guard checked. Nothing here logs: the libraries'
// loggers are off (a LOGIN line carries the password), and neither passwords nor message bodies
// are ever written anywhere. Framework-free.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { ImapFlow, type FetchMessageObject, type FetchQueryObject, type ListResponse, type MailboxObject, type MessageStructureObject, type SearchObject } from 'imapflow';
import { simpleParser, type AddressObject, type EmailAddress, type ParsedMail } from 'mailparser';
import nodemailer, { type Transporter } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import { inboxDetail, mailErrorOf, MailProblemError, runMailChecks, serverOf, type MailServer } from './checks.js';
import { normalizeMailHost, resolveMailHost } from './host-guard.js';
import {
  MailError,
  parseMailInput,
  type FolderRole,
  type MailAddress,
  type MailCheckResult,
  type MailClient,
  type MailInput,
  type MailLogin,
  type MailResult,
  type MailSku,
  type MessageDetail,
  type MessageSummary,
  type SentMail,
} from './mail-client.js';
import {
  checkAttachmentSize,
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
  isoOrNull,
  miss,
  newMessageId,
  parseMessageId,
  replyRecipients,
  replyReferences,
  replySubject,
  roleOf,
  addressOf,
  canceledError,
  cut,
  noSmtpError,
  SENDING_SKUS,
  type MessageRef,
  type OutgoingAttachment,
} from './mail-shapes.js';

export interface ImapMailClientOptions {
  /** ALLOW_PRIVATE_MAIL_HOSTS. */
  allowPrivateHosts: boolean;
  /** Each connection: resolving, TCP, TLS, greeting and login (default 10 seconds). */
  connectTimeoutMs?: number;
  /** All three checks together (default 20 seconds). */
  checkTimeoutMs?: number;
  /** One call, waiting for a session included (default 30 seconds). */
  callTimeoutMs?: number;
  /** How host names resolve (tests). */
  resolve?: Resolve;
}

/** At most this many IMAP sessions at once per mailbox (IMAP host and username). */
export const MAX_SESSIONS_PER_MAILBOX = 2;
/** A session nobody uses for this long is logged out. */
export const SESSION_IDLE_MS = 60_000;
/** The most of a message read at once: enough for 10 MB of attachments, base64-encoded. */
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
/** The thread search's message ids (the newest References). */
const MAX_THREAD_IDS = 10;
/** How much of a message's text goes to the SMTP library at a time. */
const TEXT_PIECE = 64 * 1024;

const SUMMARY_QUERY: FetchQueryObject = { uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true };
const noop = () => undefined;

/* ───────────────────────────── the session pool ───────────────────────────── */

export interface PoolSession {
  readonly usable: boolean;
  close(): void;
}

interface IdleEntry<S> {
  session: S;
  fingerprint: string;
  timer: NodeJS.Timeout | null;
}

interface Slot<S> {
  idle: Array<IdleEntry<S>>;
  busy: number;
  waiters: Array<() => void>;
}

/**
 * Sessions per mailbox: at most `max` open at once (busy or idle), an idle one closed after
 * `idleMs`. A session is reused only by the same login (`fingerprint`: a hash of port, security,
 * username and password), so a new password never rides an old session.
 */
export class SessionPool<S extends PoolSession> {
  private readonly slots = new Map<string, Slot<S>>();
  private closed = false;

  constructor(
    private readonly max = MAX_SESSIONS_PER_MAILBOX,
    private readonly idleMs = SESSION_IDLE_MS,
  ) {}

  async acquire(key: string, fingerprint: string, open: () => Promise<S>, signal?: AbortSignal): Promise<S> {
    for (;;) {
      if (signal?.aborted) throw canceledError();
      if (this.closed) throw new MailError('failed', 'The mail client is shutting down.');
      const slot = this.slot(key);
      for (const entry of [...slot.idle]) {
        if (entry.fingerprint !== fingerprint || !entry.session.usable) this.drop(key, slot, entry);
      }
      const entry = slot.idle.pop();
      if (entry) {
        if (entry.timer) clearTimeout(entry.timer);
        slot.busy++;
        return entry.session;
      }
      if (slot.busy + slot.idle.length < this.max) {
        slot.busy++;
        try {
          return await open();
        } catch (error) {
          slot.busy--;
          this.wake(key, slot);
          throw error;
        }
      }
      await this.wait(slot, signal);
    }
  }

  /** Gives a session back: kept for reuse when `reusable`, else closed. */
  release(key: string, session: S, fingerprint: string, reusable: boolean): void {
    const slot = this.slots.get(key);
    if (!slot) {
      session.close();
      return;
    }
    slot.busy = Math.max(0, slot.busy - 1);
    if (reusable && !this.closed && session.usable) {
      const entry: IdleEntry<S> = { session, fingerprint, timer: null };
      entry.timer = setTimeout(() => this.drop(key, slot, entry), this.idleMs);
      entry.timer.unref?.();
      slot.idle.push(entry);
    } else {
      session.close();
    }
    this.wake(key, slot);
  }

  /** How many sessions are open for a mailbox (tests). */
  open(key: string): { busy: number; idle: number } {
    const slot = this.slots.get(key);
    return { busy: slot?.busy ?? 0, idle: slot?.idle.length ?? 0 };
  }

  /** Closes every idle session; busy ones close when they come back. */
  closeAll(): void {
    this.closed = true;
    for (const [key, slot] of this.slots) {
      for (const entry of [...slot.idle]) this.drop(key, slot, entry);
      for (const wake of slot.waiters.splice(0)) wake();
    }
  }

  private slot(key: string): Slot<S> {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = { idle: [], busy: 0, waiters: [] };
      this.slots.set(key, slot);
    }
    return slot;
  }

  private drop(key: string, slot: Slot<S>, entry: IdleEntry<S>): void {
    const at = slot.idle.indexOf(entry);
    if (at >= 0) slot.idle.splice(at, 1);
    if (entry.timer) clearTimeout(entry.timer);
    entry.session.close();
    this.wake(key, slot);
  }

  private wake(key: string, slot: Slot<S>): void {
    const next = slot.waiters.shift();
    if (next) next();
    else if (!slot.busy && !slot.idle.length && this.slots.get(key) === slot) this.slots.delete(key);
  }

  private wait(slot: Slot<S>, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const done = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const at = slot.waiters.indexOf(done);
        if (at >= 0) slot.waiters.splice(at, 1);
        reject(canceledError());
      };
      slot.waiters.push(done);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/** One IMAP session: an ImapFlow connection, logged in. */
class ImapSession implements PoolSession {
  constructor(readonly client: ImapFlow) {}

  get usable(): boolean {
    return this.client.usable;
  }

  close(): void {
    closeImap(this.client);
  }
}

/** Logs out politely (at most 3 seconds), then closes the socket. Never throws. */
function closeImap(client: ImapFlow): void {
  const shut = () => {
    try {
      client.close();
    } catch {
      // already closed
    }
  };
  if (!client.usable) return shut();
  const timer = setTimeout(shut, 3_000);
  timer.unref?.();
  client
    .logout()
    .catch(noop)
    .finally(() => {
      clearTimeout(timer);
      shut();
    });
}

/** `work`, or a timeout after `ms` (calling `onTimeout` to stop it). */
function withTimer<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new MailProblemError('unreachable', 'timeout'));
    }, Math.max(0, ms));
  });
  work.catch(noop);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const usernameOf = (login: MailLogin) => login.imap.username ?? login.email;
const poolKey = (login: MailLogin) => `${normalizeMailHost(login.imap.host)}|${usernameOf(login).toLowerCase()}`;
const fingerprintOf = (login: MailLogin) =>
  createHash('sha256').update(JSON.stringify([login.imap.port, login.imap.security, usernameOf(login), login.password])).digest('hex');

/* ───────────────────────────── one call ───────────────────────────── */

/** What a handler uses: the call's IMAP session (opened on first use) and SMTP submissions. */
class Call {
  private session: ImapSession | null = null;
  private readonly transports = new Set<Transporter>();
  private broken = false;
  /** Which server the call last talked to, for its error's sentence. */
  server: MailServer = 'imap';
  /** What an email that went out answers, from the moment the server took it: what follows can't make it a failure. */
  sent: MailResult | null = null;
  /** Raised once the server has all it needs to do what was asked: from here, a lost answer leaves nobody able to tell. */
  mayBeDone = false;

  constructor(
    private readonly owner: ImapMailClient,
    readonly login: MailLogin,
    readonly signal: AbortSignal,
  ) {}

  async imap(): Promise<ImapFlow> {
    if (this.broken) throw new MailError('failed', 'The call was stopped.');
    if (!this.session) {
      this.server = 'imap';
      this.session = await this.owner.pool.acquire(
        poolKey(this.login),
        fingerprintOf(this.login),
        async () => new ImapSession(await this.owner.connectImap(this.login, this.owner.connectTimeoutMs)),
        this.signal,
      );
      if (this.broken) {
        this.finish();
        throw new MailError('failed', 'The call was stopped.');
      }
    }
    this.server = 'imap';
    return this.session.client;
  }

  /** Runs `work` on a new SMTP connection, closed afterward. */
  async smtp<T>(work: (transport: Transporter) => Promise<T>): Promise<T> {
    // A call that timed out or was canceled never sends afterward.
    if (this.broken) throw new MailError('failed', 'The call was stopped.');
    this.server = 'smtp';
    const transport = await this.owner.smtpTransport(this.login, this.owner.connectTimeoutMs);
    if (this.broken) {
      transport.close();
      throw new MailError('failed', 'The call was stopped.');
    }
    this.transports.add(transport);
    try {
      return await work(transport);
    } finally {
      this.transports.delete(transport);
      transport.close();
    }
  }

  /** Stops everything in flight: the session is closed, never pooled. */
  stop(): void {
    this.broken = true;
    if (this.session) this.session.client.close();
    for (const transport of this.transports) transport.close();
  }

  finish(): void {
    const session = this.session;
    this.session = null;
    if (session) this.owner.pool.release(poolKey(this.login), session, fingerprintOf(this.login), !this.broken);
  }
}

type Handler<S extends MailSku> = (call: Call, input: MailInput<S>) => Promise<MailResult>;

/* ───────────────────────────── the client ───────────────────────────── */

export class ImapMailClient implements MailClient {
  /** @internal Open IMAP sessions, per mailbox. */
  readonly pool = new SessionPool<ImapSession>();
  readonly connectTimeoutMs: number;
  private readonly checkTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly allowPrivateHosts: boolean;
  private readonly resolve: Resolve | undefined;

  constructor(options: ImapMailClientOptions) {
    this.allowPrivateHosts = options.allowPrivateHosts;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.checkTimeoutMs = options.checkTimeoutMs ?? 20_000;
    this.callTimeoutMs = options.callTimeoutMs ?? 30_000;
    this.resolve = options.resolve;
  }

  /** W123's checks on a fresh connection (never a pooled one): sign_in, inbox, send. */
  async check(login: MailLogin): Promise<MailCheckResult> {
    const deadline = Date.now() + this.checkTimeoutMs;
    const budget = () => Math.max(0, Math.min(this.connectTimeoutMs, deadline - Date.now()));
    const opened: { client: ImapFlow | null } = { client: null };
    try {
      return await runMailChecks(login, {
        signIn: async () => {
          opened.client = await this.connectImap(login, budget());
          return normalizeMailHost(login.imap.host);
        },
        inbox: async () => {
          const client = opened.client!;
          const work = (async () => {
            const folders = await client.list();
            const inbox = await client.status('INBOX', { messages: true });
            return inboxDetail(inbox ? (inbox.messages ?? 0) : 0, folders.length);
          })();
          return withTimer(work, budget(), () => client.close());
        },
        send: login.smtp
          ? async () => {
              const transport = await this.smtpTransport(login, budget());
              try {
                // EHLO, TLS, AUTH, QUIT: never MAIL FROM, so nothing is sent.
                await withTimer(transport.verify(), budget(), () => transport.close());
              } finally {
                transport.close();
              }
              return normalizeMailHost(login.smtp!.host);
            }
          : null,
      });
    } finally {
      if (opened.client) closeImap(opened.client);
    }
  }

  async run(login: MailLogin, sku: MailSku, input: Record<string, unknown>, signal?: AbortSignal): Promise<MailResult> {
    const parsed = parseMailInput(sku, input);
    if (SENDING_SKUS.has(sku) && !login.smtp) {
      throw noSmtpError(login);
    }
    if (signal?.aborted) throw canceledError();
    const handler = HANDLERS[sku] as Handler<MailSku>;
    const controller = new AbortController();
    const call = new Call(this, login, controller.signal);
    const onAbort = () => controller.abort('canceled');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort('timeout'), this.callTimeoutMs);
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
    });
    stopped.catch(noop);
    const work = handler(call, parsed as MailInput<MailSku>);
    work.catch(noop);
    try {
      return await Promise.race([work, stopped]);
    } catch (error) {
      if (controller.signal.aborted) {
        call.stop();
        if (controller.signal.reason === 'timeout') {
          // It went out, and only filing its copy took too long.
          if (call.sent) return call.sent;
          const { host } = serverOf(login, call.server);
          throw new MailError('unreachable', `${host} took too long to answer (more than ${Math.round(this.callTimeoutMs / 1000)} seconds).`, call.mayBeDone);
        }
        throw canceledError();
      }
      const failure = mailErrorOf(error, call.server, login);
      throw call.mayBeDone ? new MailError(failure.code, failure.message, true) : failure;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      call.finish();
    }
  }

  /** Logs out every idle session (the module's shutdown). */
  close(): void {
    this.pool.closeAll();
  }

  /** @internal A logged-in IMAP connection to the checked address, within `budgetMs`. */
  async connectImap(login: MailLogin, budgetMs: number): Promise<ImapFlow> {
    const started = Date.now();
    const target = await resolveMailHost(login.imap.host, { allowPrivateHosts: this.allowPrivateHosts, resolve: this.resolve, timeoutMs: Math.max(1, budgetMs) });
    const left = Math.max(1, budgetMs - (Date.now() - started));
    const client = new ImapFlow({
      host: target.address,
      port: login.imap.port,
      secure: login.imap.security === 'tls',
      ...(login.imap.security === 'starttls' ? { doSTARTTLS: true } : {}),
      ...(target.servername ? { servername: target.servername } : {}),
      auth: { user: usernameOf(login), pass: login.password },
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(target.servername ? { servername: target.servername } : {}) },
      clientInfo: { name: 'Otterflo' },
      logger: false,
      emitLogs: false,
      logRaw: false,
      disableAutoIdle: true,
      connectionTimeout: left,
      greetingTimeout: left,
      // Longer than a pooled session stays idle, so the pool, not the socket, closes it.
      socketTimeout: SESSION_IDLE_MS + 30_000,
    });
    // Failures reach the command waiting on them; an unheard 'error' event would end the process.
    client.on('error', noop);
    await withTimer(client.connect(), left, () => client.close());
    return client;
  }

  /** @internal An SMTP submission transport to the checked address (one connection, no pool). */
  async smtpTransport(login: MailLogin, budgetMs: number): Promise<Transporter> {
    const smtp = login.smtp;
    if (!smtp) throw noSmtpError(login);
    const started = Date.now();
    const target = await resolveMailHost(smtp.host, { allowPrivateHosts: this.allowPrivateHosts, resolve: this.resolve, timeoutMs: Math.max(1, budgetMs) });
    const left = Math.max(1, budgetMs - (Date.now() - started));
    return nodemailer.createTransport({
      host: target.address,
      port: smtp.port,
      secure: smtp.security === 'tls',
      requireTLS: smtp.security === 'starttls',
      ...(target.servername ? { servername: target.servername } : {}),
      auth: { user: smtp.username ?? usernameOf(login), pass: smtp.password ?? login.password },
      forceAuth: true,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(target.servername ? { servername: target.servername } : {}) },
      connectionTimeout: left,
      greetingTimeout: left,
      socketTimeout: this.callTimeoutMs,
      logger: false,
      debug: false,
      transactionLog: false,
    });
  }
}

/* ───────────────────────────── IMAP helpers ───────────────────────────── */

/** The server said NO or BAD to a command (an unknown folder, a refused keyword). */
const isRefusal = (error: unknown): boolean => {
  const e = error as { responseStatus?: string; mailboxMissing?: boolean; code?: string } | null;
  return !!e && (e.responseStatus === 'NO' || e.responseStatus === 'BAD' || e.mailboxMissing === true || e.code === 'NotFound');
};

/** Runs `work` with `path` selected (EXAMINE when read-only), or null when the folder isn't there. */
async function inFolder<T>(client: ImapFlow, path: string, readOnly: boolean, work: (mailbox: MailboxObject) => Promise<T>): Promise<T | null> {
  let lock;
  try {
    lock = await client.getMailboxLock(path, { readOnly });
  } catch (error) {
    if (isRefusal(error)) return null;
    throw error;
  }
  try {
    const mailbox = client.mailbox;
    if (!mailbox) return null;
    return await work(mailbox);
  } finally {
    lock.release();
  }
}

const selectable = (entry: ListResponse) => !entry.flags.has('\\Noselect') && !entry.flags.has('\\NonExistent');

async function folderWithRole(client: ImapFlow, role: FolderRole): Promise<string | null> {
  const list = await client.list();
  return list.find((entry) => selectable(entry) && roleOf(entry.path, entry.specialUse) === role)?.path ?? null;
}

interface AttachmentInfo {
  partId: string;
  filename: string | null;
  mimeType: string;
  size: number | null;
  contentId: string | null;
  inline: boolean;
}

/** The attachments a BODYSTRUCTURE lists: every leaf that isn't a text body. */
function attachmentsOf(node: MessageStructureObject | undefined): AttachmentInfo[] {
  const out: AttachmentInfo[] = [];
  const visit = (part: MessageStructureObject) => {
    if (part.childNodes?.length && part.type.toLowerCase().startsWith('multipart/')) {
      part.childNodes.forEach(visit);
      return;
    }
    const type = part.type.toLowerCase();
    const disposition = part.disposition?.toLowerCase() ?? null;
    const filename = part.dispositionParameters?.filename ?? part.parameters?.name ?? null;
    const body = (type === 'text/plain' || type === 'text/html') && disposition !== 'attachment' && !filename;
    if (body || type.startsWith('multipart/')) return;
    out.push({
      partId: part.part ?? '1',
      filename,
      mimeType: type,
      size: part.size ?? null,
      contentId: part.id ?? null,
      inline: disposition === 'inline',
    });
  };
  if (node) visit(node);
  return out;
}

function summaryOf(folder: string, uidValidity: bigint, m: FetchMessageObject): MessageSummary {
  const envelope = m.envelope ?? {};
  return {
    id: formatMessageId(folder, uidValidity, m.uid),
    folder,
    uid: m.uid,
    messageId: envelope.messageId ?? null,
    inReplyTo: envelope.inReplyTo ?? null,
    from: envelope.from?.[0] ? addressOf(envelope.from[0]) : null,
    to: (envelope.to ?? []).map(addressOf),
    cc: (envelope.cc ?? []).map(addressOf),
    subject: envelope.subject ?? null,
    date: isoOrNull(envelope.date),
    receivedAt: isoOrNull(m.internalDate),
    ...flagFields(m.flags ?? []),
    size: m.size ?? null,
    hasAttachments: attachmentsOf(m.bodyStructure).some((a) => !a.inline),
  };
}

/** The message ids a References header lists, oldest first. */
function referencesOf(headers: Buffer | undefined): string[] {
  if (!headers) return [];
  const unfolded = headers.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const line = /^references:(.*)$/im.exec(unfolded);
  return line ? (line[1]!.match(/<[^<>\s]+>/g) ?? []) : [];
}

function addressesOf(value: AddressObject | AddressObject[] | undefined): MailAddress[] {
  const out: MailAddress[] = [];
  const visit = (list: EmailAddress[]) => {
    for (const entry of list) {
      if (entry.group) visit(entry.group);
      else out.push({ name: entry.name || null, address: entry.address || null });
    }
  };
  for (const object of Array.isArray(value) ? value : value ? [value] : []) visit(object.value);
  return out;
}

/** UIDs of `uids` that still exist in the selected folder. */
async function existing(client: ImapFlow, uids: number[]): Promise<Set<number>> {
  if (!uids.length) return new Set();
  const hits = await client.search({ uid: uids.join(',') }, { uid: true });
  return new Set(hits || []);
}

/** The original message of a reply or a forward: its summary, References and (optionally) source. */
async function original(
  client: ImapFlow,
  ref: MessageRef,
  withSource: boolean,
): Promise<{
  summary: MessageSummary;
  references: string[];
  replyTo: MailAddress[];
  attachments: AttachmentInfo[];
  source: Buffer | null;
  partial: boolean;
} | null> {
  return inFolder(client, ref.folder, true, async (mailbox) => {
    if (String(mailbox.uidValidity) !== ref.uidValidity) return null;
    const m = await client.fetchOne(
      String(ref.uid),
      { ...SUMMARY_QUERY, headers: ['references', 'reply-to'], ...(withSource ? { source: { maxLength: MAX_SOURCE_BYTES } } : {}) },
      { uid: true },
    );
    if (!m) return null;
    const summary = summaryOf(mailbox.path, mailbox.uidValidity, m);
    const replyTo = m.headers && /^reply-to:/im.test(m.headers.toString('utf8')) ? (m.envelope?.replyTo ?? []).map(addressOf) : [];
    return {
      summary,
      references: referencesOf(m.headers),
      replyTo,
      attachments: attachmentsOf(m.bodyStructure),
      source: m.source ?? null,
      partial: (m.size ?? 0) > MAX_SOURCE_BYTES,
    };
  }).then((value) => value ?? null);
}

async function parse(source: Buffer): Promise<ParsedMail> {
  return simpleParser(source, { skipHtmlToText: true, skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true, keepCidLinks: true });
}

/* ───────────────────────────── composing and sending ───────────────────────────── */

export interface Outgoing {
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  text?: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: Array<OutgoingAttachment & { cid?: string }>;
}

/** The message as it goes out (no Bcc header) and as it is filed (Bcc kept), same Message-ID. */
export async function composeMessage(login: MailLogin, mail: Outgoing): Promise<{ wire: Buffer; copy: Buffer; messageId: string; date: Date }> {
  const messageId = newMessageId(login.email);
  const date = new Date();
  const composer = new MailComposer({
    from: login.displayName ? { name: login.displayName, address: login.email } : login.email,
    to: mail.to,
    cc: mail.cc?.length ? mail.cc : undefined,
    bcc: mail.bcc?.length ? mail.bcc : undefined,
    replyTo: mail.replyTo,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    inReplyTo: mail.inReplyTo,
    references: mail.references?.length ? mail.references : undefined,
    attachments: mail.attachments?.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content, ...(a.cid ? { cid: a.cid } : {}) })),
    messageId,
    date,
    disableFileAccess: true,
    disableUrlAccess: true,
    xMailer: false,
  });
  const node = composer.compile();
  const wire = await node.build();
  node.keepBcc = true;
  const copy = await node.build();
  return { wire, copy, messageId, date };
}

const addressText = (entry: unknown): string =>
  typeof entry === 'string' ? entry : entry && typeof entry === 'object' && 'address' in entry ? String((entry as { address: unknown }).address) : String(entry);

/** A message's text as it is sent, in pieces, so that `done` runs at its end and not while most of it still waits. */
async function* piecesOf(text: AsyncIterable<Buffer>, done: () => void): AsyncGenerator<Buffer> {
  for await (const chunk of text) {
    for (let at = 0; at < chunk.length; at += TEXT_PIECE) yield chunk.subarray(at, at + TEXT_PIECE);
  }
  done();
}

/** Submits over SMTP. Refused recipients and size are answers (misses); anything else throws. */
async function submit(call: Call, mail: Outgoing, wire: Buffer): Promise<{ accepted: string[]; rejected: string[] } | MailResult> {
  const recipients = [...new Set([...mail.to, ...(mail.cc ?? []), ...(mail.bcc ?? [])].map((a) => a.toLowerCase()))];
  try {
    // The signal ends a sending that is under way: closing the transport alone doesn't, and the email could go out after the call had failed.
    const info = await call.smtp((transport) => {
      // The text is read only once the server has agreed to take it. Until its end, the server has no email to send on.
      transport.use('stream', (message, done) => {
        message.message.processFunc((text) => Readable.from(piecesOf(text as AsyncIterable<Buffer>, () => (call.mayBeDone = true))));
        done();
      });
      return transport.sendMail({ envelope: { from: call.login.email, to: recipients }, raw: wire, signal: call.signal });
    });
    const accepted = (info.accepted ?? []).map(addressText);
    if (!accepted.length) return miss('recipients_rejected');
    return { accepted, rejected: (info.rejected ?? []).map(addressText) };
  } catch (error) {
    const e = error as { code?: string; responseCode?: number };
    // The server answered, and it said no.
    if (e.responseCode && e.responseCode >= 400) call.mayBeDone = false;
    if (e.responseCode === 552 || e.responseCode === 523) return miss('too_large');
    if (e.code === 'EENVELOPE') return miss('recipients_rejected');
    if (e.code === 'EMESSAGE') return miss('message_rejected');
    throw mailErrorOf(error, 'smtp', call.login);
  }
}

/** Files the sent copy in Sent. Mail that went out stays sent when this fails: `filed: false`. */
async function fileInSent(call: Call, copy: Buffer, date: Date): Promise<{ filed: boolean; sentId: string | null }> {
  try {
    const client = await call.imap();
    const sent = await folderWithRole(client, 'sent');
    if (!sent) return { filed: false, sentId: null };
    const appended = await client.append(sent, copy, ['\\Seen'], date);
    if (!appended) return { filed: false, sentId: null };
    const sentId = appended.uid && appended.uidValidity !== undefined ? formatMessageId(appended.destination || sent, appended.uidValidity, appended.uid) : null;
    return { filed: true, sentId };
  } catch {
    return { filed: false, sentId: null };
  }
}

/** Sets a flag on the original after a reply or forward; a server that refuses it changes nothing. */
async function markOriginal(call: Call, ref: MessageRef, flag: string): Promise<void> {
  try {
    const client = await call.imap();
    await inFolder(client, ref.folder, false, async (mailbox) => {
      if (String(mailbox.uidValidity) === ref.uidValidity) await client.messageFlagsAdd(String(ref.uid), [flag], { uid: true });
    });
  } catch {
    // Best effort: the mail went out either way.
  }
}

async function sendAndFile(call: Call, mail: Outgoing, saveToSent: boolean, after?: () => Promise<void>): Promise<MailResult> {
  const { wire, copy, messageId, date } = await composeMessage(call.login, mail);
  const result = await submit(call, mail, wire);
  if ('found' in result) return result;
  const answer = (filing: Pick<SentMail, 'filed' | 'sentId'>): MailResult =>
    found({ sent: true, messageId, accepted: result.accepted, rejected: result.rejected, ...filing } satisfies SentMail, 1);
  call.sent = answer({ filed: false, sentId: null });
  if (after) await after();
  return saveToSent ? answer(await fileInSent(call, copy, date)) : call.sent;
}

/* ───────────────────────────── the APIs ───────────────────────────── */

const HANDLERS: { [S in MailSku]: Handler<S> } = {
  'imap.folders': async (call) => {
    const client = await call.imap();
    const list = await client.list({ statusQuery: { messages: true, unseen: true } });
    const folders = list.map((entry) => ({
      path: entry.path,
      name: entry.name,
      delimiter: entry.delimiter || null,
      role: roleOf(entry.path, entry.specialUse),
      messages: selectable(entry) ? (entry.status?.messages ?? null) : null,
      unseen: selectable(entry) ? (entry.status?.unseen ?? null) : null,
      subscribed: entry.subscribed,
    }));
    return found({ folders, nextCursor: null }, folders.length, null);
  },

  'imap.search': async (call, input) => {
    const client = await call.imap();
    const result = await inFolder(client, input.folder, true, async (mailbox) => {
      const before = input.cursor ? decodeSearchCursor(input.cursor, mailbox.path, mailbox.uidValidity) : null;
      const query: SearchObject = {};
      if (input.from) query.from = input.from;
      if (input.to) query.to = input.to;
      if (input.subject) query.subject = input.subject;
      if (input.text) query.text = input.text;
      if (input.since) query.since = new Date(`${input.since}T00:00:00Z`);
      if (input.before) query.before = new Date(`${input.before}T00:00:00Z`);
      if (input.unseen !== undefined) query.seen = !input.unseen;
      if (input.flagged !== undefined) query.flagged = input.flagged;
      const all = ((await client.search(Object.keys(query).length ? query : { all: true }, { uid: true })) || []).sort((a, b) => b - a);
      if (!all.length) return miss('no_results');
      const rest = before === null ? all : all.filter((uid) => uid < before);
      const page = rest.slice(0, input.limit);
      const fetched = page.length ? await client.fetchAll(page.join(','), SUMMARY_QUERY, { uid: true }) : [];
      const byUid = new Map(fetched.map((m) => [m.uid, m]));
      const messages = page.flatMap((uid) => {
        const m = byUid.get(uid);
        return m ? [summaryOf(mailbox.path, mailbox.uidValidity, m)] : [];
      });
      const nextCursor = rest.length > page.length ? encodeSearchCursor(mailbox.path, mailbox.uidValidity, page[page.length - 1]!) : null;
      return found({ folder: mailbox.path, total: all.length, messages, nextCursor }, messages.length, nextCursor);
    });
    return result ?? miss('folder_not_found');
  },

  'imap.message': async (call, input) => {
    const ref = parseMessageId(input.id);
    if (!ref) return miss('not_found');
    const client = await call.imap();
    const got = await original(client, ref, true);
    if (!got || !got.source) return miss('not_found');
    const parsed = await parse(got.source);
    const text = cut(parsed.text, input.maxBodyChars);
    const html = cut(parsed.html === false ? null : parsed.html, input.maxBodyChars);
    const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : got.references;
    const detail: MessageDetail = {
      ...got.summary,
      references,
      replyTo: addressesOf(parsed.replyTo),
      bcc: addressesOf(parsed.bcc),
      text: text.value,
      html: html.value,
      textTruncated: text.truncated || (got.partial && text.value !== null),
      htmlTruncated: html.truncated || (got.partial && html.value !== null),
      attachments: got.attachments,
    };
    return found(detail, 1);
  },

  'imap.thread': async (call, input) => {
    const ref = parseMessageId(input.id);
    if (!ref) return miss('not_found');
    const client = await call.imap();
    const got = await original(client, ref, false);
    if (!got) return miss('not_found');
    const own = got.summary;
    const ids = [...new Set([...got.references, own.inReplyTo, own.messageId].filter((id): id is string => !!id))].slice(-MAX_THREAD_IDS);
    const root = got.references[0] ?? own.inReplyTo ?? own.messageId ?? null;
    if (!ids.length) return found({ root, messages: [own], nextCursor: null }, 1, null);
    const sent = await folderWithRole(client, 'sent');
    const folders = [...new Set([ref.folder, 'INBOX', ...(sent ? [sent] : [])])];
    const query: SearchObject = {
      or: ids.flatMap((id): SearchObject[] => [{ header: { 'message-id': id } }, { header: { 'in-reply-to': id } }, { header: { references: id } }]),
    };
    const seen = new Set<string>();
    const messages: MessageSummary[] = [];
    for (const folder of folders) {
      await inFolder(client, folder, true, async (mailbox) => {
        const uids = ((await client.search(query, { uid: true })) || []).sort((a, b) => b - a).slice(0, input.limit);
        if (!uids.length) return;
        for (const m of await client.fetchAll(uids.join(','), SUMMARY_QUERY, { uid: true })) {
          const summary = summaryOf(mailbox.path, mailbox.uidValidity, m);
          const key = summary.messageId ?? summary.id;
          if (seen.has(key)) continue;
          seen.add(key);
          messages.push(summary);
        }
      });
    }
    if (!seen.has(own.messageId ?? own.id)) messages.push(own);
    const when = (m: MessageSummary) => Date.parse(m.date ?? m.receivedAt ?? '') || 0;
    messages.sort((a, b) => when(a) - when(b));
    const list = messages.slice(-input.limit);
    return found({ root, messages: list, nextCursor: null }, list.length, null);
  },

  'imap.mailbox_info': async (call) => {
    const client = await call.imap();
    const list = await client.list();
    const capabilities = [...client.capabilities.keys()].sort();
    let quota: { usedBytes: number | null; limitBytes: number | null } | null = null;
    if (client.capabilities.has('QUOTA')) {
      const got = await client.getQuota('INBOX').catch(() => false as const);
      if (got && got.storage) quota = { usedBytes: got.storage.usage ?? null, limitBytes: got.storage.limit ?? null };
    }
    const roles = list.flatMap((entry) => {
      const role = selectable(entry) ? roleOf(entry.path, entry.specialUse) : null;
      return role ? [{ role, path: entry.path }] : [];
    });
    const login = call.login;
    return found(
      { email: login.email, imapHost: normalizeMailHost(login.imap.host), smtpHost: login.smtp ? normalizeMailHost(login.smtp.host) : null, capabilities, quota, roles },
      1,
    );
  },

  'imap.create_draft': async (call, input) => {
    const attachments = decodeAttachments(input.attachments);
    const client = await call.imap();
    const drafts = await folderWithRole(client, 'drafts');
    if (!drafts) return miss('folder_not_found');
    const { copy, messageId, date } = await composeMessage(call.login, { ...input, attachments });
    call.mayBeDone = true;
    const appended = await client.append(drafts, copy, ['\\Draft', '\\Seen'], date).catch((error: unknown) => {
      if (isRefusal(error)) call.mayBeDone = false;
      throw error;
    });
    if (!appended) return miss('append_refused');
    const id = appended.uid && appended.uidValidity !== undefined ? formatMessageId(appended.destination || drafts, appended.uidValidity, appended.uid) : null;
    return found({ id, folder: appended.destination || drafts, messageId }, 1);
  },

  'imap.send': async (call, input) => {
    const attachments = decodeAttachments(input.attachments);
    return sendAndFile(call, { ...input, attachments }, input.saveToSent);
  },

  'imap.reply': async (call, input) => {
    const ref = parseMessageId(input.id);
    if (!ref) return miss('not_found');
    const attachments = decodeAttachments(input.attachments);
    const client = await call.imap();
    const got = await original(client, ref, false);
    if (!got) return miss('not_found');
    const own = [call.login.email, usernameOf(call.login)].filter((a) => a.includes('@'));
    const { to, cc } = replyRecipients({ ...got.summary, replyTo: got.replyTo }, own, input.replyAll, input.cc);
    if (!to.length) throw new MailError('bad_input', 'The original message has no sender to reply to.');
    const mail: Outgoing = {
      to,
      cc,
      subject: replySubject(got.summary.subject),
      text: input.text,
      html: input.html,
      inReplyTo: got.summary.messageId ?? undefined,
      references: replyReferences({ messageId: got.summary.messageId, references: got.references, inReplyTo: got.summary.inReplyTo }),
      attachments,
    };
    return sendAndFile(call, mail, input.saveToSent, () => markOriginal(call, ref, '\\Answered'));
  },

  'imap.forward': async (call, input) => {
    const ref = parseMessageId(input.id);
    if (!ref) return miss('not_found');
    const client = await call.imap();
    const got = await original(client, ref, true);
    if (!got || !got.source) return miss('not_found');
    if (input.includeAttachments && got.partial) {
      throw new MailError('bad_input', 'This message is too large to forward with its attachments (an email takes at most 10 MB). Forward it with includeAttachments: false.');
    }
    const parsed = await parse(got.source);
    const bodies = forwardBodies(input.note, {
      ...got.summary,
      text: parsed.text ?? null,
      html: parsed.html === false || parsed.html === undefined ? null : parsed.html,
    });
    const attachments = input.includeAttachments
      ? parsed.attachments.map((a) => ({
          filename: a.filename ?? 'attachment',
          contentType: a.contentType,
          content: a.content,
          ...(a.related && a.cid ? { cid: a.cid } : {}),
        }))
      : [];
    checkAttachmentSize(attachments, 'The original’s attachments');
    const mail: Outgoing = {
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: forwardSubject(got.summary.subject),
      text: bodies.text,
      ...(bodies.html !== null ? { html: bodies.html } : {}),
      attachments,
    };
    return sendAndFile(call, mail, input.saveToSent, () => markOriginal(call, ref, '$Forwarded'));
  },

  'imap.move': async (call, input) => {
    const { folders, invalid } = groupByFolder(input.ids);
    const client = await call.imap();
    const list = await client.list();
    const wanted = input.to.trim();
    const byRole = DESTINATION_ROLES.has(wanted.toLowerCase()) ? list.find((e) => selectable(e) && roleOf(e.path, e.specialUse) === wanted.toLowerCase()) : undefined;
    const byPath = list.find((e) => selectable(e) && (e.path === wanted || (wanted.toUpperCase() === 'INBOX' && e.path.toUpperCase() === 'INBOX')));
    const destination = (byRole ?? byPath)?.path;
    if (!destination) return miss('folder_not_found');
    const moved: Array<{ id: string; newId: string | null }> = [];
    const missing = [...invalid];
    let refused = false;
    for (const [folder, entries] of folders) {
      const done = await inFolder(client, folder, false, async (mailbox) => {
        const current = entries.filter((e) => e.ref.uidValidity === String(mailbox.uidValidity));
        const present = await existing(client, current.map((e) => e.ref.uid));
        const here = current.filter((e) => present.has(e.ref.uid));
        missing.push(...entries.filter((e) => !here.includes(e)).map((e) => e.id));
        if (!here.length) return;
        if (mailbox.path === destination) {
          moved.push(...here.map((e) => ({ id: e.id, newId: e.id })));
          return;
        }
        call.mayBeDone = true;
        const result = await client.messageMove(here.map((e) => e.ref.uid).join(','), destination, { uid: true }).catch((error: unknown) => {
          if (isRefusal(error)) return false as const;
          throw error;
        });
        if (!result) {
          if (!client.usable) throw new Error('The connection was lost.');
          refused = true;
          missing.push(...here.map((e) => e.id));
          return;
        }
        for (const e of here) {
          const uid = result.uidMap?.get(e.ref.uid);
          moved.push({ id: e.id, newId: uid && result.uidValidity !== undefined ? formatMessageId(result.destination || destination, result.uidValidity, uid) : null });
        }
      });
      if (done === null) missing.push(...entries.map((e) => e.id));
    }
    if (!moved.length) return miss(refused ? 'move_refused' : 'not_found');
    return found({ folder: destination, moved, missing: missing.filter((id) => !moved.some((m) => m.id === id)) }, moved.length);
  },

  'imap.update_flags': async (call, input) => {
    const { folders, invalid } = groupByFolder(input.ids);
    const add = (input.add ?? []).map(imapFlagOf);
    const remove = (input.remove ?? []).map(imapFlagOf);
    const client = await call.imap();
    const updated: string[] = [];
    const missing = [...invalid];
    let refused = false;
    for (const [folder, entries] of folders) {
      const done = await inFolder(client, folder, false, async (mailbox) => {
        const current = entries.filter((e) => e.ref.uidValidity === String(mailbox.uidValidity));
        const present = await existing(client, current.map((e) => e.ref.uid));
        const here = current.filter((e) => present.has(e.ref.uid));
        missing.push(...entries.filter((e) => !here.includes(e)).map((e) => e.id));
        if (!here.length) return;
        const range = here.map((e) => e.ref.uid).join(',');
        call.mayBeDone = true;
        try {
          const added = add.length ? await client.messageFlagsAdd(range, add, { uid: true, silent: true }) : true;
          const removed = remove.length ? await client.messageFlagsRemove(range, remove, { uid: true, silent: true }) : true;
          if (!added || !removed) {
            // Refused, unless the connection was lost: that answers the same.
            if (!client.usable) throw new Error('The connection was lost.');
            refused = true;
            return;
          }
        } catch (error) {
          if (!isRefusal(error)) throw error;
          refused = true;
          return;
        }
        updated.push(...here.map((e) => e.id));
      });
      if (done === null) missing.push(...entries.map((e) => e.id));
    }
    if (!updated.length) return miss(refused ? 'flags_refused' : 'not_found');
    return found({ updated, missing }, updated.length);
  },
};
