// Otterflo's own IMAP and SMTP client for direct mailboxes (contracts/plugins.md, "IMAP
// mailboxes"): the interface the plugins module calls, and the catalog of `imap.*` APIs agents
// see. Names, inputs and outputs are PrimaryAPI's IMAP APIs', less the `connection` input:
// Otterflo picks the account. Framework-free.
import { z } from 'zod';

/** A mailbox's login, as the IMAP form takes it. */
export interface MailLogin {
  email: string;
  displayName?: string;
  password: string;
  /** `username` defaults to the email. */
  imap: { host: string; port: 993 | 143; security: 'tls' | 'starttls'; username?: string };
  /** `username` defaults to the IMAP one; `password` to the IMAP one. */
  smtp?: { host: string; port: 465 | 587; security: 'tls' | 'starttls'; username?: string; password?: string };
}

export type MailCheckId = 'sign_in' | 'inbox' | 'send';

export interface MailCheck {
  id: MailCheckId;
  /** null: not run (an earlier check failed, or `send` without SMTP). */
  ok: boolean | null;
  detail: string | null;
  /** Why it failed, in plain words. */
  problem: string | null;
}

export type MailProblem =
  | 'imap_auth_failed'
  | 'smtp_auth_failed'
  | 'app_password_required'
  | 'imap_disabled'
  | 'tls_error'
  | 'unreachable'
  | 'host_not_allowed'
  | 'too_many_attempts';

export interface MailCheckResult {
  ok: boolean;
  reason: MailProblem | null;
  checks: MailCheck[];
}

export const MAIL_SKUS = [
  'imap.folders',
  'imap.search',
  'imap.message',
  'imap.thread',
  'imap.mailbox_info',
  'imap.create_draft',
  'imap.send',
  'imap.reply',
  'imap.forward',
  'imap.move',
  'imap.update_flags',
] as const;
export type MailSku = (typeof MAIL_SKUS)[number];

/** PrimaryAPI's `output`: `found: false` is an answer ("no results", "not found"), not an error. */
export interface MailResult {
  found: boolean;
  data: unknown;
  reason?: string;
  items: number;
  nextCursor?: string | null;
}

export type MailErrorCode = 'bad_input' | 'auth_failed' | 'unreachable' | 'failed';

/**
 * Thrown by run(): code 'bad_input' (message for the agent), 'auth_failed' (the login was
 * refused: the account needs a new password), 'unreachable', 'failed'. Messages never quote
 * the password.
 */
export class MailError extends Error {
  constructor(
    readonly code: MailErrorCode,
    message: string,
    /** No answer came back once the server had all it needed, so nobody can tell whether it was done. */
    readonly mayBeDone = false,
    /** The server turns sign-ins away for now: too many were tried. */
    readonly busy = false,
  ) {
    super(message);
    this.name = 'MailError';
  }
}

export interface MailClient {
  check(login: MailLogin): Promise<MailCheckResult>;
  run(login: MailLogin, sku: MailSku, input: Record<string, unknown>, signal?: AbortSignal): Promise<MailResult>;
}

export type MailAbility = 'read' | 'draft' | 'send' | 'organize';

/** The catalog entries Otterflo shows agents for direct mailboxes (find_plugin_apis, describe_plugin_api). */
export interface MailApi {
  sku: MailSku;
  title: string;
  summary: string;
  writes: boolean;
  ability: MailAbility;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  examples: Array<{ input: Record<string, unknown> }>;
  /** What an agent should know before calling it (describe_plugin_api's `notes`). */
  notes: string;
}

/* ───────────────────────────── input fields (PrimaryAPI's imapFields) ───────────────────────────── */

const MESSAGE_ID = /^.+\/\d{1,10}\/\d{1,10}$/;

