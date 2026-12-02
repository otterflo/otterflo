import type { ConditionField, ConditionOp, Firing, FiringPluginEvent, PluginCondition, PluginEvent, PluginTrigger, Trigger } from "./types";

/*
 * Plugin triggers (W152–W155; contracts/routines.md, "Plugin"): the editor's draft, the
 * conditions each kind of event takes, and the words for a trigger, a firing and a run's "Started
 * by". Plain functions, tested on their own. The events are new mail in a mailbox; a routine saved
 * before other providers' events were taken away may still name one, which reads as "an event no
 * longer offered" and never breaks a screen.
 */

/** "Email" / "emails" (W154's words). */
const NOUN: Record<PluginEvent, [string, string]> = {
  "email.received": ["Email", "emails"],
  "email.reply": ["Reply", "replies"],
};

/** An event Otterflo no longer offers, as a stored routine may still name it. */
const GONE_NOUN: [string, string] = ["Event", "events"];

/** "Email" / "emails" for an event, "Event" / "events" for one no longer offered. */
export const nounOf = (event: string): [string, string] => NOUN[event as PluginEvent] ?? GONE_NOUN;

/** Whether Otterflo still offers an event: one a stored trigger names may be gone. */
export const isKnownEvent = (event: string): event is PluginEvent => event in NOUN;

/** The event in a few words, for the "When" pill: "an email arrives". */
export const EVENT_PHRASES: Record<PluginEvent, string> = {
  "email.received": "an email arrives",
  "email.reply": "a reply arrives",
};

/** The "When" pill's words for any event: "an event no longer offered" for one that's gone. */
export const eventPhrase = (event: string): string => EVENT_PHRASES[event as PluginEvent] ?? "an event no longer offered";

