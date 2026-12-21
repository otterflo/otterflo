/*
 * What the Plugins screens say (W120 to W125), as plain functions: the groups and their Connect
 * chips, each row's title, subtitle and rules, "Who can use it", the account page's summary line,
 * its actions, and the words on a write card. contracts/plugins.md has the fields.
 */
import { firstName, plural, timeAgo } from "@/features/chats/format";
import type {
  Account,
  AccountKind,
  CatalogEntry,
  DatabaseDetail,
  GithubDetail,
  Plugin,
  PluginAction,
  PluginApproval,
  PluginCatalog,
  PluginGroup,
  PluginRuleSummary,
  Rule,
  UsedByEntry,
} from "./types";

export type Role = "owner" | "admin" | "member";

/** W120's sections in order, with their titles ("Groups"). */
export const GROUPS: ReadonlyArray<{ id: PluginGroup; title: string }> = [
  { id: "email", title: "Email" },
  { id: "dev_and_chat", title: "Dev and chat" },
  { id: "social", title: "Social" },
  { id: "ads", title: "Ads" },
  { id: "analytics", title: "Analytics" },
  { id: "commerce", title: "Commerce" },
  { id: "files_and_data", title: "Files and data" },
  { id: "more", title: "More" },
];

export function groupTitle(group: PluginGroup): string {
  return GROUPS.find((item) => item.id === group)?.title ?? "More";
}

// What a chip does -------------------------------------------------------------------------------

/**
 * What connecting an entry opens: a sign-in at the provider (W121a) or a pasted key's form, both
 * in the same dialog, the IMAP form (W123), Connect Postgres (W37) or GitHub's section (W113a).
 * Null when this person can't connect it here: not available, or GitHub and databases for members
 * (owners and admins add the workspace's).
 */
export type ConnectAction = "oauth" | "api_key" | "imap" | "postgres" | "github";

export function connectAction(entry: CatalogEntry, role: Role): ConnectAction | null {
  if (!entry.available) return null;
  const admin = role !== "member";
  if (entry.kind === "github") return admin && entry.authMethods.includes("install") ? "github" : null;
  if (entry.kind === "database") return admin && entry.authMethods.includes("credentials") ? "postgres" : null;
  if (entry.provider === "imap" && entry.authMethods.includes("credentials")) return "imap";
  if (entry.authMethods.includes("oauth")) return "oauth";
  // A pasted key, in the same dialog.
  if (entry.authMethods.includes("api_key")) return "api_key";
  return null;
}

/**
 * W132: an app account the server can't connect yet because it isn't linked to Otterflo Cloud
 * (or its plugins service is off, or a plan limit or the cloud being out of reach stops it). Its
 * chip shows gray with a lock (default 3), for everyone who could connect it once it's linked.
 */
export function isLockedEntry(entry: CatalogEntry): boolean {
  if (entry.available || entry.kind !== "account" || entry.via !== "cloud") return false;
  if (!entry.reason || !LOCKED_REASONS.includes(entry.reason)) return false;
  return entry.authMethods.includes("oauth") || entry.authMethods.includes("api_key");
}

const LOCKED_REASONS: ReadonlyArray<NonNullable<CatalogEntry["reason"]>> = ["not_linked", "service_off", "plan_limit", "cloud_unreachable"];

/** Whether the catalog says the server isn't linked: W132's line to link it. */
export function serverNotLinked(catalog: PluginCatalog | undefined): boolean {
  return !!catalog && catalog.cloud.mode === "self_hosted" && catalog.entries.some((entry) => entry.reason === "not_linked");
}

export interface PluginSection {
  group: PluginGroup;
  title: string;
  rows: Plugin[];
  /** The group's Connect chips: what isn't connected yet and this person can connect, or could once the server is linked (`isLockedEntry`). */
  chips: CatalogEntry[];
  /** "Spend changes always ask" in Ads. */
  note: string | null;
}

/**
 * W120: each group with its rows, then its Connect chips (the catalog's entries of that group
 * not connected yet). Groups with neither are left out; their order is the contract's.
 */
