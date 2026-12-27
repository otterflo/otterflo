// Approval cards for writes to app accounts (contracts/plugins.md, "Approval cards for writes",
// W125) and the one-line summaries of actions (W122's Recent agent actions). Which input field is
// which comes from each API's `inputRoles` (the connect service's, or the server's own mail
// client's); an API without them shows its input as label and value. The preview's texts are the
// first call's, cut to a length: the card itself is drawn from the calls (`plugin.inputs`), so what
// is said here of a batch has to be true of all of it. Framework-free.
import { base64Size } from '@otterflo/policy';
import type { AbilityId } from './abilities.js';
import { familyOf } from './abilities.js';

type Json = Record<string, unknown>;

/**
 * What a card shows. An email's `html` says one of the calls has an HTML version too, which most
 * mail apps show in place of the text; `answers`, that it replies to another email or forwards one,
 * which only the call's `thread` field names: who wrote that one and what it says aren't known here.
 */
export type PluginPreview =
  | { kind: 'email'; to: string[]; cc: string[]; bcc: string[]; subject: string | null; body: string | null; html?: true; answers?: 'reply' | 'forward'; attachments: Array<{ name: string; size: number | null }>; messages: number; paths: Json }
  | { kind: 'post'; as: string; text: string | null; media: Array<{ kind: 'image' | 'video'; name: string | null; url: string | null; path: string | null }>; visibility: string | null; paths: Json }
  | { kind: 'message'; to: string | null; text: string | null; paths: Json }
  | { kind: 'fields'; rows: Array<{ label: string; value: string }>; paths: Json };

export interface CardFacts {
  provider: string;
  providerName: string;
  /** The account's name on the card: "Acme", "hello@acme.example". */
  accountName: string;
  agentName: string;
  api: { sku: string; title: string };
  ability: AbilityId;
  inputs: Json[];
  /** The API's input field → role (`recipients`, `subject`, `body`, `text`, `media`, `channel`, …); null or empty: none. */
  roles: Record<string, string> | null;
}

export interface PluginCard {
  title: string;
  details: string;
  preview: PluginPreview;
  notes: string[];
}

const BODY_MAX = 20_000;
const TITLE_MAX = 80;
const DETAILS_MAX = 240;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : value === undefined || value === null ? null : JSON.stringify(value));
const clip = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

/** Addresses in a field: a string, a list of strings, or `{ email }` objects. */
function addresses(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return list
    .flatMap((item) => (typeof item === 'string' ? item.split(',') : item && typeof item === 'object' && typeof (item as Json).email === 'string' ? [(item as Json).email as string] : []))
    .map((item) => item.trim())
    .filter(Boolean);
}

const unique = (values: string[]): string[] => [...new Set(values.map((value) => value.toLowerCase()))].map((lower) => values.find((value) => value.toLowerCase() === lower)!);

/** The input field that holds a role, or null. */
const fieldFor = (roles: Record<string, string>, ...wanted: string[]): string | null => {
  for (const role of wanted) {
    const field = Object.keys(roles).find((name) => roles[name] === role);
    if (field) return field;
  }
  return null;
};

/** An API that replies to an email takes the email and no recipients; one that forwards says so in its name. */
function answersOf(sku: string, roles: Record<string, string>): 'reply' | 'forward' | null {
  if (/(?:^|[._-])forward/i.test(sku)) return 'forward';
  if (/(?:^|[._-])reply/i.test(sku) || (fieldFor(roles, 'thread') && !fieldFor(roles, 'recipients'))) return 'reply';
  return null;
}

