// Plugin triggers (contracts/routines.md, "Plugin"): the events each provider offers, the
// conditions on what an item holds, reading an item the connect service returned, checking the
// conditions against it, which accounts a routine's runs could use, and the words for all of it.
// Framework-free.
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import {
  CONDITION_FIELDS,
  CONDITION_OPS,
  type ConditionField,
  type ConditionOp,
  type FiringPluginEvent,
  type PluginCondition,
  type PluginEvent,
  type PluginInteraction,
  type PluginItem,
  PLUGIN_EVENTS,
  type PluginTrigger,
} from './routine-types.js';

export type PluginFamily = 'email' | 'chat' | 'social' | 'payments' | 'commerce';

export interface PluginEventSpec {
  event: PluginEvent;
  family: PluginFamily;
  providers: readonly string[];
  /** The connect service's `provider.event` `type` it hears. */
  cloudType: string;
  /** W152's words. */
  label: string;
  hint: string;
  /** "Email" / "emails", for firings' summaries. */
  noun: string;
  nouns: string;
  /** Otterflo reads the item even without conditions (a reply is told by its content). */
  alwaysReads?: boolean;
}

const MAIL = ['gmail', 'microsoft', 'imap'] as const;
const CHAT = ['slack', 'discord'] as const;
const SOCIAL = ['linkedin', 'facebook', 'instagram', 'x', 'youtube', 'tiktok', 'reddit'] as const;

export const PLUGIN_EVENT_SPECS: readonly PluginEventSpec[] = [
  { event: 'email.received', family: 'email', providers: MAIL, cloudType: 'email.received', label: 'An email arrives', hint: 'In the inbox, from anyone', noun: 'Email', nouns: 'emails' },
  {
    event: 'email.reply',
    family: 'email',
    providers: MAIL,
    cloudType: 'email.received',
    label: 'A reply arrives',
    hint: 'To an email sent from this mailbox',
    noun: 'Reply',
    nouns: 'replies',
    alwaysReads: true,
  },
  { event: 'chat.message.created', family: 'chat', providers: CHAT, cloudType: 'chat.message.created', label: 'A message is posted', hint: 'In a channel Otterflo’s app is in', noun: 'Message', nouns: 'messages' },
  {
    event: 'chat.interaction.created',
    family: 'chat',
    providers: ['discord'],
    cloudType: 'chat.interaction.created',
    label: 'Someone uses a button or command',
    hint: 'On a message of Otterflo’s app',
    noun: 'Interaction',
    nouns: 'interactions',
  },
  { event: 'social.comment.created', family: 'social', providers: SOCIAL, cloudType: 'social.comment.created', label: 'Someone comments', hint: 'On a post of this account', noun: 'Comment', nouns: 'comments' },
  { event: 'social.message.received', family: 'social', providers: SOCIAL, cloudType: 'social.dm.received', label: 'A direct message arrives', hint: 'To this account', noun: 'Message', nouns: 'messages' },
  { event: 'payments.payment.failed', family: 'payments', providers: ['stripe'], cloudType: 'payments.charge.failed', label: 'A payment fails', hint: 'A charge or an invoice', noun: 'Failed payment', nouns: 'failed payments' },
  { event: 'payments.dispute.created', family: 'payments', providers: ['stripe'], cloudType: 'payments.dispute.created', label: 'A payment is disputed', hint: 'A customer opens a dispute', noun: 'Dispute', nouns: 'disputes' },
  { event: 'commerce.order.created', family: 'commerce', providers: ['shopify'], cloudType: 'commerce.order.created', label: 'An order is placed', hint: 'In this store', noun: 'Order', nouns: 'orders' },
];

/** Which fields each family's conditions take, and their operators. */
export const FIELD_SPECS: Record<ConditionField, { families: readonly PluginFamily[]; ops: readonly ConditionOp[] }> = {
  from: { families: ['email', 'chat', 'social', 'payments', 'commerce'], ops: ['is', 'is_not', 'at', 'not_at'] },
  to: { families: ['email'], ops: ['is', 'is_not', 'at', 'not_at'] },
  subject: { families: ['email'], ops: ['has_any', 'has_none'] },
  text: { families: ['email', 'chat', 'social', 'payments', 'commerce'], ops: ['has_any', 'has_none'] },
  channel: { families: ['chat'], ops: ['is', 'is_not'] },
  has_file: { families: ['email'], ops: ['yes', 'no'] },
};

