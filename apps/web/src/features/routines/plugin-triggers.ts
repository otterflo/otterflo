import type { ConditionField, ConditionOp, Firing, FiringPluginEvent, PluginCondition, PluginEvent, PluginTrigger, Trigger } from "./types";

/*
 * Plugin triggers (W152–W155; contracts/routines.md, "Plugin"): the editor's draft, the
 * conditions each kind of event takes, and the words for a trigger, a firing and a run's "Started
 * by". Plain functions, tested on their own.
 */

export type PluginFamily = "email" | "chat" | "social" | "payments" | "commerce";

const FAMILY: Record<PluginEvent, PluginFamily> = {
  "email.received": "email",
  "email.reply": "email",
  "chat.message.created": "chat",
  "chat.interaction.created": "chat",
  "social.comment.created": "social",
  "social.message.received": "social",
  "payments.payment.failed": "payments",
  "payments.dispute.created": "payments",
  "commerce.order.created": "commerce",
};

export const familyOf = (event: PluginEvent): PluginFamily => FAMILY[event] ?? "email";

/** "Email" / "emails", "Mention" for chat (W154's words). */
const NOUN: Record<PluginEvent, [string, string]> = {
  "email.received": ["Email", "emails"],
  "email.reply": ["Reply", "replies"],
  "chat.message.created": ["Message", "messages"],
  "chat.interaction.created": ["Interaction", "interactions"],
  "social.comment.created": ["Comment", "comments"],
  "social.message.received": ["Message", "messages"],
  "payments.payment.failed": ["Failed payment", "failed payments"],
  "payments.dispute.created": ["Dispute", "disputes"],
  "commerce.order.created": ["Order", "orders"],
};

/** The event in a few words, for the "When" pill: "an email arrives". */
export const EVENT_PHRASES: Record<PluginEvent, string> = {
  "email.received": "an email arrives",
  "email.reply": "a reply arrives",
  "chat.message.created": "a message is posted",
  "chat.interaction.created": "someone uses a button or command",
  "social.comment.created": "someone comments",
  "social.message.received": "a message arrives",
  "payments.payment.failed": "a payment fails",
  "payments.dispute.created": "a payment is disputed",
  "commerce.order.created": "an order is placed",
};

export interface FieldSpec {
  field: ConditionField;
  label: string;
  ops: ReadonlyArray<{ op: ConditionOp; label: string }>;
  /** What its values are, for the input: addresses or domains (mono), words, channels. */
  values: "people" | "words" | "channels" | "none";
}

const PEOPLE_OPS = [
  { op: "is", label: "is" },
  { op: "is_not", label: "isn’t" },
  { op: "at", label: "is at" },
  { op: "not_at", label: "isn’t at" },
] as const;
const WORD_OPS = [
  { op: "has_any", label: "has any of" },
  { op: "has_none", label: "has none of" },
] as const;

export const FIELD_SPECS: Record<ConditionField, FieldSpec & { families: readonly PluginFamily[] }> = {
  from: { field: "from", label: "From", ops: PEOPLE_OPS, values: "people", families: ["email", "chat", "social", "payments", "commerce"] },
  to: { field: "to", label: "To", ops: PEOPLE_OPS, values: "people", families: ["email"] },
  subject: { field: "subject", label: "Subject", ops: WORD_OPS, values: "words", families: ["email"] },
  text: { field: "text", label: "Text", ops: WORD_OPS, values: "words", families: ["email", "chat", "social", "payments", "commerce"] },
  channel: {
    field: "channel",
    label: "Channel",
    ops: [
      { op: "is", label: "is any of" },
      { op: "is_not", label: "isn’t" },
    ],
    values: "channels",
    families: ["chat"],
  },
  has_file: {
    field: "has_file",
    label: "Has a file",
    ops: [
      { op: "yes", label: "yes" },
      { op: "no", label: "no" },
    ],
    values: "none",
    families: ["email"],
  },
};

/** The fields an event's conditions take, in W153's order ("From · To · Subject · Has a file"). */
export function fieldsFor(event: PluginEvent): FieldSpec[] {
  const family = familyOf(event);
  const order: ConditionField[] = family === "chat" ? ["channel", "from", "text"] : ["from", "to", "subject", "text", "has_file"];
  return order.map((field) => FIELD_SPECS[field]).filter((spec) => spec.families.includes(family));
}