function emailPreview({ api, inputs }: CardFacts, roles: Record<string, string>): PluginPreview {
  const first = inputs[0] ?? {};
  const answers = answersOf(api.sku, roles);
  const threadKey = fieldFor(roles, 'thread');
  const to = fieldFor(roles, 'recipients');
  const cc = fieldFor(roles, 'cc');
  const bcc = fieldFor(roles, 'bcc');
  const subject = fieldFor(roles, 'subject');
  const bodyKey = fieldFor(roles, 'body', 'body_html', 'text');
  const htmlKey = fieldFor(roles, 'body_html');
  const attachmentsKey = fieldFor(roles, 'attachments');
  const attachments = attachmentsKey && Array.isArray(first[attachmentsKey])
    ? (first[attachmentsKey] as Json[]).map((item) => ({ name: text(item.name ?? item.filename ?? item.path) ?? 'attachment', size: fileSize(item) }))
    : [];
  return {
    kind: 'email',
    to: to ? unique(inputs.flatMap((input) => addresses(input[to]))) : [],
    cc: cc ? unique(inputs.flatMap((input) => addresses(input[cc]))) : [],
    bcc: bcc ? unique(inputs.flatMap((input) => addresses(input[bcc]))) : [],
    subject: subject ? text(first[subject]) : null,
    body: bodyKey && first[bodyKey] !== undefined ? clip(text(first[bodyKey]) ?? '', BODY_MAX) : null,
    ...(htmlKey && inputs.some((input) => text(input[htmlKey])?.trim()) ? { html: true as const } : {}),
    ...(answers ? { answers } : {}),
    attachments,
    messages: inputs.length,
    paths: {
      to: to ?? 'to',
      cc: cc ?? 'cc',
      bcc: bcc ?? 'bcc',
      subject: subject ?? 'subject',
      body: bodyKey ?? 'text',
      ...(htmlKey ? { html: htmlKey } : {}),
      ...(attachmentsKey ? { attachments: attachmentsKey } : {}),
      ...(threadKey ? { thread: threadKey } : {}),
    },
  };
}

/** A file's size by its own bytes, else what the call says of it. */
function fileSize(item: Json): number | null {
  const bytes = typeof item.contentBase64 === 'string' ? base64Size(item.contentBase64) : -1;
  if (bytes >= 0) return bytes;
  return typeof item.size === 'number' ? item.size : null;
}

/** The images and videos in a post's media field: `{ url }`, `{ path }` or a link, one or a list. */
export function mediaOf(value: unknown): Array<{ kind: 'image' | 'video'; name: string | null; url: string | null; path: string | null }> {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map((one: unknown) => {
    const item = (typeof one === 'string' ? { url: one } : one && typeof one === 'object' ? one : {}) as Json;
    const url = text(item.url);
    const path = text(item.path);
    const name = text(item.alt ?? item.name) ?? (path ?? url ?? '').split('/').pop() ?? null;
    const kind = /\.(mp4|mov|webm)$/i.test(path ?? url ?? '') || item.kind === 'video' ? 'video' : 'image';
    return { kind, name: name || null, url, path };
  });
}

function postPreview(facts: CardFacts, roles: Record<string, string>): PluginPreview {
  const first = facts.inputs[0] ?? {};
  const textKey = fieldFor(roles, 'text', 'body');
  const mediaKey = fieldFor(roles, 'media');
  const visibilityKey = fieldFor(roles, 'visibility');
  return {
    kind: 'post',
    as: facts.accountName,
    text: textKey && first[textKey] !== undefined ? clip(text(first[textKey]) ?? '', BODY_MAX) : null,
    media: mediaKey ? mediaOf(first[mediaKey]) : [],
    visibility: visibilityKey ? text(first[visibilityKey]) : null,
    paths: { text: textKey ?? 'text', media: mediaKey ?? 'media', visibility: visibilityKey ?? 'visibility' },
  };
}

function messagePreview(facts: CardFacts, roles: Record<string, string>): PluginPreview {
  const first = facts.inputs[0] ?? {};
  const toKey = fieldFor(roles, 'channel', 'recipients');
  const textKey = fieldFor(roles, 'text', 'body');
  const to = toKey ? text(first[toKey]) : null;
  return { kind: 'message', to, text: textKey && first[textKey] !== undefined ? clip(text(first[textKey]) ?? '', BODY_MAX) : null, paths: { to: toKey ?? 'channel', text: textKey ?? 'text' } };
}

function fieldsPreview(inputs: Json[]): PluginPreview {
  const first = inputs[0] ?? {};
  const rows = Object.entries(first)
    .slice(0, 40)
    .map(([key, value]) => ({ label: key, value: clip(text(value) ?? '', 500) }));
  return { kind: 'fields', rows, paths: Object.fromEntries(rows.map((row) => [row.label, row.label])) };
}

