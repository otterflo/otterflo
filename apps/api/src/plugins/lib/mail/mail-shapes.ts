// What the real and the fake mail clients share, so their answers have one shape: message ids,
// search cursors, folder roles, flags, reply and forward headers, attachments. Pure.
import { randomUUID } from 'node:crypto';
import { MailError, type FolderRole, type MailAddress, type MailLogin, type MailResult, type MailSku } from './mail-client.js';

/** The APIs that submit over SMTP: they need the login's `smtp`. */
export const SENDING_SKUS: ReadonlySet<MailSku> = new Set<MailSku>(['imap.send', 'imap.reply', 'imap.forward']);

export const noSmtpError = (login: MailLogin): MailError =>
  new MailError('bad_input', `${login.email} has no outgoing (SMTP) server, so it can't send email.`);

export const canceledError = (): MailError => new MailError('failed', 'The call was canceled.');

/* ───────────────────────────── results ───────────────────────────── */

export const found = (data: unknown, items: number, nextCursor?: string | null): MailResult => ({
  found: true,
  data,
  items,
  ...(nextCursor !== undefined ? { nextCursor } : {}),
});

/** An answer that isn't there: "no_results", "not_found", "folder_not_found"… */
export const miss = (reason: string): MailResult => ({ found: false, data: null, reason, items: 0 });

/* ───────────────────────────── message ids ───────────────────────────── */

/** `<folder>/<UIDVALIDITY>/<UID>`: valid until the message moves or the folder is rebuilt. */
export function formatMessageId(folder: string, uidValidity: bigint | number | string, uid: number): string {
  return `${folder}/${String(uidValidity)}/${uid}`;
}

export interface MessageRef {
  folder: string;
  uidValidity: string;
  uid: number;
}

/** A message id's parts (the folder may hold slashes), or null when it isn't one. */
export function parseMessageId(id: string): MessageRef | null {
  const match = /^(.+)\/(\d{1,10})\/(\d{1,10})$/.exec(id.trim());
  if (!match) return null;
  const uid = Number(match[3]);
  if (!Number.isSafeInteger(uid) || uid < 1) return null;
  return { folder: match[1]!, uidValidity: String(BigInt(match[2]!)), uid };
}

/** Ids grouped by folder, in the order given; ids that aren't ones go in `invalid`. */
export function groupByFolder(ids: readonly string[]): { folders: Map<string, Array<{ id: string; ref: MessageRef }>>; invalid: string[] } {
  const folders = new Map<string, Array<{ id: string; ref: MessageRef }>>();
  const invalid: string[] = [];
  for (const id of ids) {
    const ref = parseMessageId(id);
    if (!ref) {
      invalid.push(id);
      continue;
    }
    const list = folders.get(ref.folder) ?? [];
    if (!list.some((entry) => entry.id === id)) list.push({ id, ref });
    folders.set(ref.folder, list);
  }
  return { folders, invalid };
}

/* ───────────────────────────── search cursors ───────────────────────────── */

interface SearchCursor {
  f: string;
  v: string;
  /** Messages below this UID come next. */
  b: number;
}

export function encodeSearchCursor(folder: string, uidValidity: bigint | number | string, before: number): string {
  const cursor: SearchCursor = { f: folder, v: String(uidValidity), b: before };
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

/** A cursor's UID bound for this folder, or MailError 'bad_input' when it belongs elsewhere or the folder changed. */
export function decodeSearchCursor(cursor: string, folder: string, uidValidity: bigint | number | string): number {
  let parsed: Partial<SearchCursor> | null = null;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<SearchCursor>;
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.f !== folder || typeof parsed.b !== 'number' || typeof parsed.v !== 'string') {
    throw new MailError('bad_input', 'This cursor belongs to another search. Start again without it.');
  }
  if (parsed.v !== String(uidValidity)) {
    throw new MailError('bad_input', 'The folder changed since this cursor was made. Start again without it.');
  }
  return parsed.b;
}

/* ───────────────────────────── folders and flags ───────────────────────────── */

const ROLE_OF_SPECIAL_USE: Readonly<Record<string, FolderRole>> = {
  '\\inbox': 'inbox',
  '\\sent': 'sent',
  '\\drafts': 'drafts',
  '\\trash': 'trash',
  '\\junk': 'junk',
  '\\archive': 'archive',
  '\\all': 'all',
  '\\flagged': 'flagged',
};

/** A folder's role (RFC 6154 special use; INBOX by name), or null. */
export function roleOf(path: string, specialUse: string | null | undefined): FolderRole | null {
  if (path.toUpperCase() === 'INBOX') return 'inbox';
  return specialUse ? (ROLE_OF_SPECIAL_USE[specialUse.toLowerCase()] ?? null) : null;
}

/** The roles imap.move takes as a destination. */
export const DESTINATION_ROLES: ReadonlySet<string> = new Set(['inbox', 'archive', 'trash', 'junk', 'sent', 'drafts']);

const SYSTEM_FLAGS: Readonly<Record<string, string>> = {
  seen: '\\Seen',
  flagged: '\\Flagged',
  answered: '\\Answered',
  draft: '\\Draft',
};

/** An input flag as IMAP writes it: a system flag, or the keyword itself. */
export const imapFlagOf = (flag: string): string => SYSTEM_FLAGS[flag.toLowerCase()] ?? flag;

/** A message's flags as a summary shows them. */
export function flagFields(flags: Iterable<string>): { flags: string[]; seen: boolean; flagged: boolean; answered: boolean; draft: boolean } {
  const list = [...flags];
  const has = (flag: string) => list.some((f) => f.toLowerCase() === flag.toLowerCase());
  return { flags: list, seen: has('\\Seen'), flagged: has('\\Flagged'), answered: has('\\Answered'), draft: has('\\Draft') };
}

