// Approval cards for writes to app accounts (contracts/plugins.md, "Approval cards for writes",
// W125) and the one-line summaries of actions (W122's Recent agent actions). Which input field is
// which comes from each API's `inputRoles` (the connect service's, or the server's own mail
// client's); an API without them shows its input as label and value. Framework-free.
import type { AbilityId } from './abilities.js';
import { familyOf } from './abilities.js';

type Json = Record<string, unknown>;

export type PluginPreview =
  | { kind: 'email'; to: string[]; cc: string[]; bcc: string[]; subject: string | null; body: string | null; attachments: Array<{ name: string; size: number | null }>; messages: number; paths: Json }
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

function emailPreview(inputs: Json[], roles: Record<string, string>): PluginPreview {
  const first = inputs[0] ?? {};
  const to = fieldFor(roles, 'recipients');
  const cc = fieldFor(roles, 'cc');
  const bcc = fieldFor(roles, 'bcc');
  const subject = fieldFor(roles, 'subject');
  const bodyKey = fieldFor(roles, 'body', 'body_html', 'text');
  const attachmentsKey = fieldFor(roles, 'attachments');
  const attachments = attachmentsKey && Array.isArray(first[attachmentsKey])
    ? (first[attachmentsKey] as Json[]).map((item) => ({ name: text(item.name ?? item.filename ?? item.path) ?? 'attachment', size: typeof item.size === 'number' ? item.size : null }))
    : [];
  return {
    kind: 'email',
    to: to ? unique(inputs.flatMap((input) => addresses(input[to]))) : [],
    cc: cc ? unique(inputs.flatMap((input) => addresses(input[cc]))) : [],
    bcc: bcc ? unique(inputs.flatMap((input) => addresses(input[bcc]))) : [],
    subject: subject ? text(first[subject]) : null,
    body: bodyKey && first[bodyKey] !== undefined ? clip(text(first[bodyKey]) ?? '', BODY_MAX) : null,
    attachments,
    messages: inputs.length,
    paths: { to: to ?? 'to', cc: cc ?? 'cc', bcc: bcc ?? 'bcc', subject: subject ?? 'subject', body: bodyKey ?? 'text' },
  };
}

function mediaOf(value: unknown): Array<{ kind: 'image' | 'video'; name: string | null; url: string | null; path: string | null }> {
  const list = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
  return (list as Json[]).map((item) => {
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
  if ((facts.ability === 'send' || facts.ability === 'draft') && has('recipients', 'subject', 'body', 'body_html')) return emailPreview(facts.inputs, roles);
  if (facts.ability === 'message' || (facts.ability === 'post' && has('channel'))) return messagePreview(facts, roles);
  if (facts.ability === 'post') return postPreview(facts, roles);
  return fieldsPreview(facts.inputs);
}

/** "3 separate emails", "first names filled in", "Text and 1 image · public". */
function notesOf(facts: CardFacts, preview: PluginPreview): string[] {
  const notes: string[] = [];
  if (preview.kind === 'email' && facts.inputs.length > 1) {
    notes.push(`${facts.inputs.length} separate emails`);
    const key = String(preview.paths.body);
    const bodies = facts.inputs.map((input) => text(input[key]) ?? '');
    const rest = bodies.map((body) => body.split('\n').slice(1).join('\n'));
    if (new Set(bodies).size > 1 && new Set(rest).size === 1) notes.push('first names filled in');
  }
  if (preview.kind === 'post') {
    const images = preview.media.filter((item) => item.kind === 'image').length;
    const videos = preview.media.length - images;
    const parts = [preview.text ? 'Text' : null, images ? `${images} image${images === 1 ? '' : 's'}` : null, videos ? `${videos} video${videos === 1 ? '' : 's'}` : null].filter(Boolean);
    if (parts.length) notes.push(`${parts.join(' and ')}${preview.visibility ? ` · ${preview.visibility}` : ''}`);
  }
  if (preview.kind === 'fields' && facts.inputs.length > 1) notes.push(`${facts.inputs.length} calls`);
  return notes;
}

function titleOf(facts: CardFacts, preview: PluginPreview): string {
  if (preview.kind === 'email' && facts.ability === 'send') {
    const people = [...preview.to, ...preview.cc, ...preview.bcc];
    return people.length === 1 ? `Send this email to ${people[0]}?` : `Send this email to ${people.length} people?`;
  }
  if (facts.ability === 'draft') return `Save ${facts.inputs.length === 1 ? 'a draft' : `${facts.inputs.length} drafts`} in ${facts.providerName}?`;
  if (preview.kind === 'post') return `Post to ${facts.providerName} as ${facts.accountName}?`;
  if (preview.kind === 'message') return preview.to ? `Send a message ${preview.to.startsWith('#') ? 'in' : 'to'} ${preview.to}?` : `Send a message on ${facts.providerName}?`;
  return `${facts.api.title} as ${facts.accountName}?`;
}

const VERB: Partial<Record<AbilityId, string>> = { send: 'send it', draft: 'save it', post: 'post it', message: 'send it', delete: 'delete it', refund: 'make this refund' };

/** The card for a write: what goes out, in a title, a sentence and a preview. */
export function buildCard(facts: CardFacts): PluginCard {
  const preview = previewOf(facts);
  return {
    title: clip(titleOf(facts, preview), TITLE_MAX),
    details: clip(`${facts.agentName} would ${VERB[facts.ability] ?? 'make this change'} through ${facts.providerName} · ${facts.accountName}.`, DETAILS_MAX),
    preview,
    notes: notesOf(facts, preview),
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