function previewOf(facts: CardFacts): PluginPreview {
  const roles = facts.roles ?? {};
  if (!Object.keys(roles).length) return fieldsPreview(facts.inputs);
  const has = (...wanted: string[]) => fieldFor(roles, ...wanted) !== null;
  if ((facts.ability === 'send' || facts.ability === 'draft') && has('recipients', 'subject', 'body', 'body_html')) return emailPreview(facts, roles);
  if (facts.ability === 'message' || (facts.ability === 'post' && has('channel'))) return messagePreview(facts, roles);
  if (facts.ability === 'post') return postPreview(facts, roles);
  return fieldsPreview(facts.inputs);
}

/** "Hi Riley, …": the name after a greeting that opens a text. */
const GREETED = /^((?:[Hh]i|[Hh]ello|[Hh]ey|[Dd]ear|[Gg]ood (?:morning|afternoon|evening)|[Hh]allo|[Hh]ola|[Bb]onjour|[Cc]iao) )\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}(?=[,!:\n]|$)/u;

/** How a batch's emails compare, whoever they go to: the same, the same but for the greeting's name, or different. */
type Batch = 'same' | 'names' | 'different';

function batchOf(inputs: Json[], roles: Record<string, string>): Batch {
  const people = [fieldFor(roles, 'recipients'), fieldFor(roles, 'cc'), fieldFor(roles, 'bcc')];
  const body = fieldFor(roles, 'body', 'body_html', 'text');
  const alike = (read: (field: string, value: unknown) => unknown) =>
    new Set(inputs.map((input) => JSON.stringify(Object.entries(input).filter(([field]) => !people.includes(field)).map(([field, value]) => [field, read(field, value)]).sort()))).size === 1;
  if (alike((_, value) => value)) return 'same';
  return alike((field, value) => (field === body && typeof value === 'string' ? value.replace(GREETED, '$1') : value)) ? 'names' : 'different';
}

/** "Text and 1 image · public". */
function postNote(text: string | null, media: ReturnType<typeof mediaOf>, visibility: string | null): string | null {
  const images = media.filter((item) => item.kind === 'image').length;
  const videos = media.length - images;
  const parts = [text ? 'Text' : null, images ? `${images} image${images === 1 ? '' : 's'}` : null, videos ? `${videos} video${videos === 1 ? '' : 's'}` : null].filter(Boolean);
  return parts.length ? `${parts.join(' and ')}${visibility ? ` · ${visibility}` : ''}` : null;
}

/** A saved draft goes out as it is in the mailbox: the call only says which one, not who gets it or what it says. */
const sendsSaved = ({ ability, roles }: CardFacts): boolean => {
  const said = Object.values(roles ?? {});
  return ability === 'send' && said.length > 0 && said.every((role) => role === 'target');
};

/** "3 separate emails", "first names filled in", "3 posts", "Text and 1 image · public": each true of every call. */
function notesOf(facts: CardFacts, preview: PluginPreview, batch: Batch): string[] {
  const calls = facts.inputs.length;
  const notes: string[] = [];
  if (preview.kind === 'email' && calls > 1) {
    notes.push(`${calls} separate emails`);
    if (batch === 'names') notes.push('first names filled in');
  }
  if (preview.kind === 'post') {
    if (calls > 1) notes.push(`${calls} posts`);
    const at = preview.paths as Record<string, string>;
    const each = new Set(facts.inputs.map((input) => postNote(text(input[at.text!]), mediaOf(input[at.media!]), text(input[at.visibility!]))));
    const [note] = each;
    if (each.size === 1 && note) notes.push(note);
  }
  if (preview.kind === 'message' && calls > 1) notes.push(`${calls} messages`);
  if (preview.kind === 'fields' && calls > 1) notes.push(`${calls} calls`);
  if (sendsSaved(facts)) notes.push(calls === 1 ? 'the email itself isn’t shown here' : 'the emails themselves aren’t shown here');
  return notes;
}