export function pluginSections(plugins: readonly Plugin[], catalog: PluginCatalog | undefined, role: Role): PluginSection[] {
  const entries = catalog?.entries ?? [];
  return GROUPS.flatMap(({ id, title }) => {
    const rows = plugins.filter((plugin) => (GROUPS.some((group) => group.id === plugin.group) ? plugin.group : "more") === id);
    const chips = entries.filter((entry) => entry.group === id && entry.connected === 0 && (connectAction(entry, role) !== null || isLockedEntry(entry)));
    if (rows.length === 0 && chips.length === 0) return [];
    return [{ group: id, title, rows, chips, note: id === "ads" ? "Spend changes always ask" : null }];
  });
}

/** The entries the Add plugin menu offers: everything this person can connect, connected or not. */
export function addableEntries(catalog: PluginCatalog | undefined, role: Role): Array<{ title: string; entries: CatalogEntry[] }> {
  const entries = (catalog?.entries ?? []).filter((entry) => connectAction(entry, role) !== null);
  return GROUPS.flatMap(({ id, title }) => {
    const inGroup = entries.filter((entry) => entry.group === id);
    return inGroup.length ? [{ title, entries: inGroup }] : [];
  });
}

// Rows (W120) ------------------------------------------------------------------------------------

/** "Email  2 connected", or "None yet". */
export function groupCount(rows: number): string {
  return rows === 0 ? "None yet" : `${rows} connected`;
}

const KIND_WORDS: Partial<Record<AccountKind, string>> = { page: "page", channel: "channel", server: "server", store: "store", workspace: "workspace" };

/** "Notion workspace", "Email (IMAP)": the provider, and what kind of account when it says more. */
export function providerLine(providerName: string, accountKind: AccountKind | null | undefined): string {
  const word = accountKind ? KIND_WORDS[accountKind] : undefined;
  return word ? `${providerName} ${word}` : providerName;
}

/** "Support and Sales", "Support, Sales and Finance", "Support, Sales and 3 more". */
export function teamList(names: readonly string[]): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length <= 3) return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
  return `${unique.slice(0, 2).join(", ")} and ${unique.length - 2} more`;
}

/** "Support and Sales can use it", or "Nobody can use it yet" for a workspace account with no entry. */
export function usedByLine(usedBy: readonly UsedByEntry[] | null | undefined): string {
  if (!usedBy || usedBy.length === 0) return "Nobody can use it yet";
  return `${teamList(usedBy.map((entry) => entry.name))} can use it`;
}

/** An entry's second line on W122: "Every folder", "Only the Leads folder". */
export function folderLine(entry: Pick<UsedByEntry, "folder">): string {
  if (!entry.folder) return "Every folder";
  const name = entry.folder.split("/").filter(Boolean).pop() ?? entry.folder;
  return `Only the ${name} folder`;
}

/** A folder path in words: `/Sales/Leads` → "Sales › Leads". */
export function pathLabel(path: string): string {
  return path.split("/").filter(Boolean).join(" › ");
}

/** Two connections can share a provider. Lead with the same name as the folder tree. */
export function rowTitle(plugin: Pick<Plugin, "name" | "providerName">): string {
  return plugin.name || plugin.providerName;
}

/**
 * The row's gray line: "Email (IMAP) · only runs for Alex", "Notion workspace · Marketing can use it",
 * "GitHub · 4 repos, 3 in Files" ("GitHub · 3 repos in Files" in the list, which doesn't ask GitHub),
 * "Postgres · Read-only · in Customer data · through Alex's Mac".
 */