/* ───────────────────────────── addresses and headers ───────────────────────────── */

export const isoOrNull = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export const addressOf = (value: { name?: string | null; address?: string | null }): MailAddress => ({
  name: value.name ? value.name : null,
  address: value.address ? value.address : null,
});

/** "Re: " once. */
export const replySubject = (subject: string | null): string => {
  const base = (subject ?? '').trim();
  return /^re:/i.test(base) ? base : `Re: ${base}`.trimEnd();
};

/** "Fwd: " once. */
export const forwardSubject = (subject: string | null): string => {
  const base = (subject ?? '').trim();
  return /^(fwd?|fw):/i.test(base) ? base : `Fwd: ${base}`.trimEnd();
};

/** The References of a reply: the original's, then its Message-ID (at most 20, newest kept). */
export function replyReferences(original: { messageId: string | null; references: readonly string[]; inReplyTo: string | null }): string[] {
  const list = original.references.length ? [...original.references] : original.inReplyTo ? [original.inReplyTo] : [];
  if (original.messageId && !list.includes(original.messageId)) list.push(original.messageId);
  return list.slice(-20);
}

/**
 * A reply's recipients (RFC 5322 §3.6.4): the original's Reply-To, else its From; reply-all adds
 * its To and Cc. This mailbox's own addresses are left out, and nobody comes twice.
 */
export function replyRecipients(
  original: { from: MailAddress | null; replyTo: readonly MailAddress[]; to: readonly MailAddress[]; cc: readonly MailAddress[] },
  own: readonly string[],
  replyAll: boolean,
  extraCc: readonly string[] = [],
): { to: string[]; cc: string[] } {
  const mine = new Set(own.map((address) => address.toLowerCase()));
  const taken = new Set<string>();
  const pick = (addresses: ReadonlyArray<MailAddress | string>, keepOwn = false) => {
    const out: string[] = [];
    for (const entry of addresses) {
      const address = typeof entry === 'string' ? entry : entry.address;
      if (!address) continue;
      const key = address.toLowerCase();
      if (taken.has(key) || (!keepOwn && mine.has(key))) continue;
      taken.add(key);
      out.push(address);
    }
    return out;
  };
  const first = original.replyTo.length ? original.replyTo : original.from ? [original.from] : [];
  // Replying to a message this mailbox sent goes to its recipients, not back to itself.
  let to = pick(first);
  if (!to.length && first.length) to = pick(original.to);
  const cc = replyAll ? [...pick(original.to), ...pick(original.cc)] : [];
  return { to, cc: [...cc, ...pick(extraCc)] };
}

/** A new Message-ID on the mailbox's own domain. */
export function newMessageId(email: string): string {
  const domain = email.split('@')[1]?.toLowerCase() || 'otterflo.invalid';
  return `<${randomUUID()}@${domain}>`;
}

/* ───────────────────────────── bodies ───────────────────────────── */

/** A body cut to `max` characters. */
export function cut(value: string | null | undefined, max: number): { value: string | null; truncated: boolean } {
  if (value === null || value === undefined || value === '') return { value: value === '' ? '' : null, truncated: false };
  return value.length > max ? { value: value.slice(0, max), truncated: true } : { value, truncated: false };
}

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const formatAddress = (a: MailAddress) => (a.name && a.address ? `${a.name} <${a.address}>` : (a.address ?? a.name ?? ''));

/** A forward's text and HTML: the note, then the original's headers and body. */
export function forwardBodies(
  note: string | undefined,
  original: { from: MailAddress | null; to: readonly MailAddress[]; cc: readonly MailAddress[]; subject: string | null; date: string | null; text: string | null; html: string | null },
): { text: string; html: string | null } {
  const headers: Array<[string, string]> = [
    ['From', original.from ? formatAddress(original.from) : ''],
    ['Date', original.date ?? ''],
    ['Subject', original.subject ?? ''],
    ['To', original.to.map(formatAddress).join(', ')],
  ];
  if (original.cc.length) headers.push(['Cc', original.cc.map(formatAddress).join(', ')]);
  const shown = headers.filter(([, value]) => value);
  const top = note ? `${note}\n\n` : '';
  const text = `${top}---------- Forwarded message ----------\n${shown.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${original.text ?? ''}`;
  if (original.html === null) return { text, html: null };
  const html = [
    note ? `<p>${escapeHtml(note).replace(/\n/g, '<br>')}</p>` : '',
    '<p>---------- Forwarded message ----------<br>',
    shown.map(([k, v]) => `${k}: ${escapeHtml(v)}`).join('<br>'),
    '</p>',
    original.html,
  ].join('');
  return { text, html };
}

/* ───────────────────────────── attachments ───────────────────────────── */

/** The most an email's attachments may hold in all (PrimaryAPI's 10 MB). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export interface OutgoingAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** Input attachments as bytes, or MailError 'bad_input' over 10 MB in all. */
export function decodeAttachments(list: ReadonlyArray<{ filename: string; mimeType: string; contentBase64: string }> | undefined): OutgoingAttachment[] {
  const out = (list ?? []).map((a) => ({ filename: a.filename, contentType: a.mimeType, content: Buffer.from(a.contentBase64.replace(/[\r\n]/g, ''), 'base64') }));
  checkAttachmentSize(out);
  return out;
}

export function checkAttachmentSize(list: readonly OutgoingAttachment[], what = 'The attachments'): void {
  const total = list.reduce((sum, a) => sum + a.content.length, 0);
  if (total > MAX_ATTACHMENT_BYTES) {
    throw new MailError('bad_input', `${what} hold ${(total / 1024 / 1024).toFixed(1)} MB; an email takes at most 10 MB.`);
  }
}