function titleOf(facts: CardFacts, preview: PluginPreview, batch: Batch): string {
  const calls = facts.inputs.length;
  if (preview.kind === 'email' && facts.ability === 'send') {
    // Its copies aren't who it answers.
    if (preview.answers === 'reply') return calls === 1 ? 'Send this reply?' : `Send ${calls} replies?`;
    const people = unique([...preview.to, ...preview.cc, ...preview.bcc]);
    const whom = !people.length ? '' : people.length === 1 ? ` to ${people[0]}` : ` to ${people.length} people`;
    // Different ones, or several to the same person.
    const several = batch === 'different' || (calls > 1 && calls > preview.to.length);
    if (preview.answers === 'forward') return `Forward ${several ? `${calls} emails` : 'this'}${whom}?`;
    return `Send ${batch === 'different' ? `${calls} different emails` : several ? `${calls} emails` : 'this email'}${whom}?`;
  }
  if (facts.ability === 'draft') return `Save ${calls === 1 ? 'a draft' : `${calls} drafts`} in ${facts.providerName}?`;
  if (preview.kind === 'post') return `Post ${calls > 1 ? `${calls} times ` : ''}to ${facts.providerName} as ${facts.accountName}?`;
  if (preview.kind === 'message') {
    const what = calls > 1 ? `${calls} messages` : 'a message';
    // One place for all of them, or only the app's name.
    const where = facts.inputs.every((input) => text(input[String(preview.paths.to)]) === preview.to) ? preview.to : null;
    return where ? `Send ${what} ${where.startsWith('#') ? 'in' : 'to'} ${where}?` : `Send ${what} on ${facts.providerName}?`;
  }
  return `${facts.api.title} as ${facts.accountName}?`;
}

const VERB: Partial<Record<AbilityId, string>> = { send: 'send it', draft: 'save it', post: 'post it', message: 'send it', delete: 'delete it', refund: 'make this refund' };

/** The card for a write: what goes out, in a title, a sentence and a preview. */
export function buildCard(facts: CardFacts): PluginCard {
  const preview = previewOf(facts);
  const batch = preview.kind === 'email' && facts.inputs.length > 1 ? batchOf(facts.inputs, facts.roles ?? {}) : 'same';
  return {
    title: clip(titleOf(facts, preview, batch), TITLE_MAX),
    details: clip(`${facts.agentName} would ${VERB[facts.ability] ?? 'make this change'} through ${facts.providerName} · ${facts.accountName}.`, DETAILS_MAX),
    preview,
    notes: notesOf(facts, preview, batch),
  };
}

const RULE_LABEL: Record<AbilityId, string> = {
  read: 'reading asks a person',
  draft: 'saving drafts asks a person',
  send: 'sending email asks a person',
  post: 'posting asks a person',
  message: 'direct messages ask a person',
  organize: 'organizing asks a person',
  delete: 'deleting asks a person',
  refund: 'refunds ask a person',
  spend: 'spend changes always ask',
  change: 'changes ask a person',
};

/** The card's rule chip: "Rule: sending email asks a person". */
export const ruleLabel = (ability: AbilityId, source: 'account' | 'tool'): string => (source === 'tool' ? 'every plugin call asks' : RULE_LABEL[ability]);

/** One line for W122's Recent agent actions: past tense when it ran, the plain verb otherwise. */
export function actionSummary(input: { provider: string; providerName: string; ability: AbilityId; apiTitle: string; sku: string; inputs: Json[]; ran: boolean; items: number }): string {
  const { ability, ran } = input;
  const mail = familyOf(input.provider) === 'mail';
  const n = input.inputs.length;
  const people = unique(input.inputs.flatMap((one) => [...addresses(one.to), ...addresses(one.cc)]));
  const toWhom = people.length ? ` to ${people[0]}${people.length > 1 ? ` and ${people.length - 1} more` : ''}` : '';
  if (ability === 'read') return mail && ran ? `Read ${input.items} email${input.items === 1 ? '' : 's'}` : input.apiTitle;
  if (ability === 'send' && mail) {
    const what = /reply/.test(input.sku) ? 'a reply' : n === 1 ? 'an email' : `${n} emails`;
    return `${ran ? 'Sent' : 'Send'} ${what}${toWhom}`;
  }
  if (ability === 'draft') return `${ran ? 'Drafted' : 'Draft'} ${n === 1 ? 'an email' : `${n} emails`}`;
  if (ability === 'post') return `${ran ? 'Posted' : 'Post'} to ${input.providerName}`;
  if (ability === 'message') return `${ran ? 'Sent' : 'Send'} a message on ${input.providerName}`;
  return n > 1 ? `${input.apiTitle} (${n} times)` : input.apiTitle;
}
