/*
 * Custom plugins' words and rules, plain for the tests: what kind of tool each is, the rule agents meet and
 * how a pick is saved, what changed about the rules, and what stands in the way of using the plugin.
 */
import { canPick, effectiveRule, RULES, type HeldRule } from "@otterflo/ui/lib/rule-words";
import type { Rule, RuleChangeLine } from "../types";
import type { McpConnection, McpServer, McpServerPage, McpServerTool, McpSharing, McpTool, McpToolAnnotations } from "./types";

/** What a tool does, from the server's hints: reads, changes, or deletes. */
export type ToolKind = "reads" | "changes" | "deletes";

export function toolKind(annotations: McpToolAnnotations | null | undefined): ToolKind {
  if (annotations?.readOnlyHint) return "reads";
  if (annotations?.destructiveHint) return "deletes";
  return "changes";
}

const KIND_LABEL: Record<ToolKind, string> = { reads: "Reads", changes: "Changes", deletes: "Deletes" };

/** Whether a tool waits for an owner or admin, blocked until one has looked. */
export function isPending(tool: Pick<McpTool, "state">): boolean {
  return tool.state === "pending_new" || tool.state === "pending_changed" || tool.state === "suspicious";
}

/** The rule a tool has while nobody set one: a read goes ahead, a delete asks first, and any other change asks in the modes where changes ask. */
export function startingRule(tool: Pick<McpTool, "annotations" | "state">): Rule {
  if (isPending(tool)) return "off";
  const kind = toolKind(tool.annotations);
  return kind === "reads" ? "allowed" : kind === "deletes" ? "ask" : "needs_approval";
}

/** What a reviewer's choice starts on: the rule it would have were it reviewed. A suspicious one stays blocked. */
export function reviewStartRule(tool: Pick<McpTool, "annotations" | "state">): Rule {
  if (tool.state === "suspicious") return "off";
  return startingRule({ annotations: tool.annotations, state: "active" });
}

/** A tool with a rule, as far as it is known: Check server's have none yet. */
type Ruled = Pick<McpTool, "annotations" | "state"> & Partial<Pick<McpServerTool, "rule" | "ruleSet" | "policy">>;

/** The server says "allowed" also for a changing tool that nobody set a rule for. That one asks in the modes where changes ask. */
const followsMode = (tool: Ruled) => toolKind(tool.annotations) === "changes" && !tool.ruleSet;

/** The tool's own rule as agents meet it, before the workspace's. */
export function shownRule(tool: Ruled): Rule {
  if (isPending(tool)) return "off";
  const rule = tool.rule ?? startingRule(tool);
  return rule === "allowed" && followsMode(tool) ? "needs_approval" : rule;
}

/** The workspace's lock or floor on it. While a tool waits for its review it is blocked, whatever they say. */
export function heldOf(tool: Ruled): HeldRule | null {
  if (!tool.policy || isPending(tool)) return null;
  return tool.policy.kind === "lock" && tool.policy.rule === "allowed" && followsMode(tool) ? { kind: "lock", rule: "needs_approval" } : tool.policy;
}

/** Whether a tool left blocked in its review goes on waiting: once reviewed it would have the rule the workspace locks, which lets agents use it. */
export const staysWaiting = (tool: Ruled, rule: Rule): boolean => rule === "off" && tool.policy?.kind === "lock" && tool.policy.rule !== "off";

/** The workspace's lock or floor as it counts for a tool once the rule picked for it is saved. */
export const reviewHeld = (tool: Ruled, rule: Rule): HeldRule | null => (staysWaiting(tool, rule) ? null : (tool.policy ?? null));

/** "Always allow" on a changing tool is kept only by a review, which not everyone who sets its rules may do. */
export function takesOf(tool: Ruled, canReview: boolean): readonly Rule[] {
  if (isPending(tool) && !canReview) return ["off"];
  return canReview || toolKind(tool.annotations) !== "changes" || shownRule(tool) === "allowed" ? RULES : RULES.filter((rule) => rule !== "allowed");
}

/** Picked rules, by how each is saved: as a review where the tool waits for one or only a review keeps it. */
export function savesOf(picks: Readonly<Record<string, Rule>>, tools: readonly McpServerTool[]): { set: Record<string, Rule>; review: Record<string, Rule> } {
  const saves: { set: Record<string, Rule>; review: Record<string, Rule> } = { set: {}, review: {} };
  for (const [name, rule] of Object.entries(picks)) {
    const tool = tools.find((each) => each.name === name);
    if (!tool) continue;
    const reviews = isPending(tool) || (rule === "allowed" && toolKind(tool.annotations) === "changes");
    saves[reviews ? "review" : "set"][name] = rule;
  }
  return saves;
}