const field = {
  id: (what = 'Message id from imap.search or imap.message (`<folder>/<uidvalidity>/<uid>`).') =>
    z.string().trim().min(5).max(1200).regex(MESSAGE_ID, 'Not a message id.').describe(what),
  ids: () =>
    z
      .array(z.string().trim().min(5).max(1200).regex(MESSAGE_ID, 'Not a message id.'))
      .min(1)
      .max(100)
      .describe('Message ids (1-100), from imap.search or imap.message.'),
  folderOrInbox: () =>
    z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .default('INBOX')
      .describe('Folder path as imap.folders lists it, for example "INBOX" or "Archive/2026". Default INBOX.'),
  destination: () =>
    z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe(
        'Where to: a folder path from imap.folders, or a role: inbox, archive, trash, junk, sent, drafts (the mailbox’s own folder for it).',
      ),
  address: () => z.email().max(254),
  addresses: (what: string, max = 100) => z.array(z.email().max(254)).max(max).describe(what),
  subject: () =>
    z
      .string()
      .max(998)
      .regex(/^[^\r\n]*$/, 'A subject has no line breaks.')
      .describe('Subject line.'),
  text: () => z.string().max(1_000_000).describe('Plain-text body.'),
  html: () => z.string().max(2_000_000).describe('HTML body.'),
  attachments: () =>
    z
      .array(
        z.strictObject({
          filename: z
            .string()
            .trim()
            .min(1)
            .max(255)
            .regex(/^[^\r\n/\\]+$/, 'A file name has no slashes or line breaks.')
            .describe('File name, for example "report.pdf".'),
          mimeType: z
            .string()
            .trim()
            .regex(/^[\w.+-]+\/[\w.+-]+$/, 'A MIME type looks like "application/pdf".')
            .max(127)
            .default('application/octet-stream')
            .describe('MIME type, for example "application/pdf".'),
          contentBase64: z
            .string()
            .min(1)
            .max(14_000_000)
            .regex(/^[A-Za-z0-9+/=\r\n]+$/, 'Base64 only.')
            .describe('The file’s bytes, base64-encoded (at most 10 MB per message in total).'),
        }),
      )
      .max(10)
      .describe('Files to attach (at most 10, 10 MB in total).'),
  limit: (def: number, max: number, what = 'Maximum number of results to return') =>
    z.number().int().min(1).max(max).default(def).describe(`${what} (1-${max}, default ${def}).`),
  cursor: () => z.string().min(1).optional().describe("Opaque pagination cursor: pass the previous response's nextCursor."),
  saveToSent: () => z.boolean().default(true).describe('File a copy in the Sent folder (default true).'),
};

const date = (what: string) =>
  z.iso.date().optional().describe(`${what} (a date, YYYY-MM-DD: IMAP compares dates without the time).`);

const composeFields = {
  cc: field.addresses('Cc recipients.', 100).optional(),
  bcc: field.addresses('Bcc recipients (not shown to the others).', 100).optional(),
  subject: field.subject(),
  text: field.text().optional(),
  html: field.html().optional(),
  replyTo: field.address().optional().describe('Reply-To address, when replies should go elsewhere.'),
  attachments: field.attachments().optional(),
};

/** At least one body; at most 100 recipients in all. */
const composeRefine = (
  v: { text?: string; html?: string; to?: string[]; cc?: string[]; bcc?: string[] },
  ctx: z.RefinementCtx,
) => {
  if (v.text === undefined && v.html === undefined) {
    ctx.addIssue({ code: 'custom', path: ['text'], message: 'Give a text or an html body (or both).' });
  }
  const recipients = (v.to?.length ?? 0) + (v.cc?.length ?? 0) + (v.bcc?.length ?? 0);
  if (recipients > 100) ctx.addIssue({ code: 'custom', path: ['to'], message: 'At most 100 recipients in all.' });
};

const FLAG = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^(seen|flagged|answered|draft|\$?[A-Za-z0-9_.-]+)$/, 'A flag is seen, flagged, answered, draft or a keyword like $Important.')
  .describe('seen, flagged, answered, draft, or a keyword such as "$Important".');