export const MAX_CONDITIONS = 5;
export const MAX_CONDITION_VALUES = 20;
export const MAX_CONDITION_VALUE = 200;
/** What of an item's text the agent is given, at most. */
export const ITEM_TEXT_MAX = 500;

export const specOf = (event: string): PluginEventSpec | undefined => PLUGIN_EVENT_SPECS.find((spec) => spec.event === event);
export const isPluginEvent = (value: unknown): value is PluginEvent => typeof value === 'string' && (PLUGIN_EVENTS as readonly string[]).includes(value);

/** The events a provider offers, in W152's order. */
export const eventsFor = (provider: string): PluginEventSpec[] => PLUGIN_EVENT_SPECS.filter((spec) => spec.providers.includes(provider));

/** Whether a trigger hears a `provider.event` of this type. */
export const hearsType = (trigger: Pick<PluginTrigger, 'event'>, type: string): boolean => specOf(trigger.event)?.cloudType === type;

/** Whether Otterflo must read the item to tell whether the trigger matches. */
export const needsRead = (trigger: Pick<PluginTrigger, 'event' | 'conditions'>): boolean => trigger.conditions.length > 0 || specOf(trigger.event)?.alwaysReads === true;

/**
 * The connect service's API that reads the item an event names, and its input, as Otterflo
 * Cloud's connectors built them (checked 2026-11-28, stream PINT): Gmail's and IMAP's `message`
 * by `id`, Outlook's by `messageId`, a Slack message (`<channel>/<ts>`) from its channel's
 * history, an Instagram comment by `commentId`, Stripe's charge and dispute by `id`, a Shopify
 * order by `order`. Null for an item the connect service has no API to read alone (a Facebook
 * comment, a direct message on Meta's apps), so conditions on it can't be checked.
 */
export function readCallFor(provider: string, resourceKind: string, id: string): { api: string; input: Record<string, unknown> } | null {
  const kind = resourceKind.toLowerCase();
  if (kind === 'message' && (provider === 'gmail' || provider === 'imap')) return { api: `${provider}.message`, input: { id } };
  if (kind === 'message' && provider === 'microsoft') return { api: 'outlook.message', input: { messageId: id } };
  if (kind === 'message' && provider === 'slack') {
    const at = id.lastIndexOf('/');
    if (at <= 0) return null;
    const ts = id.slice(at + 1);
    return { api: 'slack.channel_history', input: { channel: id.slice(0, at), oldest: ts, latest: ts, inclusive: true, limit: 1 } };
  }
  if (kind === 'instagram_comment' && provider === 'instagram') return { api: 'instagram.comment', input: { commentId: id } };
  if (provider === 'stripe' && (kind === 'charge' || kind === 'dispute')) return { api: `stripe.${kind}`, input: { id } };
  if (provider === 'shopify' && kind === 'order') return { api: 'shopify.order', input: { order: id } };
  return null;
}

/** The API that lists a mailbox's recent mail, for the preview, and its input for the last `days`. */
export function searchFor(provider: string, days: number, now: Date): { api: string; input: Record<string, unknown> } | null {
  const since = new Date(now.getTime() - days * 86_400_000);
  // The connect service's limits: Gmail's search takes at most 25, Outlook's list 50, IMAP's 100.
  if (provider === 'gmail') return { api: 'gmail.search', input: { query: `in:inbox newer_than:${days}d`, limit: 25 } };
  if (provider === 'microsoft') return { api: 'outlook.messages', input: { folder: 'inbox', receivedAfter: since.toISOString(), limit: 50 } };
  if (provider === 'imap') return { api: 'imap.search', input: { folder: 'INBOX', since: since.toISOString().slice(0, 10), limit: 100 } };
  return null;
}

// --- conditions ---------------------------------------------------------------------------------

/** Why a trigger's conditions can't be used, in words for a person. */
export class ConditionError extends Error {}

