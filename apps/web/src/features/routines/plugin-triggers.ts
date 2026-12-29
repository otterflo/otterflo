import type { ConditionField, ConditionOp, Firing, FiringPluginEvent, PluginCondition, PluginEvent, PluginTrigger } from "./types";

/*
 * Plugin triggers (contracts/routines.md, "Plugin"): the editor's draft, the
 * conditions each kind of event takes, and the words for a trigger, a firing and a run's "Started
 * by". Plain functions, tested on their own. The events are new mail in a mailbox; a routine saved
 * before other providers' events were taken away may still name one, which reads as "an event no
 * longer offered" and never breaks a screen.
 */

/** "Email" / "emails". */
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

/** The event in a few words, after "When": "an email arrives". */
export const EVENT_PHRASES: Record<PluginEvent, string> = {
  "email.received": "an email arrives",
  "email.reply": "a reply arrives",
};

/** The same for any event: "an event no longer offered" for one that's gone. */
export const eventPhrase = (event: string): string => EVENT_PHRASES[event as PluginEvent] ?? "an event no longer offered";

export interface FieldSpec {
  field: ConditionField;
  label: string;
  ops: ReadonlyArray<{ op: ConditionOp; label: string }>;
  /** What its values are, for the input: addresses or domains, words. */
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

/** What an event's conditions can look at, in the order the editor lists them; nothing for an event no longer offered. */
export function fieldsFor(event: string): FieldSpec[] {
  if (!isKnownEvent(event)) return [];
  const order: ConditionField[] = ["from", "to", "subject", "text", "has_file"];
  return order.map((field) => FIELD_SPECS[field]);
}

export const MAX_CONDITIONS = 5;

// The draft -----------------------------------------------------------------------------------

export interface ConditionDraft extends PluginCondition {
  key: string;
  /** Being typed and not a value yet. It counts as one when the routine is saved. */
  typing?: string;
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
  return { ...condition, field, op: after.ops[0]!.op, ...(before.values === after.values ? {} : { values: [], typing: "" }) };
}

/** A new trigger, for what was picked. */
export function newPluginTrigger(account: { id: string; handle: string; provider: string; providerName: string }, event: PluginEvent): PluginTriggerDraft {
  return { key: newKey(), kind: "plugin", accountId: account.id, account: { handle: account.handle, provider: account.provider, providerName: account.providerName }, event, conditions: [] };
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
  };
}

/** What the API takes: conditions without empty ones' keys. */
export function pluginInput(draft: PluginTriggerDraft): { id?: string; kind: "plugin"; accountId: string; event: PluginEvent; conditions: PluginCondition[] } {
  return {
    ...(draft.id ? { id: draft.id } : {}),
    kind: "plugin",
    accountId: draft.accountId,
    event: draft.event,
    conditions: draft.conditions.map((condition) => ({ field: condition.field, op: condition.op, values: condition.field === "has_file" ? [] : withTyped(condition).values })),
  };
}

export function pluginProblem(draft: PluginTriggerDraft): string | null {
  if (!draft.account) return "Its account was removed. Pick another, or remove this trigger.";
  if (!isKnownEvent(draft.event)) return "Otterflo no longer offers this event. Remove this trigger.";
  if (draft.conditions.length > MAX_CONDITIONS) return `At most ${MAX_CONDITIONS} conditions.`;
  const empty = draft.conditions.find((condition) => condition.field !== "has_file" && withTyped(condition).values.length === 0);
  if (empty) return `Give ${FIELD_SPECS[empty.field].label.toLowerCase()} at least one value, or remove that condition.`;
  return null;
}

/** A condition with what was being typed as its last value. */
export const withTyped = (condition: ConditionDraft): ConditionDraft => (condition.typing ? { ...addValues(condition, condition.typing), typing: "" } : condition);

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
 * A plugin trigger in one line: "When an email arrives at sales@ from outside acme.example, about
 * pricing, quote or demo".
 */
export function describePlugin(trigger: { event: PluginEvent; conditions: readonly PluginCondition[] }, handle: string | null): string {
  const where = handle ?? "a removed account";
  const conditions = trigger.conditions;
  const of = (field: ConditionField) => conditions.filter((condition) => condition.field === field);
  if (!isKnownEvent(trigger.event)) return `An event no longer offered at ${where}`;
  const head = `When ${eventPhrase(trigger.event)} at ${shortHandle(where)}`;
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

/** For a list, without the account and the conditions: "When an email arrives". */
export const triggerFact = (trigger: Pick<PluginTrigger, "event">): string =>
  isKnownEvent(trigger.event) ? `When ${eventPhrase(trigger.event)}` : "An event no longer offered";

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

/** Why what happened in an account couldn't start a run: "sales@acme.example has to be connected again". */
export function problemWords(firing: Pick<Firing, "plugin">): string | null {
  const problem = firing.plugin?.problem;
  switch (problem?.code) {
    case "reconnect":
      return `${problem.account} has to be connected again`;
    case "read_off":
      return `reading is off for ${problem.account}`;
    case "not_usable":
      return `it can't use ${problem.account}`;
    case "unreachable":
      return "Otterflo Cloud didn't answer";
    case "unreadable":
      return `it couldn't read ${problem.account}`;
    default:
      return null;
  }
}

const ARRIVED: Record<PluginEvent, string> = {
  "email.received": "An email arrived at",
  "email.reply": "A reply arrived at",
};

/** "An email arrived at sales@acme.example". */
export function startedByTitle(event: Pick<FiringPluginEvent, "event" | "account" | "item" | "matched">): string {
  return `${ARRIVED[event.event as PluginEvent] ?? "An event at"} ${event.account.handle}`;
}

/** For a reader who couldn't use the account: "an email at sales@acme.example". */
export function startedByShort(event: string, handle: string): string {
  const noun = nounOf(event)[0].toLowerCase();
  return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun} at ${handle}`;
}

/** Where the person opens the item themselves: "Open in Email (IMAP)". */
export function openInLabel(providerName: string): string {
  return `Open in ${providerName}`;
}