export function rowSubtitle(plugin: Plugin): string {
  if (plugin.kind === "github") {
    const detail = plugin.detail as GithubDetail | null;
    if (!detail) return plugin.providerName;
    // The list doesn't ask GitHub how many repos the App sees (`repos: null`): only what is in Files.
    if (detail.repos === null) return `${plugin.providerName} · ${plural(detail.mounted, "repo", "repos")} in Files`;
    return `${plugin.providerName} · ${plural(detail.repos, "repo", "repos")}, ${detail.mounted} in Files`;
  }
  if (plugin.kind === "database") {
    const detail = plugin.detail as DatabaseDetail | null;
    const place = plugin.usedBy?.[0] ? `in ${plugin.usedBy[0].folder ? pathLabel(plugin.usedBy[0].folder) : plugin.usedBy[0].name}` : null;
    return [plugin.providerName, ruleSummary(plugin.rules), place, detail?.runner ? `through ${detail.runner.name}` : null].filter(Boolean).join(" · ");
  }
  const kind = (plugin.detail as { accountKind?: AccountKind | null } | null)?.accountKind ?? null;
  // Under the account's own name: its provider and the account there.
  const lead = [providerLine(plugin.providerName, kind), plugin.handle && plugin.handle !== plugin.name ? plugin.handle : null].filter(Boolean).join(" · ");
  if (plugin.owner.kind === "person") return `${lead} · only runs for ${firstName(plugin.owner.name)}`;
  return `${lead} · ${usedByLine(plugin.usedBy)}`;
}

/** "Runs", "Needs approval", "Asks first", "Off": a rule's chip. */
export function ruleLabel(rule: Rule): string {
  return rule === "allowed" ? "Runs" : rule === "needs_approval" ? "Needs approval" : rule === "ask" ? "Asks first" : "Off";
}

/** A rule's line under it in a rule menu: what it does in each mode. */
export function ruleHint(rule: Rule): string {
  return rule === "allowed"
    ? "Agents use it without asking"
    : rule === "needs_approval"
      ? "Asks before each use, except in Auto mode"
      : rule === "ask"
        ? "Asks before each use, even in Auto mode"
        : "Agents can’t use it";
}

/** "run", "asks", "off" after a subject: "Reads run · sending asks". */
function ruleVerb(rule: Rule, plural = false): string {
  return rule === "allowed" ? (plural ? "run" : "runs") : rule === "needs_approval" ? (plural ? "need approval" : "needs approval") : rule === "ask" ? (plural ? "ask" : "asks") : "off";
}

/** W120's right column: "Reads run · sending asks", or "Read-only". */
export function ruleSummary(rules: PluginRuleSummary | null | undefined): string {
  if (!rules) return "";
  if (rules.readOnly) return rules.reads === "off" ? "Off" : "Read-only";
  const reads = `Reads ${ruleVerb(rules.reads, true)}`;
  return rules.changes ? `${reads} · ${rules.changes.label} ${ruleVerb(rules.changes.rule)}` : reads;
}

/** A row that isn't working says so in place of its rules. */
export function statusNote(plugin: Pick<Plugin, "kind" | "status">): { text: string; tone: "warning" | "muted" } | null {
  switch (plugin.status) {
    case "needs_reconnect":
      return { text: "Needs reconnecting", tone: "warning" };
    case "disconnected":
      return { text: "Disconnected", tone: "muted" };
    case "paused":
      return { text: "Paused · not allowed here", tone: "muted" };
    case "suspended":
      return { text: "Suspended on GitHub", tone: "warning" };
    case "untested":
      return { text: "Not tested yet", tone: "muted" };
    case "warning":
      return { text: "Ready, with a warning", tone: "warning" };
    case "refused":
      return { text: "Test failed", tone: "warning" };
    case "unreachable":
      return { text: "Can't reach it", tone: "warning" };
    default:
      return null;
  }
}

/**
 * Why an account can't be reconnected now, in a short line; null when it can. Its provider must be
 * in the catalog, available, with a sign-in: an account whose provider went from the connect
 * service (`needs_reconnect` with `engine_changed`) waits until the provider is back. Null while
 * the catalog hasn't loaded, so the button never flickers away.
 */
export function reconnectBlock(account: Pick<Account, "provider" | "providerName">, catalog: PluginCatalog | undefined): string | null {
  if (!catalog) return null;
  const entry = catalog.entries.find((candidate) => candidate.kind === "account" && candidate.provider === account.provider);
  if (entry?.available && entry.authMethods.includes("oauth")) return null;
  if (entry?.available) return `${account.providerName} connects with a key: disconnect it, then connect it again.`;
  return `${account.providerName} isn’t available to connect right now.`;
}