/** Checks and tidies a trigger's conditions for its event: trimmed values, each field's operators, at most five. */
export function normalizeConditions(input: unknown, event: PluginEvent, where: string): PluginCondition[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ConditionError(`${where}: conditions must be a list.`);
  if (input.length > MAX_CONDITIONS) throw new ConditionError(`${where}: a plugin trigger has at most ${MAX_CONDITIONS} conditions.`);
  const family = specOf(event)!.family;
  return input.map((raw, index) => {
    const at = `${where}.conditions[${index}]`;
    const one = (raw ?? {}) as { field?: unknown; op?: unknown; values?: unknown };
    if (typeof one.field !== 'string' || !(CONDITION_FIELDS as readonly string[]).includes(one.field)) {
      throw new ConditionError(`${at}: field must be one of ${CONDITION_FIELDS.join(', ')}.`);
    }
    const field = one.field as ConditionField;
    const spec = FIELD_SPECS[field];
    if (!spec.families.includes(family)) throw new ConditionError(`${at}: ${field} isn't a condition for ${specOf(event)!.nouns}.`);
    if (typeof one.op !== 'string' || !(CONDITION_OPS as readonly string[]).includes(one.op) || !spec.ops.includes(one.op as ConditionOp)) {
      throw new ConditionError(`${at}: ${field} takes op ${spec.ops.join(', ')}.`);
    }
    const op = one.op as ConditionOp;
    if (field === 'has_file') {
      if (Array.isArray(one.values) && one.values.length) throw new ConditionError(`${at}: has_file takes no values.`);
      return { field, op, values: [] };
    }
    if (!Array.isArray(one.values)) throw new ConditionError(`${at}: values must be a list of words or addresses.`);
    const values = [...new Set(one.values.map((value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')))];
    if (!values.length || values.some((value) => !value)) throw new ConditionError(`${at}: give 1 to ${MAX_CONDITION_VALUES} values, none empty.`);
    if (values.length > MAX_CONDITION_VALUES) throw new ConditionError(`${at}: at most ${MAX_CONDITION_VALUES} values.`);
    if (values.some((value) => value.length > MAX_CONDITION_VALUE)) throw new ConditionError(`${at}: a value is at most ${MAX_CONDITION_VALUE} characters.`);
    const tidy = field === 'channel' ? values.map((value) => value.replace(/^#/, '')) : op === 'at' || op === 'not_at' ? values.map((value) => value.replace(/^@/, '').toLowerCase()) : values;
    return { field, op, values: [...new Set(tidy)] };
  });
}

// --- items --------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** A person or address in any of the shapes providers give: `"Riley Hayes <riley@…>"`, `{ email, name }`, `{ address }`. */
function personOf(value: unknown): string | null {
  if (typeof value === 'string') return str(value);
  if (value && typeof value === 'object') {
    const one = value as Json;
    const email = str(one.email) ?? str(one.address) ?? str(one.emailAddress);
    const name = str(one.name) ?? str(one.displayName) ?? str(one.real_name) ?? str(one.username) ?? str(one.login);
    if (email && name) return `${name} <${email}>`;
    return email ?? name;
  }
  return null;
}

function peopleOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((one) => peopleOf(one));
  if (typeof value === 'string') return value.split(/,(?![^<]*>)/).map((one) => one.trim()).filter(Boolean);
  const one = personOf(value);
  return one ? [one] : [];
}

/** An item's facts, from what a read API answered (`output.data`), in whatever shape the provider gave. */
export function itemOf(data: unknown): (PluginItem & { hasFile: boolean; isReply: boolean }) | null {
  let one: unknown = data;
  if (one && typeof one === 'object' && !Array.isArray(one)) {
    const wrapped = one as Json;
    one = wrapped.message ?? wrapped.item ?? wrapped.comment ?? wrapped.payment ?? wrapped.order ?? (Array.isArray(wrapped.messages) ? wrapped.messages[0] : undefined) ?? one;
  }
  if (Array.isArray(one)) one = one[0];
  if (!one || typeof one !== 'object') return null;
  const item = one as Json;
  const channel = item.channel && typeof item.channel === 'object' ? str((item.channel as Json).name) : (str(item.channel) ?? str(item.channelName));
  const text = str(item.text) ?? str(item.body) ?? str(item.snippet) ?? str(item.message) ?? str(item.description) ?? str(item.content);
  const files = item.attachments ?? item.files;
  return {
    from: personOf(item.from ?? item.sender ?? item.author ?? item.user ?? item.customer) ?? str(item.customerEmail),
    to: peopleOf(item.to ?? item.recipients),
    subject: str(item.subject) ?? str(item.title),
    channel: channel ? `#${channel.replace(/^#/, '')}` : null,
    text,
    url: str(item.url) ?? str(item.webLink) ?? str(item.permalink) ?? str(item.link),
    hasFile: (Array.isArray(files) && files.length > 0) || item.hasAttachments === true || (typeof files === 'number' && files > 0),
    isReply: !!str(item.inReplyTo) || item.isReply === true || (Array.isArray(item.references) && item.references.length > 0),
  };
}

/** The items a search answered (`output.data`): `{ messages }`, `{ items }` or a list. */
export function itemsOf(data: unknown): Array<PluginItem & { hasFile: boolean; isReply: boolean; at: string | null }> {
  const list = Array.isArray(data) ? data : data && typeof data === 'object' ? ((data as Json).messages ?? (data as Json).items ?? (data as Json).results) : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw) => {
    const item = itemOf(raw);
    if (!item) return [];
    const at = raw && typeof raw === 'object' ? (str((raw as Json).date) ?? str((raw as Json).receivedAt) ?? str((raw as Json).at)) : null;
    return [{ ...item, at }];
  });
}

/** An address's parts: `Riley Hayes <riley@northwind.example>` → riley@northwind.example, Riley Hayes. */
export function addressOf(text: string): { email: string | null; name: string | null } {
  const angled = /^(.*?)<([^>]+)>\s*$/.exec(text);
  if (angled) return { email: angled[2]!.trim().toLowerCase(), name: str(angled[1]!.replace(/^"|"$/g, '')) };
  return /@/.test(text) ? { email: text.trim().toLowerCase(), name: null } : { email: null, name: text.trim() };
}

const domainOf = (email: string | null) => (email ? (email.split('@')[1] ?? null) : null);
const atDomain = (domain: string | null, value: string) => !!domain && (domain === value || domain.endsWith(`.${value}`));
const quote = (value: string) => `“${value}”`;

function personIs(person: string, value: string): boolean {
  const { email, name } = addressOf(person);
  const wanted = value.toLowerCase();
  return email === wanted || (!!name && name.toLowerCase() === wanted) || (!email && person.toLowerCase() === wanted);
}

/** One condition against an item: whether it holds, and why in words when it does. */
function holds(condition: PluginCondition, item: PluginItem & { hasFile: boolean }, family: PluginFamily): { ok: boolean; why: string } {
  const { field, op, values } = condition;
  if (field === 'has_file') return op === 'yes' ? { ok: item.hasFile, why: 'has a file' } : { ok: !item.hasFile, why: 'no file' };
  if (field === 'from' || field === 'to') {
    const people = field === 'from' ? (item.from ? [item.from] : []) : item.to;
    const word = field;
    if (op === 'is') {
      const found = values.find((value) => people.some((person) => personIs(person, value)));
      return { ok: !!found, why: `${word} ${found ?? ''}` };
    }
    if (op === 'is_not') return { ok: !values.some((value) => people.some((person) => personIs(person, value))), why: `${word === 'from' ? 'not from' : 'not to'} ${values[0]}` };
    const domains = people.map((person) => domainOf(addressOf(person).email));
    if (op === 'at') {
      const found = values.find((value) => domains.some((domain) => atDomain(domain, value)));
      return { ok: !!found, why: `${word} ${found ?? ''}` };
    }
    // not_at: every address is outside them, and there is one.
    return { ok: domains.length > 0 && domains.every((domain) => domain !== null && !values.some((value) => atDomain(domain, value))), why: `${word} outside ${values.join(', ')}` };
  }
  if (field === 'channel') {
    const channel = item.channel?.replace(/^#/, '').toLowerCase() ?? null;
    const found = values.find((value) => value.toLowerCase() === channel);
    return op === 'is' ? { ok: !!found, why: `#${found ?? ''}` } : { ok: !found, why: `not in #${values[0]}` };
  }
  const text = (field === 'subject' ? item.subject : item.text)?.toLowerCase() ?? '';
  const found = values.find((value) => text.includes(value.toLowerCase()));
  if (op === 'has_any') {
    const why = field === 'subject' ? `subject has ${quote(found ?? '')}` : family === 'chat' || family === 'social' ? `mentions ${found ?? ''}` : `text has ${quote(found ?? '')}`;
    return { ok: !!found, why };
  }
  return { ok: !found, why: `${field} without ${quote(values[0]!)}` };
}

/** Whether an item matches a trigger, and why in words (W155's "Matched"). */
export function checkItem(trigger: Pick<PluginTrigger, 'event' | 'conditions'>, item: PluginItem & { hasFile: boolean; isReply: boolean }): { ok: boolean; matched: string[] } {
  const spec = specOf(trigger.event)!;
  const matched: string[] = [];
  if (trigger.event === 'email.reply') {
    if (!item.isReply) return { ok: false, matched: [] };
    matched.push('a reply');
  }
  for (const condition of trigger.conditions) {
    const result = holds(condition, item, spec.family);
    if (!result.ok) return { ok: false, matched: [] };
    matched.push(result.why);
  }
  return { ok: true, matched };
}

/** What Otterflo keeps and gives the agent of an item: its text cut short. */
export function keptItem(item: PluginItem): PluginItem {
  const text = item.text && item.text.length > ITEM_TEXT_MAX ? `${item.text.slice(0, ITEM_TEXT_MAX)}…` : item.text;
  return { from: item.from, to: item.to.slice(0, 20), subject: item.subject, channel: item.channel, text, url: item.url && /^https:\/\//.test(item.url) ? item.url : null };
}

/** An email that its own mailbox sent (the loop guard's second half). */
export function sentByItself(item: Pick<PluginItem, 'from'>, handle: string): boolean {
  if (!item.from) return false;
  const email = addressOf(item.from).email;
  return !!email && email === handle.trim().toLowerCase();
}

/** The ids an item a write call made goes by, from the call's `output.data`: `id`, `messageId`, `ts`. */
export function madeIds(data: unknown): string[] {
  if (!data || typeof data !== 'object') return [];
  const one = data as Json;
  return [one.id, one.messageId, one.ts, one.commentId].flatMap((value) => (typeof value === 'string' || typeof value === 'number' ? [String(value)] : []));
}

// --- words --------------------------------------------------------------------------------------

/** A firing's one public line: "Email at sales@acme.example", "2 messages at acme.slack.com", never a sender. */
export function pluginSummary(events: ReadonlyArray<Pick<FiringPluginEvent, 'event' | 'account'>>, total: number): string {
  const handles = [...new Set(events.map((event) => event.account.handle))];
  const kinds = [...new Set(events.map((event) => event.event))];
  const where = handles.length <= 2 ? handles.join(' and ') : `${handles.slice(0, 2).join(', ')} and ${handles.length - 2} more`;
  if (kinds.length !== 1) return `${total} events at ${where}`;
  const spec = specOf(kinds[0]!)!;
  return total === 1 ? `${spec.noun} at ${where}` : `${total} ${spec.nouns} at ${where}`;
}

/** "an email at sales@acme.example": a hidden routine message's one line, and W155's. */
export function startedByLine(event: PluginEvent, handle: string): string {
  const spec = specOf(event);
  const noun = (spec?.noun ?? 'Event').toLowerCase();
  const article = /^[aeiou]/.test(noun) ? 'an' : 'a';
  return `Started by ${article} ${noun} at ${handle}`;
}

// --- which accounts can start a routine ---------------------------------------------------------

export interface RuleAccount {
  handle: string;
  via: 'cloud' | 'direct';
  status: string;
  ownerKind: 'workspace' | 'person';
  ownerUserId: string | null;
  ownerName: string | null;
  /** Its `usedBy` entries: a team's whole folder (`subpath` null) or one folder in it. */
  entries: ReadonlyArray<{ teamId: string; name: string; rootId: string; isGeneral: boolean; subpath: string | null }>;
}

export interface RuleRoutine {
  ownerId: string;
  action: 'chat' | 'task';
  folder: { teamId: string; rootId: string; path: string; teamName: string };
  /** The team's members (everyone in the workspace for General); only a task action's own-account rule reads it. */
  teamMembers: readonly string[];
}

/** Why a routine's runs couldn't use an account, short for the picker and whole for a refusal; null when they could. */
export function notUsable(account: RuleAccount, routine: RuleRoutine): { short: string; message: string } | null {
  const where = routine.folder.path;
  if (account.via !== 'cloud') {
    return { short: 'This server’s own mail client sends no events', message: `${account.handle} is on this server's own mail client, which sends no events. Connect it through Otterflo Cloud to start routines on it.` };
  }
  if (account.status === 'disconnected') return { short: 'Disconnected', message: `${account.handle} is disconnected. Connect it again first.` };
  if (account.ownerKind === 'person') {
    if (account.ownerUserId !== routine.ownerId) {
      const whose = account.ownerName ? `${account.ownerName}'s` : "someone else's";
      return { short: `${whose} own`, message: `${account.handle} is ${whose} own account, so only their routines can start on it.` };
    }
    if (routine.action === 'task') {
      const others = new Set(routine.teamMembers.filter((userId) => userId !== routine.ownerId));
      if (others.size > 0) {
        return {
          short: `Yours · ${routine.folder.teamName}’s tasks can’t use it`,
          message: `${account.handle} is your own account, and everyone on the ${routine.folder.teamName} team sees what this routine's task runs do, so they can't use it. Post in the routine's chat instead, or use a workspace account the team can use.`,
        };
      }
    }
    return null;
  }
  if (reachingEntry(account, routine)) return null;
  const names = [...new Set(account.entries.map((entry) => (entry.subpath ? `${entry.name}/${entry.subpath}` : entry.name)))];
  const only = names.length ? `${names.join(', ')} only` : 'Nobody can use it yet';
  return {
    short: `${only} · ${routine.folder.teamName} can’t use it`,
    message: names.length
      ? `${account.handle} is for ${names.join(', ')} only, so a routine in ${where} can't start on it.`
      : `Nobody can use ${account.handle} yet, so a routine in ${where} can't start on it. An owner or admin can choose who uses it in Settings › Plugins.`,
  };
}

/**
 * The entry through which a workspace account reaches a routine's runs: with a chat action, a
 * whole-folder entry for General (everyone) or the routine's team (a chat run never uses a folder
 * entry); with a task action, the task-run rule: the team's whole folder, or a folder entry the
 * routine's folder is at or inside.
 */
export function reachingEntry(account: Pick<RuleAccount, 'entries'>, routine: Pick<RuleRoutine, 'action' | 'folder'>): RuleAccount['entries'][number] | null {
  const where = routine.folder.path;
  const found =
    routine.action === 'chat'
      ? (account.entries.find((entry) => entry.subpath === null && entry.rootId === routine.folder.rootId) ?? account.entries.find((entry) => entry.subpath === null && entry.isGeneral))
      : account.entries.find((entry) => entry.rootId === routine.folder.rootId && (entry.subpath === null || isAtOrInside(where, `/${entry.name}/${entry.subpath}`)));
  return found ?? null;
}

/**
 * What started a routine's message, from its fenced trigger data, as one line without sender or
 * subject ("Started by an email at sales@acme.example"): what a shared chat's reader who couldn't
 * use the account sees in its place (contracts/routines.md, "Plugin"). Null when it isn't a plugin's.
 */
export function startedByOf(content: string): string | null {
  const block = /----- BEGIN DATA ([0-9a-f]+) -----\n([\s\S]*?)\n----- END DATA \1 -----/.exec(content);
  if (!block) return null;
  try {
    const data = JSON.parse(block[2]!) as { trigger?: unknown; events?: Array<{ event?: unknown; account?: unknown }> };
    if (data.trigger !== 'plugin') return null;
    const first = data.events?.[0];
    return isPluginEvent(first?.event) && typeof first.account === 'string' ? startedByLine(first.event, first.account) : 'Started by a plugin event';
  } catch {
    return null;
  }
}

/** The interaction `provider.event` carries for Discord's `chat.interaction.created`, tidied; null for any other. */
export function interactionOf(value: unknown): PluginInteraction | null {
  if (!value || typeof value !== 'object') return null;
  const one = value as Record<string, unknown>;
  const text = (field: unknown) => (typeof field === 'string' && field.trim() ? field.trim().slice(0, 200) : null);
  return {
    name: text(one.name),
    userId: text(one.userId),
    channelId: text(one.channelId),
    messageId: text(one.messageId),
    values: Array.isArray(one.values) ? one.values.flatMap((entry) => (typeof entry === 'string' ? [entry.slice(0, 200)] : [])).slice(0, 25) : [],
  };
}

/** An interaction as an item, so conditions check it without reading anything: who, where, and the command and its values. */
export function interactionItem(interaction: PluginInteraction): PluginItem & { hasFile: boolean; isReply: boolean } {
  const text = [interaction.name, ...interaction.values].filter(Boolean).join(' ');
  return { from: interaction.userId, to: [], subject: null, channel: interaction.channelId ? `#${interaction.channelId.replace(/^#/, '')}` : null, text: text || null, url: null, hasFile: false, isReply: false };
}