export const MAX_CONDITIONS = 5;

// The draft -----------------------------------------------------------------------------------

export interface ConditionDraft extends PluginCondition {
  key: string;
}

export interface PluginTriggerDraft {
  key: string;
  id?: string;
  kind: "plugin";
  accountId: string;
  /** The account, for its tile and handle in the editor; null when it was removed. */
  account: { handle: string; provider: string; providerName: string } | null;
  event: PluginEvent;
  conditions: ConditionDraft[];
  /** Open in the editor (a new one, or one opened again); collapsed to its line otherwise. */
  open: boolean;
}

let keys = 0;
const newKey = () => `p${++keys}`;

export function newCondition(event: PluginEvent, field?: ConditionField): ConditionDraft {
  const spec = field ? FIELD_SPECS[field] : fieldsFor(event)[0]!;
  return { key: newKey(), field: spec.field, op: spec.ops[0]!.op, values: [] };
}

/** A condition switched to another field: its first operator, values kept when they mean the same kind of thing. */
export function withField(condition: ConditionDraft, field: ConditionField): ConditionDraft {
  if (condition.field === field) return condition;
  const before = FIELD_SPECS[condition.field];
  const after = FIELD_SPECS[field];
  return { ...condition, field, op: after.ops[0]!.op, values: before.values === after.values ? condition.values : [] };
}

/** A new trigger picked in W152's picker. */
export function newPluginTrigger(account: { id: string; handle: string; provider: string; providerName: string }, event: PluginEvent): PluginTriggerDraft {
  return { key: newKey(), kind: "plugin", accountId: account.id, account: { handle: account.handle, provider: account.provider, providerName: account.providerName }, event, conditions: [], open: true };
}

export function pluginDraft(trigger: PluginTrigger): PluginTriggerDraft {
  return {
    key: newKey(),
    id: trigger.id,
    kind: "plugin",
    accountId: trigger.accountId,
    account: trigger.account ? { handle: trigger.account.handle, provider: trigger.account.provider, providerName: trigger.account.providerName } : null,
    event: trigger.event,
    conditions: trigger.conditions.map((condition) => ({ key: newKey(), field: condition.field, op: condition.op, values: [...condition.values] })),
    open: false,
  };
}

/** What the API takes: conditions without empty ones' keys. */
export function pluginInput(draft: PluginTriggerDraft): { id?: string; kind: "plugin"; accountId: string; event: PluginEvent; conditions: PluginCondition[] } {
  return {
    ...(draft.id ? { id: draft.id } : {}),
    kind: "plugin",
    accountId: draft.accountId,
    event: draft.event,
    conditions: draft.conditions.map((condition) => ({ field: condition.field, op: condition.op, values: condition.field === "has_file" ? [] : [...condition.values] })),
  };
}

export function pluginProblem(draft: PluginTriggerDraft): string | null {
  if (!draft.account) return "Its account was removed. Pick another, or remove this trigger.";
  if (draft.conditions.length > MAX_CONDITIONS) return `At most ${MAX_CONDITIONS} conditions.`;
  const empty = draft.conditions.find((condition) => condition.field !== "has_file" && condition.values.length === 0);
  if (empty) return `Give ${FIELD_SPECS[empty.field].label.toLowerCase()} at least one value, or remove that condition.`;
  return null;
}