/** Each API's input, validated by run(). Unknown fields are refused. */
export const MAIL_INPUTS = {
  'imap.folders': z.strictObject({}),
  'imap.search': z.strictObject({
    folder: field.folderOrInbox(),
    from: z.string().trim().min(1).max(320).optional().describe('Sender address or name contains this.'),
    to: z.string().trim().min(1).max(320).optional().describe('A To recipient contains this.'),
    subject: z.string().trim().min(1).max(500).optional().describe('Subject contains this.'),
    text: z.string().trim().min(1).max(500).optional().describe('Headers or body contain this.'),
    since: date('Received on or after this day'),
    before: date('Received before this day'),
    unseen: z.boolean().optional().describe('true: unread only; false: read only.'),
    flagged: z.boolean().optional().describe('true: flagged (starred) only; false: not flagged.'),
    limit: field.limit(20, 100),
    cursor: field.cursor(),
  }),
  'imap.message': z.strictObject({
    id: field.id(),
    maxBodyChars: z
      .number()
      .int()
      .min(100)
      .max(500_000)
      .default(50_000)
      .describe('Longest text and HTML body returned, in characters (default 50,000); longer bodies are cut and marked.'),
  }),
  'imap.thread': z.strictObject({
    id: field.id(),
    limit: z.number().int().min(1).max(50).default(25).describe('Most messages returned (1-50, default 25).'),
  }),
  'imap.mailbox_info': z.strictObject({}),
  'imap.create_draft': z
    .strictObject({
      to: z.array(z.email().max(254)).max(100).default([]).describe('Recipients (may be empty for now).'),
      ...composeFields,
    })
    .superRefine(composeRefine),
  'imap.send': z
    .strictObject({
      to: field.addresses('Recipients.', 100).min(1),
      ...composeFields,
      saveToSent: field.saveToSent(),
    })
    .superRefine(composeRefine),
  'imap.reply': z
    .strictObject({
      id: field.id('The message to reply to.'),
      text: field.text().optional(),
      html: field.html().optional(),
      replyAll: z.boolean().default(false).describe('Also reply to every To and Cc recipient (default false).'),
      cc: field.addresses('Extra Cc recipients.', 50).optional(),
      attachments: field.attachments().optional(),
      saveToSent: field.saveToSent(),
    })
    .superRefine((v, ctx) => {
      if (v.text === undefined && v.html === undefined) {
        ctx.addIssue({ code: 'custom', path: ['text'], message: 'Give a text or an html body (or both).' });
      }
    }),
  'imap.forward': z.strictObject({
    id: field.id('The message to forward.'),
    to: field.addresses('Recipients.', 100).min(1),
    cc: field.addresses('Cc recipients.', 100).optional(),
    bcc: field.addresses('Bcc recipients.', 100).optional(),
    note: z.string().max(100_000).optional().describe('Text written above the forwarded message.'),
    includeAttachments: z.boolean().default(true).describe('Re-attach the original’s attachments (default true).'),
    saveToSent: field.saveToSent(),
  }),
  'imap.move': z.strictObject({
    ids: field.ids(),
    to: field.destination(),
  }),
  'imap.update_flags': z
    .strictObject({
      ids: field.ids(),
      add: z.array(FLAG).max(10).optional().describe('Flags to set, for example ["seen"] to mark read.'),
      remove: z.array(FLAG).max(10).optional().describe('Flags to clear, for example ["seen"] to mark unread.'),
    })
    .refine((v) => (v.add?.length ?? 0) + (v.remove?.length ?? 0) > 0, {
      message: 'Give at least one flag to add or remove.',
      path: ['add'],
    }),
} as const satisfies Record<MailSku, z.ZodType>;

export type MailInput<S extends MailSku> = z.output<(typeof MAIL_INPUTS)[S]>;

/** An API's input, checked and with its defaults, or MailError 'bad_input' saying what is wrong. */
export function parseMailInput<S extends MailSku>(sku: S, input: unknown): MailInput<S> {
  const schema = MAIL_INPUTS[sku] as unknown as z.ZodType<MailInput<S>> | undefined;
  if (!schema) throw new MailError('bad_input', `${String(sku)} isn't an API of this mailbox.`);
  const parsed = schema.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  throw new MailError('bad_input', describeIssues(parsed.error.issues));
}