/** What waits, or what stands out about a tool that doesn't say it by itself. */
export function toolTag(tool: Pick<McpTool, "annotations" | "state">): { label: string; tone: "blue" | "red" | "gray" } | null {
  if (tool.state === "suspicious") return { label: "Suspicious", tone: "red" };
  if (tool.state === "pending_new") return { label: "New", tone: "blue" };
  if (tool.state === "pending_changed") return { label: "Changed", tone: "blue" };
  return toolKind(tool.annotations) === "deletes" ? { label: KIND_LABEL.deletes, tone: "gray" } : null;
}

/** The line under a tool's name: what it says it does, or why it waits. */
export function toolLine(tool: Pick<McpTool, "state" | "description" | "reason">): string {
  const description = tool.description?.trim() ?? "";
  const reason = tool.reason?.trim();
  if (tool.state === "suspicious") return `${reason || "Its description reads like instructions to an agent."} Blocked until someone allows it.`;
  if (tool.state === "pending_changed") return reason ? reason.replace(/^./, (first) => first.toUpperCase()) : description || "Its description or inputs changed.";
  return description;
}

/** Its tools under "Reads" and "Changes", in the server's order. */
export function toolsByKind<Of extends Pick<McpTool, "annotations">>(tools: readonly Of[]): { title: "Reads" | "Changes"; tools: Of[] }[] {
  const reads = tools.filter((tool) => toolKind(tool.annotations) === "reads");
  const changes = tools.filter((tool) => toolKind(tool.annotations) !== "reads");
  return [
    { title: "Reads" as const, tools: reads },
    { title: "Changes" as const, tools: changes },
  ].filter((part) => part.tools.length > 0);
}

// What changed ----------------------------------------------------------------------------------

/**
 * The lines of its rules' History. They too say "allowed" for a changing tool without a rule of its own, so
 * only the newest "allowed" of one that has a rule is surely "Always allow".
 */
export function serverLines(lines: readonly RuleChangeLine[], tools: readonly McpServerTool[]): RuleChangeLine[] {
  return lines.flatMap((line) => {
    const tool = tools.find((each) => each.name === line.api);
    if (!tool || toolKind(tool.annotations) !== "changes") return [line];
    const isNewest = !lines.some((other) => other.api === line.api && Date.parse(other.at) > Date.parse(line.at));
    const from = line.from === "allowed" ? "needs_approval" : line.from;
    const to = line.to === "allowed" && !(isNewest && tool.ruleSet) ? "needs_approval" : line.to;
    return from === to ? [] : [{ ...line, from, to }];
  });
}

/** The picks that put a save back as it was. Null where that can't be: a rule is another one by now, or the workspace decides it. */
export function undoTools(lines: readonly RuleChangeLine[], tools: readonly McpServerTool[], canReview: boolean): Record<string, Rule> | null {
  const back: Record<string, Rule> = {};
  for (const line of lines) {
    const tool = tools.find((each) => each.name === line.api);
    if (!tool || line.policy || isPending(tool)) return null;
    const held = heldOf(tool);
    if (effectiveRule(shownRule(tool), held) !== line.to || !canPick(line.from, held) || !takesOf(tool, canReview).includes(line.from)) return null;
    back[tool.name] = line.from;
  }
  return lines.length ? back : null;
}

// Sharing ---------------------------------------------------------------------------------------

export const SHARING_CHOICES: ReadonlyArray<{ value: McpSharing; title: string; line: string }> = [
  { value: "shared", title: "Shared with the team", line: "You sign in once, and the team folders you pick use your sign-in." },
  { value: "each_person", title: "Each person signs in", line: "Agents use the sign-in of whoever they work for. People sign in when first asked." },
  { value: "only_me", title: "Only me", line: "Only agents that work for you use it." },
];

export function sharingWords(sharing: McpSharing): string {
  return sharing === "shared" ? "shared with the team" : sharing === "each_person" ? "each person signs in" : "only you";
}

// The URL ---------------------------------------------------------------------------------------