export interface FieldSpec {
  field: ConditionField;
  label: string;
  ops: ReadonlyArray<{ op: ConditionOp; label: string }>;
  /** What its values are, for the input: addresses or domains (mono), words. */
  values: "people" | "words" | "none";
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

export const FIELD_SPECS: Record<ConditionField, FieldSpec> = {
  from: { field: "from", label: "From", ops: PEOPLE_OPS, values: "people" },
  to: { field: "to", label: "To", ops: PEOPLE_OPS, values: "people" },
  subject: { field: "subject", label: "Subject", ops: WORD_OPS, values: "words" },
  text: { field: "text", label: "Text", ops: WORD_OPS, values: "words" },
  has_file: {
    field: "has_file",
    label: "Has a file",
    ops: [
      { op: "yes", label: "yes" },
      { op: "no", label: "no" },
    ],
    values: "none",
  },
};

/** The fields an event's conditions take, in W153's order ("From · To · Subject · Has a file"); none for an event no longer offered. */
export function fieldsFor(event: string): FieldSpec[] {
  if (!isKnownEvent(event)) return [];
  const order: ConditionField[] = ["from", "to", "subject", "text", "has_file"];
  return order.map((field) => FIELD_SPECS[field]);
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
  const spec = field ? FIELD_SPECS[field] : (fieldsFor(event)[0] ?? FIELD_SPECS.from);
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
    // A condition on a field Otterflo no longer offers (a chat channel) went with its event.
    conditions: trigger.conditions.filter((condition) => condition.field in FIELD_SPECS).map((condition) => ({ key: newKey(), field: condition.field, op: condition.op, values: [...condition.values] })),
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
  if (!isKnownEvent(draft.event)) return "Otterflo no longer offers this event. Remove this trigger.";
  if (draft.conditions.length > MAX_CONDITIONS) return `At most ${MAX_CONDITIONS} conditions.`;
  const empty = draft.conditions.find((condition) => condition.field !== "has_file" && condition.values.length === 0);
  if (empty) return `Give ${FIELD_SPECS[empty.field].label.toLowerCase()} at least one value, or remove that condition.`;
  return null;
}

/** Values typed into a condition: split on commas, trimmed, each once; domains without their @. */
export function addValues(condition: ConditionDraft, typed: string): ConditionDraft {
  const fresh = typed
    .split(",")
    .map((value) => value.trim())
    .map((value) => (condition.op === "at" || condition.op === "not_at" ? value.replace(/^@/, "").toLowerCase() : value))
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
 * outside acme.example, about pricing, quote or demo".
 */
export function describePlugin(trigger: { event: PluginEvent; conditions: readonly PluginCondition[] }, handle: string | null): string {
  const where = handle ?? "a removed account";
  const conditions = trigger.conditions;
  const of = (field: ConditionField) => conditions.filter((condition) => condition.field === field);
  if (!isKnownEvent(trigger.event)) return `An event no longer offered at ${where}`;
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

/** W154's facts: "Email to sales@", "Replies to hello@". */
export function triggerFact(trigger: PluginTrigger): string {
  const handle = trigger.account?.handle ?? null;
  if (isKnownEvent(trigger.event)) return `${trigger.event === "email.reply" ? "Replies" : "Email"} to ${handle ? shortHandle(handle) : "a removed account"}`;
  return `An event no longer offered at ${handle ?? "a removed account"}`;
}

/** "Next email or reply": what the routine waits for, after its schedules. Events no longer offered never come. */
export function listeningLine(triggers: readonly Trigger[]): string | null {
  const plugins = triggers.filter((trigger): trigger is PluginTrigger => trigger.kind === "plugin" && isKnownEvent(trigger.event));
  if (!plugins.length) return null;
  const words = [...new Set(plugins.map((trigger) => nounOf(trigger.event)[0].toLowerCase()))];
  return `Next ${list(words)}`;
}

/** A person's address or name, short: "Riley Hayes <riley@globex.example>" → riley@globex.example. */
export function addressOf(person: string | null): string | null {
  if (!person) return null;
  const angled = /<([^>]+)>/.exec(person);
  return angled ? angled[1]! : person;
}

/** One event as a firing's row says it: "Email from riley@globex.example", "Email at sales@acme.example". */
export function eventLine(event: FiringPluginEvent): { text: string; subject: string | null } {
  const noun = nounOf(event.event)[0];
  if (event.item) {
    const from = addressOf(event.item.from);
    return { text: `${noun}${from ? ` from ${from}` : ""}`, subject: event.item.subject };
  }
  return { text: `${noun} at ${event.account.handle}`, subject: null };
}

/** The runs table's "Fired by": "Email · riley@globex", "2 emails · a minute apart". */
export function firedByLine(firing: Pick<Firing, "plugin" | "summary">): string {
  const plugin = firing.plugin;
  if (!plugin?.events.length) return firing.summary;
  if (plugin.total > 1) {
    const kinds = new Set(plugin.events.map((event) => event.event));
    const noun = kinds.size === 1 ? nounOf(plugin.events[0]!.event)[1] : "events";
    const times = plugin.events.map((event) => Date.parse(event.at)).filter(Number.isFinite);
    const span = times.length > 1 ? Math.max(...times) - Math.min(...times) : 0;
    return `${plugin.total} ${noun} · ${span <= 90_000 ? "a minute apart" : "a few minutes apart"}`;
  }
  const event = plugin.events[0]!;
  const noun = nounOf(event.event)[0];
  const from = addressOf(event.item?.from ?? null);
  return from ? `${noun} · ${from.replace(/\.[a-z]+$/i, "")}` : `${noun} · ${shortHandle(event.account.handle)}`;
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

const ARRIVED: Record<PluginEvent, string> = {
  "email.received": "An email arrived at",
  "email.reply": "A reply arrived at",
};

/** W155's "An email arrived at sales@acme.example". */
export function startedByTitle(event: Pick<FiringPluginEvent, "event" | "account" | "item" | "matched">): string {
  return `${ARRIVED[event.event as PluginEvent] ?? "An event at"} ${event.account.handle}`;
}

/** W155's hidden line for a reader who couldn't use the account: "an email at sales@acme.example". */
export function startedByShort(event: string, handle: string): string {
  const noun = nounOf(event)[0].toLowerCase();
  return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun} at ${handle}`;
}

/** Where the person opens the item themselves: "Open in Email (IMAP)". */
export function openInLabel(providerName: string): string {
  return `Open in ${providerName}`;
}