function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  const lines = issues.slice(0, 3).map((issue) => {
    if (issue.code === 'unrecognized_keys') {
      const keys = issue.keys.join(', ');
      return issue.keys.includes('connection')
        ? `Unknown field: ${keys}. Otterflo picks the mailbox: name it with plugin.`
        : `Unknown field: ${keys}.`;
    }
    const path = issue.path.map(String).join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  const more = issues.length > 3 ? ` (and ${issues.length - 3} more)` : '';
  return `${lines.join(' ')}${more}`.replace(/[\r\n]+/g, ' ');
}

/* ───────────────────────────── output shapes (PrimaryAPI's) ───────────────────────────── */

export const FOLDER_ROLES = ['inbox', 'sent', 'drafts', 'trash', 'junk', 'archive', 'all', 'flagged'] as const;
export type FolderRole = (typeof FOLDER_ROLES)[number];

const addressSchema = z.object({ name: z.string().nullable(), address: z.string().nullable() });

const folderSchema = z.object({
  path: z.string().describe('Full path; pass it as `folder`'),
  name: z.string().describe('Last part of the path'),
  delimiter: z.string().nullable().describe('Hierarchy delimiter ("/" or ".")'),
  role: z.enum(FOLDER_ROLES).nullable().describe('Special use (RFC 6154), when the server says or the name is well known'),
  messages: z.number().int().nullable(),
  unseen: z.number().int().nullable(),
  subscribed: z.boolean(),
});

const messageSummarySchema = z.object({
  id: z.string().describe('Message id (`<folder>/<uidvalidity>/<uid>`); read it with imap.message'),
  folder: z.string(),
  uid: z.number().int(),
  messageId: z.string().nullable().describe('The Message-ID header, with its angle brackets'),
  inReplyTo: z.string().nullable(),
  from: addressSchema.nullable(),
  to: z.array(addressSchema),
  cc: z.array(addressSchema),
  subject: z.string().nullable(),
  date: z.string().nullable().describe('The Date header (ISO-8601)'),
  receivedAt: z.string().nullable().describe('When the server received it (INTERNALDATE, ISO-8601)'),
  flags: z.array(z.string()).describe('IMAP flags and keywords, for example ["\\\\Seen", "\\\\Flagged", "$Important"]'),
  seen: z.boolean(),
  flagged: z.boolean(),
  answered: z.boolean(),
  draft: z.boolean(),
  size: z.number().int().nullable().describe('Bytes'),
  hasAttachments: z.boolean(),
});

const attachmentInfoSchema = z.object({
  partId: z.string().describe('The MIME part it is in'),
  filename: z.string().nullable(),
  mimeType: z.string(),
  size: z.number().int().nullable().describe('Encoded size in bytes, as the server reports it'),
  contentId: z.string().nullable(),
  inline: z.boolean(),
});

const messageDetailSchema = messageSummarySchema.extend({
  references: z.array(z.string()).describe('The References header’s message ids, oldest first'),
  replyTo: z.array(addressSchema),
  bcc: z.array(addressSchema),
  text: z.string().nullable(),
  html: z.string().nullable(),
  textTruncated: z.boolean(),
  htmlTruncated: z.boolean(),
  attachments: z.array(attachmentInfoSchema),
});

const sentSchema = z.object({
  sent: z.literal(true),
  messageId: z.string().describe('The Message-ID of the sent message'),
  accepted: z.array(z.string()).describe('Recipients the outgoing server accepted'),
  rejected: z.array(z.string()).describe('Recipients it refused'),
  filed: z.boolean().describe('Whether a copy was saved in the Sent folder'),
  sentId: z.string().nullable().describe('Id of that copy, when the server reports it'),
});

/** Each API's `output.data` when `found` is true. */
export const MAIL_OUTPUTS = {
  'imap.folders': z.object({ folders: z.array(folderSchema), nextCursor: z.string().nullable() }),
  'imap.search': z.object({
    folder: z.string(),
    total: z.number().int().describe('How many messages in the folder match'),
    messages: z.array(messageSummarySchema),
    nextCursor: z.string().nullable(),
  }),
  'imap.message': messageDetailSchema,
  'imap.thread': z.object({
    root: z.string().nullable().describe('The Message-ID that starts the conversation, when known'),
    messages: z.array(messageSummarySchema),
    nextCursor: z.string().nullable(),
  }),
  'imap.mailbox_info': z.object({
    email: z.string(),
    imapHost: z.string(),
    smtpHost: z.string().nullable().describe('Null when the mailbox has no outgoing server'),
    capabilities: z.array(z.string()).describe('What the IMAP server supports (IDLE, MOVE, CONDSTORE, …)'),
    quota: z
      .object({ usedBytes: z.number().int().nullable(), limitBytes: z.number().int().nullable() })
      .nullable()
      .describe('Storage use, when the server reports it'),
    roles: z
      .array(z.object({ role: z.enum(FOLDER_ROLES), path: z.string() }))
      .describe('Which folder holds the sent mail, drafts, trash…'),
  }),
  'imap.create_draft': z.object({
    id: z.string().nullable().describe('The draft’s id (null when the server does not report the new UID)'),
    folder: z.string(),
    messageId: z.string(),
  }),
  'imap.send': sentSchema,
  'imap.reply': sentSchema,
  'imap.forward': sentSchema,
  'imap.move': z.object({
    folder: z.string().describe('The folder the messages are now in'),
    moved: z.array(z.object({ id: z.string(), newId: z.string().nullable().describe('Null when the server does not say') })),
    missing: z.array(z.string()),
  }),
  'imap.update_flags': z.object({
    updated: z.array(z.string()).describe('Ids of the messages changed'),
    missing: z.array(z.string()).describe('Ids that no longer exist (moved, deleted or a rebuilt folder)'),
  }),
} as const satisfies Record<MailSku, z.ZodType>;

export type MailOutput<S extends MailSku> = z.output<(typeof MAIL_OUTPUTS)[S]>;

export type MessageSummary = z.output<typeof messageSummarySchema>;
export type MessageDetail = z.output<typeof messageDetailSchema>;
export type MailFolder = z.output<typeof folderSchema>;
export type MailAddress = z.output<typeof addressSchema>;
export type SentMail = z.output<typeof sentSchema>;

/* ───────────────────────────── the catalog ───────────────────────────── */

export const MAIL_ABILITIES: Readonly<Record<MailSku, MailAbility>> = {
  'imap.folders': 'read',
  'imap.search': 'read',
  'imap.message': 'read',
  'imap.thread': 'read',
  'imap.mailbox_info': 'read',
  'imap.create_draft': 'draft',
  'imap.send': 'send',
  'imap.reply': 'send',
  'imap.forward': 'send',
  'imap.move': 'organize',
  'imap.update_flags': 'organize',
};

/** Which input field is which, for write cards (contracts/plugins.md, "Approval cards for writes"): the connect service's `inputRoles`. */
export const MAIL_INPUT_ROLES: Readonly<Partial<Record<MailSku, Record<string, string>>>> = {
  'imap.create_draft': { to: 'recipients', cc: 'cc', bcc: 'bcc', subject: 'subject', text: 'body', html: 'body_html', attachments: 'attachments' },
  'imap.send': { to: 'recipients', cc: 'cc', bcc: 'bcc', subject: 'subject', text: 'body', html: 'body_html', attachments: 'attachments' },
  'imap.reply': { id: 'thread', cc: 'cc', text: 'body', html: 'body_html', attachments: 'attachments' },
  'imap.forward': { id: 'thread', to: 'recipients', cc: 'cc', bcc: 'bcc', note: 'body' },
  'imap.move': { ids: 'target', to: 'channel' },
  'imap.update_flags': { ids: 'target' },
};

const WRITE_NOTE = 'It changes the mailbox for real: with an agent, the account’s rules ask a person first unless they allow it.';
const EXAMPLE_ID = 'INBOX/1700000001/2';

const ENTRIES: Record<MailSku, Pick<MailApi, 'title' | 'summary' | 'examples' | 'notes'>> = {
  'imap.folders': {
    title: 'Email Folders (IMAP)',
    summary: 'Lists the folders of the mailbox with their role (inbox, sent, drafts, trash, junk, archive) and unread and total counts.',
    examples: [{ input: {} }],
    notes: 'Use a folder’s `path` as the `folder` input of the other imap APIs. A role is null for folders the server marks with no special use.',
  },
  'imap.search': {
    title: 'Search Email (IMAP)',
    summary: 'Searches one folder of the mailbox by sender, recipient, subject, text, date, read and flagged state, newest first.',
    examples: [{ input: { subject: 'pricing', limit: 10 } }, { input: { folder: 'INBOX', unseen: true, since: '2026-11-01' } }],
    notes:
      'Never marks anything read. Text matching is the mail server’s own (usually case-insensitive substrings). No matches is a miss with reason "no_results"; an unknown folder is a miss with reason "folder_not_found".',
  },
  'imap.message': {
    title: 'Read Email (IMAP)',
    summary: 'Reads one message of the mailbox: headers, plain-text and HTML bodies, and its attachments (names, types, sizes).',
    examples: [{ input: { id: EXAMPLE_ID } }],
    notes:
      'Never marks the message read (use imap.update_flags for that). A message that moved, was deleted, or whose folder was rebuilt (a new UIDVALIDITY) is a miss with reason "not_found": search again for its new id. Attachments are listed, not downloaded.',
  },
  'imap.thread': {
    title: 'Email Conversation (IMAP)',
    summary: 'Finds the whole conversation of a message in the mailbox (its folder, Inbox and Sent), oldest first, by its reply headers.',
    examples: [{ input: { id: EXAMPLE_ID } }],
    notes:
      'Messages are matched by their Message-ID, In-Reply-To and References headers, so a reply written by a mail program that drops them is not found.',
  },
  'imap.mailbox_info': {
    title: 'Mailbox Info (IMAP)',
    summary: 'Describes the mailbox: its address and servers, what the server supports, storage use, and where sent mail, drafts and trash go.',
    examples: [{ input: {} }],
    notes: 'Quota is null when the mail server does not report it.',
  },
  'imap.create_draft': {
    title: 'Save an Email Draft (IMAP)',
    summary: 'Saves a draft (recipients, subject, text or HTML, attachments) in the Drafts folder of the mailbox.',
    examples: [{ input: { to: ['riley@globex.example'], subject: 'Pricing for the team plan', text: 'Hi Riley, here is our pricing.' } }],
    notes: `Saves a new draft in the mailbox. ${WRITE_NOTE} A mailbox without a Drafts folder is a miss with reason "folder_not_found".`,
  },
  'imap.send': {
    title: 'Send Email (IMAP and SMTP)',
    summary: 'Sends an email from the mailbox through its own outgoing server (SMTP), with attachments, and files a copy in Sent.',
    examples: [{ input: { to: ['riley@globex.example'], subject: 'Pricing for the team plan', text: 'Hi Riley, here is our pricing.' } }],
    notes: `Sends real email from this address. ${WRITE_NOTE} When the outgoing server refuses every recipient the answer is a miss with reason "recipients_rejected" (nothing was sent); a message over the server’s size limit is "too_large". The mailbox needs its outgoing (SMTP) server.`,
  },
  'imap.reply': {
    title: 'Reply to an Email (IMAP and SMTP)',
    summary: 'Replies (or replies to all) to a message in the mailbox, threaded with the right headers, and files the reply in Sent.',
    examples: [{ input: { id: EXAMPLE_ID, text: 'Thanks, Riley.' } }],
    notes: `Sends real email from this address. ${WRITE_NOTE} The original message is marked answered. A moved or deleted original is a miss with reason "not_found".`,
  },
  'imap.forward': {
    title: 'Forward an Email (IMAP and SMTP)',
    summary: 'Forwards a message of the mailbox to new recipients with a note, keeping its attachments, and files it in Sent.',
    examples: [{ input: { id: 'INBOX/1700000001/3', to: ['sam@acme.example'], note: 'See the agenda below.' } }],
    notes: `Sends real email from this address. ${WRITE_NOTE} A moved or deleted original is a miss with reason "not_found".`,
  },
  'imap.move': {
    title: 'Move Email to a Folder (IMAP)',
    summary: 'Moves messages of the mailbox to another folder, or to its archive, trash or junk folder.',
    examples: [{ input: { ids: [EXAMPLE_ID], to: 'archive' } }],
    notes: `Moves the messages for real. ${WRITE_NOTE} Each moved message gets a new id. A destination that does not exist (or a role the mailbox has no folder for) is a miss with reason "folder_not_found".`,
  },
  'imap.update_flags': {
    title: 'Mark Email Read, Unread or Flagged (IMAP)',
    summary: 'Marks messages of the mailbox read or unread, flagged or not, answered, or sets and clears keywords.',
    examples: [{ input: { ids: [EXAMPLE_ID], add: ['seen'] } }, { input: { ids: [EXAMPLE_ID], add: ['flagged', '$Important'], remove: ['seen'] } }],
    notes: `Changes the messages’ flags. ${WRITE_NOTE} Ids that no longer exist are listed in "missing"; when none exists the answer is a miss with reason "not_found".`,
  },
};

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> => {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Record<string, unknown>;
  return rest;
};

export const MAIL_APIS: readonly MailApi[] = MAIL_SKUS.map((sku) => ({
  sku,
  ...ENTRIES[sku],
  writes: MAIL_ABILITIES[sku] !== 'read',
  ability: MAIL_ABILITIES[sku],
  inputSchema: jsonSchema(MAIL_INPUTS[sku], 'input'),
  outputSchema: jsonSchema(MAIL_OUTPUTS[sku], 'output'),
}));