/**
 * Whether the Server URL can be checked: http(s), a host, no spaces. The API refuses private and
 * internal addresses; this only keeps a typo from a round trip.
 */
export function urlProblem(value: string): string | null {
  const text = value.trim();
  if (!text) return "Enter the server’s URL.";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "That isn’t a URL. It starts with https://";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "The URL starts with https://";
  if (!url.hostname) return "That URL has no host.";
  return null;
}

/** A name from a URL, for when the server gives none: `mcp.acmecrm.example` → "Acmecrm". */
export function nameFromUrl(value: string): string {
  try {
    const parts = new URL(value.trim()).hostname.split(".").filter((part) => part && !["mcp", "www", "api"].includes(part));
    const main = parts.length > 1 ? parts[parts.length - 2]! : (parts[0] ?? "");
    return main ? main.charAt(0).toUpperCase() + main.slice(1) : "";
  } catch {
    return "";
  }
}

/** A name a server can have: 1 to 60 characters on one line. */
export function nameProblem(value: string): string | null {
  const text = value.trim();
  if (!text) return "Give it a name.";
  if (text.length > 60) return "60 characters at most.";
  if (/[\r\n]/.test(text)) return "One line.";
  return null;
}

// Its page -------------------------------------------------------------------------------

/** "5 tools". */
export const toolCount = (tools: number): string => `${tools.toLocaleString("en-US")} ${tools === 1 ? "tool" : "tools"}`;

/** "Signed in as sam@acme.example · 5 tools", or without whom. */
export function signedInLine(connection: Pick<McpConnection, "handle"> | null, tools: number): string {
  const count = toolCount(tools);
  return connection?.handle ? `Signed in as ${connection.handle} · ${count}` : `Signed in · ${count}`;
}

/** "Fernway and Studio", "Fernway, Studio and Sales". */
export function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** How many people signed in, for the page's Details: "4 of 9 in Fernway and Studio". */
export function signedInWords({ server, connections, people }: Pick<McpServerPage, "server" | "connections" | "people">): string | null {
  if (server.auth === "none" || server.sharing !== "each_person") return null;
  const folders = andList((server.usedBy ?? []).map((entry) => entry.name));
  const count = people ? `${connections} of ${people}` : `${connections} signed in`;
  return folders ? `${count} in ${folders}` : count;
}

/** A tool's "when it changed", as the banner says it: "today", "yesterday", "on Dec 18". */
export function whenWords(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const day = (date: Date) => Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000);
  const days = day(now) - day(then);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/**
 * What is said while tools wait: "Acme CRM changed its tools yesterday", "1 new and 1 changed. They stay
 * blocked until an owner or admin looks; the other 4 keep working." Null when none wait.
 */
export function changeBanner(name: string, tools: readonly McpServerTool[], now = new Date()): { title: string; line: string; count: number } | null {
  const waiting = tools.filter(isPending);
  if (waiting.length === 0) return null;
  const fresh = waiting.filter((tool) => tool.state === "pending_new").length;
  const changed = waiting.filter((tool) => tool.state === "pending_changed").length;
  const flagged = waiting.filter((tool) => tool.state === "suspicious").length;
  const parts = [fresh ? `${fresh} new` : null, changed ? `${changed} changed` : null, flagged ? `${flagged} that ${flagged === 1 ? "reads" : "read"} like instructions to agents` : null].filter(Boolean) as string[];
  const newest = waiting.map((tool) => tool.changedAt ?? tool.firstSeenAt).sort().at(-1);
  const when = whenWords(newest, now);
  const others = tools.length - waiting.length;
  const pronoun = waiting.length === 1 ? "It stays" : "They stay";
  return {
    title: `${name} changed its tools${when ? ` ${when}` : ""}`,
    line: `${andList(parts).replace(/^./, (first) => first.toUpperCase())}. ${pronoun} blocked until an owner or admin looks${others > 0 ? `; the other ${others} keep${others === 1 ? "s" : ""} working` : ""}.`,
    count: waiting.length,
  };
}

/** A custom server's key, where a provider's id stands for other plugins: `mcp:<id>`. */
export const customKey = (serverId: string) => `mcp:${serverId}`;

/** Whether a server matches what is looked for on the Plugins page. */
export function serverMatches(server: Pick<McpServer, "name" | "url">, query: string): boolean {
  const words = query.trim().toLowerCase();
  return !words || `${server.name} ${server.url}`.toLowerCase().includes(words);
}