/** Whether the viewer can open a row: everyone but someone else's own account (its row only). */
export function canOpen(plugin: Pick<Plugin, "owner">, viewerId: string): boolean {
  return plugin.owner.kind === "workspace" || plugin.owner.userId === viewerId;
}

// The account page (W122) -----------------------------------------------------------------------

/** "Notion workspace · Acme's · added by Dana Brooks on Nov 20". */
export function accountByline(account: Account, workspaceName: string, viewerId: string): string {
  const owner = account.owner.kind === "workspace" ? `${workspaceName}’s` : account.owner.userId === viewerId ? "yours" : `${firstName(account.owner.name)}’s`;
  const added = account.createdBy
    ? `added by ${account.createdBy.name} on ${new Date(account.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
    : null;
  return [providerLine(account.providerName, account.accountKind), owner, added].filter(Boolean).join(" · ");
}

/** The strip under W122's header: reads, the headline change, who uses it, when it was last used. */
export function accountFacts(account: Account, viewerId: string, now = new Date()): Array<{ key: "reads" | "changes" | "people" | "used"; text: string }> {
  const facts: Array<{ key: "reads" | "changes" | "people" | "used"; text: string }> = [];
  const reads = account.abilities.find((ability) => ability.id === "read")?.rule ?? account.rules?.reads ?? "allowed";
  facts.push({ key: "reads", text: reads === "allowed" ? "Reads run on their own" : reads === "ask" ? "Reads ask a person" : "Reads are off" });
  const headline = account.rules?.changes;
  if (headline) {
    const rule = account.abilities.find((ability) => ability.id === headline.ability)?.rule ?? headline.rule;
    const subject = headline.label.charAt(0).toUpperCase() + headline.label.slice(1);
    facts.push({ key: "changes", text: rule === "allowed" ? `${subject} runs on its own` : rule === "ask" ? `${subject} asks a person` : `${subject} is off` });
  }
  if (account.owner.kind === "person") {
    facts.push({ key: "people", text: account.owner.userId === viewerId ? "Only runs for you" : `Only runs for ${firstName(account.owner.name)}` });
  } else {
    const teams = new Set((account.usedBy ?? []).map((entry) => entry.teamId)).size;
    facts.push({ key: "people", text: teams === 0 ? "No team uses it yet" : `${plural(teams, "team", "teams")} use${teams === 1 ? "s" : ""} it` });
  }
  const used = account.lastUsedAt ? timeAgo(account.lastUsedAt, now) : null;
  facts.push({ key: "used", text: used ? `Last used ${used === "Now" ? "just now" : used.charAt(0).toLowerCase() + used.slice(1)}` : "Not used yet" });
  return facts;
}

/** "Marketing and Development can't see it." */
export function cantSeeLine(cantSee: Account["cantSee"]): string | null {
  return cantSee && cantSee.length ? `${teamList(cantSee.map((team) => team.name))} can’t see it.` : null;
}

/** Disconnect's gray line: what happens, with how many routines pause (default 8). */
export function disconnectLine(account: Pick<Account, "routinesUsing">): string {
  const routines = account.routinesUsing.length;
  return routines === 0 ? "Agents stop using it now." : `Agents stop using it now. ${plural(routines, "routine that needs it", "routines that need it")} will pause.`;
}

/** An action's outcome chip: "Sam Taylor said yes", "Ran", "Waiting for you", "Dana Brooks said no". */
export function actionOutcome(action: Pick<PluginAction, "outcome" | "decidedBy" | "waitingFor">, viewerId: string): { text: string; tone: "success" | "muted" | "agent" | "destructive" } {
  switch (action.outcome) {
    case "ran":
      return { text: "Ran", tone: "muted" };
    case "allowed":
      return { text: action.decidedBy ? `${action.decidedBy.name} said yes` : "Allowed", tone: "success" };
    case "waiting":
      return {
        text: !action.waitingFor || action.waitingFor.userId === viewerId ? "Waiting for you" : `Waiting for ${firstName(action.waitingFor.name)}`,
        tone: "agent",
      };
    case "denied":
      return { text: action.decidedBy ? `${action.decidedBy.name} said no` : "Denied", tone: "destructive" };
    case "expired":
      return { text: "Nobody answered", tone: "muted" };
    case "failed":
      return { text: "Failed", tone: "destructive" };
    case "refused":
      return { text: "Off · didn’t run", tone: "muted" };
    default:
      return { text: "Canceled", tone: "muted" };
  }
}

/** "Claude Code for Sam · task SUP-41", "Routine · Sort the support inbox", "Claude Code for Dana · Sales › Leads". */
export function actionPlace(action: Pick<PluginAction, "agent" | "person" | "where">): string {
  const where = action.where;
  if (where?.kind === "routine") return `Routine · ${where.name}`;
  const who = `${action.agent.name} for ${firstName(action.person.name)}`;
  if (!where) return who;
  if (where.kind === "task") return `${who} · task ${where.taskId}`;
  if (where.kind === "chat") return `${who} · chat`;
  return `${who} · ${pathLabel(where.path)}`;
}

// Write cards (W125) ----------------------------------------------------------------------------

/** Every address on an email card, once each. */
export function recipients(plugin: PluginApproval): string[] {
  const preview = plugin.preview;
  if (preview.kind !== "email") return [];
  return [...new Set([...preview.to, ...preview.cc, ...preview.bcc])];
}

/**
 * The card's main button: "Send to 3", "Send", "Post now", "Save 3 drafts", otherwise "Allow".
 * `count` and `people` are what is left after the person took addresses out.
 */
export function sendLabel(plugin: PluginApproval, count = plugin.items, people = recipients(plugin).length): string {
  const preview = plugin.preview;
  if (preview.kind === "email") {
    if (plugin.ability.id === "draft") return count > 1 ? `Save ${count} drafts` : "Save the draft";
    return people > 1 ? `Send to ${people}` : "Send";
  }
  if (preview.kind === "post") return "Post now";
  if (preview.kind === "message") return "Send";
  return "Allow";
}

/** The edit button: "Edit the draft", "Edit the post", "Edit the message"; null when it can't be edited here. */
export function editLabel(plugin: PluginApproval): string | null {
  if (!plugin.editable) return null;
  if (plugin.preview.kind === "email") return "Edit the draft";
  if (plugin.preview.kind === "post") return "Edit the post";
  if (plugin.preview.kind === "message") return "Edit the message";
  return null;
}

/**
 * "Acme support inbox · hello@acme.example": the account a card writes through, by its own name.
 * A card made before names came in has no handle: "Email (IMAP) · hello@acme.example".
 */
export function cardAccount(plugin: PluginApproval): string {
  const { name, handle, providerName } = plugin.account;
  if (!handle) return `${providerName} · ${name}`;
  return handle.toLowerCase() === name.toLowerCase() ? `${providerName} · ${name}` : `${name} · ${handle}`;
}

// Edits before sending (contracts/plugins.md, "Answers") ----------------------------------------

type Input = Record<string, unknown>;

function getPath(input: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as Input)[key] : undefined), input);
}

function setPath(input: Input, path: string, value: unknown): Input {
  const [head, ...rest] = path.split(".");
  if (!head) return input;
  if (rest.length === 0) return { ...input, [head]: value };
  const inner = input[head] && typeof input[head] === "object" ? (input[head] as Input) : {};
  return { ...input, [head]: setPath(inner, rest.join("."), value) };
}

/**
 * The calls a card covers, in order. The card's `input` is the call's input, or the batch's: read
 * as `run_plugin_api`'s own (`{ api, input }` or `{ api, inputs }`) when it has that shape, else as
 * the one call's input itself.
 */
export function cardCalls(input: Record<string, unknown>, items: number): Input[] {
  const batch = Array.isArray(input.inputs) ? (input.inputs as unknown[]) : null;
  if (batch && (items > 1 || batch.length > 0)) return batch.map((item) => (item && typeof item === "object" ? (item as Input) : {}));
  if (input.input && typeof input.input === "object" && !Array.isArray(input.input)) return [input.input as Input];
  return [input];
}

/**
 * A batch's body for one more person, after the first one's was edited: where the first and this
 * one differed (the name in "Hi Riley,"), the edited text gets this one's part back. When the
 * edit removed the first one's part, the edited text goes as it is.
 */
export function personalize(edited: string, first: string, other: string): string {
  if (first === other) return edited;
  let start = 0;
  while (start < first.length && start < other.length && first[start] === other[start]) start += 1;
  let end = 0;
  while (end < first.length - start && end < other.length - start && first[first.length - 1 - end] === other[other.length - 1 - end]) end += 1;
  // Grow the difference to whole words, so "Riley" and "Jamie" swap whole.
  while (start > 0 && /\w/.test(first[start - 1]!)) start -= 1;
  while (end > 0 && /\w/.test(first[first.length - end]!)) end -= 1;
  const mine = first.slice(start, first.length - end);
  const theirs = other.slice(start, other.length - end);
  if (!mine) return edited;
  const at = edited.indexOf(mine);
  return at === -1 ? edited : `${edited.slice(0, at)}${theirs}${edited.slice(at + mine.length)}`;
}

export interface CardEdits {
  subject?: string;
  body?: string;
  text?: string;
  /** Addresses taken out. */
  removed?: string[];
}

function addressesOf(value: unknown): string[] {
  if (typeof value === "string") return value.split(",").map((part) => part.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.flatMap((item) => (typeof item === "string" ? [item] : item && typeof item === "object" && typeof (item as Input).email === "string" ? [(item as Input).email as string] : []));
  return [];
}

/**
 * The edited calls for `POST /v1/approvals/:id` `{ decision: "allow_once", inputs }`: one per
 * item, in order, null for one dropped (its only address taken out). The preview's `paths` say
 * where each field is in a call; a field with no path isn't changed.
 */
export function editedInputs(plugin: PluginApproval, input: Record<string, unknown>, edits: CardEdits): Array<Input | null> {
  const paths = plugin.preview.paths ?? {};
  const calls = cardCalls(input, plugin.items);
  const removed = new Set((edits.removed ?? []).map((address) => address.toLowerCase()));
  const firstBody = paths.body ? String(getPath(calls[0], paths.body) ?? "") : "";
  return calls.map((call) => {
    let next: Input = { ...call };
    if (edits.subject !== undefined && paths.subject) next = setPath(next, paths.subject, edits.subject);
    if (edits.body !== undefined && paths.body) {
      const own = String(getPath(call, paths.body) ?? "");
      next = setPath(next, paths.body, personalize(edits.body, firstBody, own));
    }
    if (edits.text !== undefined && paths.text) next = setPath(next, paths.text, edits.text);
    if (removed.size) {
      for (const field of ["to", "cc", "bcc"] as const) {
        const path = paths[field];
        if (!path) continue;
        const value = getPath(next, path);
        const kept = addressesOf(value).filter((address) => !removed.has(address.toLowerCase()));
        if (addressesOf(value).length === kept.length) continue;
        if (field === "to" && kept.length === 0) return null;
        next = setPath(next, path, typeof value === "string" ? kept.join(", ") : Array.isArray(value) ? (value as unknown[]).filter((item) => !removed.has((typeof item === "string" ? item : String((item as Input)?.email ?? "")).toLowerCase())) : value);
      }
    }
    return next;
  });
}

/** Whether the edits change anything the card would send. */
export function hasEdits(plugin: PluginApproval, edits: CardEdits): boolean {
  const preview = plugin.preview;
  if (edits.removed?.length) return true;
  if (preview.kind === "email") return (edits.subject !== undefined && edits.subject !== preview.subject) || (edits.body !== undefined && edits.body !== preview.body);
  if (preview.kind === "post" || preview.kind === "message") return edits.text !== undefined && edits.text !== preview.text;
  return false;
}