/** Values typed into a condition: split on commas, trimmed, each once; channels without their #. */
export function addValues(condition: ConditionDraft, typed: string): ConditionDraft {
  const fresh = typed
    .split(",")
    .map((value) => value.trim())
    .map((value) => (condition.field === "channel" ? value.replace(/^#/, "") : condition.op === "at" || condition.op === "not_at" ? value.replace(/^@/, "").toLowerCase() : value))
    .filter(Boolean);
  const values = [...condition.values];
  for (const value of fresh) if (!values.some((existing) => existing.toLowerCase() === value.toLowerCase())) values.push(value);
  return { ...condition, values: values.slice(0, 20) };
}

// Words ---------------------------------------------------------------------------------------

/** "sales@acme.example" → "sales@"; anything else as it is. */
export const shortHandle = (handle: string): string => (/^[^@\s]+@[^@\s]+$/.test(handle) ? `${handle.split("@")[0]}@` : handle);

const list = (values: readonly string[], joiner = "or") => (values.length <= 1 ? values.join("") : `${values.slice(0, -1).join(", ")} ${joiner} ${values.at(-1)}`);

/**
 * A plugin trigger in one line (W153's collapsed card, the routine's facts): "Email to sales@ from
 * outside acme.example, about pricing, quote or demo", "When someone mentions Acme in #sales or
 * #general".
 */
export function describePlugin(trigger: { event: PluginEvent; conditions: readonly PluginCondition[] }, handle: string | null): string {
  const where = handle ?? "a removed account";
  const conditions = trigger.conditions;
  const of = (field: ConditionField) => conditions.filter((condition) => condition.field === field);
  if (familyOf(trigger.event) === "chat") {
    const text = of("text").find((condition) => condition.op === "has_any");
    const channels = of("channel").find((condition) => condition.op === "is");
    const lead = text ? `When someone mentions ${list(text.values)}` : "Message";
    const place = channels ? ` in ${list(channels.values.map((value) => `#${value}`))}` : ` in ${where}`;
    return `${lead}${place}`;
  }
  if (familyOf(trigger.event) !== "email") return `${NOUN[trigger.event][0]} at ${where}`;
  const head = `${trigger.event === "email.reply" ? "Reply" : "Email"} to ${shortHandle(where)}`;
  const parts: string[] = [];
  for (const condition of of("from")) {
    if (condition.op === "not_at") parts.push(` from outside ${list(condition.values)}`);
    else if (condition.op === "at") parts.push(` from ${list(condition.values)}`);
    else if (condition.op === "is") parts.push(` from ${list(condition.values)}`);
    else parts.push(` not from ${list(condition.values)}`);
  }
  const about = of("subject").find((condition) => condition.op === "has_any");
  if (about) parts.push(`, about ${list(about.values)}`);
  const files = of("has_file")[0];
  if (files) parts.push(files.op === "yes" ? ", with a file" : ", without a file");
  return `${head}${parts.join("")}`;
}

/** W154's facts: "Email to sales@", "Slack mentions". */
export function triggerFact(trigger: PluginTrigger): string {
  const handle = trigger.account?.handle ?? null;
  if (familyOf(trigger.event) === "chat") return `${trigger.account?.providerName ?? "Chat"} ${trigger.conditions.some((condition) => condition.field === "text") ? "mentions" : "messages"}`;
  if (familyOf(trigger.event) === "email") return `${trigger.event === "email.reply" ? "Replies" : "Email"} to ${handle ? shortHandle(handle) : "a removed account"}`;
  return `${NOUN[trigger.event][0]} at ${handle ?? "a removed account"}`;
}

/** "Next email or mention": what the routine waits for, after its schedules. */
export function listeningLine(triggers: readonly Trigger[]): string | null {
  const plugins = triggers.filter((trigger): trigger is PluginTrigger => trigger.kind === "plugin");
  if (!plugins.length) return null;
  const words = [...new Set(plugins.map((trigger) => (familyOf(trigger.event) === "chat" ? (trigger.conditions.some((condition) => condition.field === "text") ? "mention" : "message") : NOUN[trigger.event][0].toLowerCase())))];
  return `Next ${list(words)}`;
}

/** A person's address or name, short: "Riley Hayes <riley@northwind.example>" → riley@northwind.example. */
export function addressOf(person: string | null): string | null {
  if (!person) return null;
  const angled = /<([^>]+)>/.exec(person);
  return angled ? angled[1]! : person;
}

function nameOf(person: string | null): string | null {
  if (!person) return null;
  const angled = /^(.*?)\s*<[^>]+>$/.exec(person);
  return angled?.[1]?.replace(/^"|"$/g, "").trim() || (person.includes("@") ? null : person);
}

/** One event as a firing's row says it: "Email from riley@northwind.example", "Mention in #general by Dana Brooks", "Email at sales@acme.example". */
export function eventLine(event: FiringPluginEvent): { text: string; subject: string | null } {
  const family = familyOf(event.event);
  if (event.item && family === "chat") {
    const by = nameOf(event.item.from) ?? addressOf(event.item.from);
    const noun = event.matched?.some((reason) => reason.startsWith("mentions")) ? "Mention" : "Message";
    return { text: `${noun}${event.item.channel ? ` in ${event.item.channel}` : ""}${by ? ` by ${by}` : ""}`, subject: null };
  }
  if (event.item) {
    const from = addressOf(event.item.from);
    return { text: `${NOUN[event.event][0]}${from ? ` from ${from}` : ""}`, subject: event.item.subject };
  }
  return { text: `${NOUN[event.event][0]} at ${event.account.handle}`, subject: null };
}

/** The runs table's "Fired by": "Email · riley@northwind", "2 emails · a minute apart", "Mention in #sales · Sam Taylor". */
export function firedByLine(firing: Pick<Firing, "plugin" | "summary">): string {
  const plugin = firing.plugin;
  if (!plugin?.events.length) return firing.summary;
  if (plugin.total > 1) {
    const kinds = new Set(plugin.events.map((event) => event.event));
    const noun = kinds.size === 1 ? NOUN[plugin.events[0]!.event][1] : "events";
    const times = plugin.events.map((event) => Date.parse(event.at)).filter(Number.isFinite);
    const span = times.length > 1 ? Math.max(...times) - Math.min(...times) : 0;
    return `${plugin.total} ${noun} · ${span <= 90_000 ? "a minute apart" : "a few minutes apart"}`;
  }
  const event = plugin.events[0]!;
  if (event.item && familyOf(event.event) === "chat") {
    const line = eventLine(event).text;
    const by = / by (.+)$/.exec(line);
    return by ? `${line.slice(0, by.index)} · ${by[1]}` : line;
  }
  const from = addressOf(event.item?.from ?? null);
  return from ? `${NOUN[event.event][0]} · ${from.replace(/\.[a-z]+$/i, "")}` : `${NOUN[event.event][0]} · ${shortHandle(event.account.handle)}`;
}

/** A plugin firing that failed before any run, in W154's chip words: "Failed to start · reconnect". */
export function problemWords(firing: Pick<Firing, "plugin">): string | null {
  switch (firing.plugin?.problem?.code) {
    case "reconnect":
      return "reconnect";
    case "read_off":
      return "reading is off";
    case "not_usable":
      return "can’t use the account";
    case "unreachable":
      return "Otterflo Cloud unreachable";
    case "unreadable":
      return "couldn’t read it";
    default:
      return null;
  }
}

/** W155's "An email arrived at sales@acme.example", "Someone mentioned Acme in #sales". */
export function startedByTitle(event: Pick<FiringPluginEvent, "event" | "account" | "item" | "matched">): string {
  const family = familyOf(event.event);
  if (family === "chat") {
    const mention = event.matched?.find((reason) => reason.startsWith("mentions "));
    if (mention && event.item?.channel) return `Someone mentioned ${mention.slice("mentions ".length)} in ${event.item.channel}`;
    return event.item?.channel ? `A message in ${event.item.channel}` : `A message at ${event.account.handle}`;
  }
  const arrived: Record<PluginEvent, string> = {
    "email.received": "An email arrived at",
    "email.reply": "A reply arrived at",
    "chat.message.created": "A message at",
    "chat.interaction.created": "A button or command was used at",
    "social.comment.created": "Someone commented at",
    "social.message.received": "A message arrived at",
    "payments.payment.failed": "A payment failed at",
    "payments.dispute.created": "A payment was disputed at",
    "commerce.order.created": "An order was placed at",
  };
  return `${arrived[event.event]} ${event.account.handle}`;
}

/** W155's hidden line for a reader who couldn't use the account: "an email at sales@acme.example". */
export function startedByShort(event: PluginEvent, handle: string): string {
  const noun = NOUN[event][0].toLowerCase();
  return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun} at ${handle}`;
}

/** Where the person opens the item themselves: "Open in Gmail". */
export function openInLabel(provider: string, providerName: string): string {
  return `Open in ${provider === "microsoft" ? "Outlook" : providerName}`;
}
