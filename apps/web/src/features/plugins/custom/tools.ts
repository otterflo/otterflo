/*
 * Custom plugins' words and rules (P21, P21b, P22), plain for the tests: what kind of tool each is,
 * the rule it starts with, the line a server's page shows under its name, the "changed its tools"
 * banner, and a server as the side panel's strips draw it.
 */
import type { Rule } from "../types";
import type { StripPlugin } from "../panel-groups";
import type { McpConnection, McpServer, McpServerListItem, McpServerPage, McpServerTool, McpSharing, McpTool, McpToolAnnotations } from "./types";

/** What a tool does, from the server's hints: reads, changes, or deletes. */
export type ToolKind = "reads" | "changes" | "deletes";

export function toolKind(annotations: McpToolAnnotations | null | undefined): ToolKind {
  if (annotations?.readOnlyHint) return "reads";
  if (annotations?.destructiveHint) return "deletes";
  return "changes";
}

const KIND_LABEL: Record<ToolKind, string> = { reads: "Reads", changes: "Changes", deletes: "Deletes" };

/** Whether a tool waits for an owner or admin (Off until reviewed). */
export function isPending(tool: Pick<McpTool, "state">): boolean {
  return tool.state === "pending_new" || tool.state === "pending_changed" || tool.state === "suspicious";
}

/**
 * The rule a tool starts with (contract, "Starting rules"): reads run; deletes ask first; any other
 * change runs (auto by default); a tool waiting for a review, or a suspicious one, is Off.
 */
export function startingRule(tool: Pick<McpTool, "annotations" | "state">): Rule {
  if (isPending(tool)) return "off";
  const kind = toolKind(tool.annotations);
  return kind === "deletes" ? "ask" : "allowed";
}

/** What a reviewer's choice starts on: the rule the tool would start with were it reviewed (suspicious ones stay Off). */
export function reviewStartRule(tool: Pick<McpTool, "annotations" | "state">): Rule {
  if (tool.state === "suspicious") return "off";
  return startingRule({ annotations: tool.annotations, state: "active" });
}

/**
 * The label at a row's right: New (blue) and Changed (amber) while waiting, else the tool's kind.
 * A suspicious tool keeps its kind; its row goes amber and says why.
 */
export function toolLabel(tool: Pick<McpTool, "annotations" | "state">): { text: string; tone: "muted" | "primary" | "warning" } {
  if (tool.state === "pending_new") return { text: "New", tone: "primary" };
  if (tool.state === "pending_changed") return { text: "Changed", tone: "warning" };
  return { text: KIND_LABEL[toolKind(tool.annotations)], tone: "muted" };
}

/** Whether the row is amber: a changed tool, or one whose description reads like instructions to an agent. */
export function isWarningRow(tool: Pick<McpTool, "state">): boolean {
  return tool.state === "suspicious" || tool.state === "pending_changed";
}

/** The line under a tool's name: its description, or why it waits. */
export function toolLine(tool: Pick<McpTool, "state" | "description" | "reason">): string {
  const description = tool.description?.trim() ?? "";
  if (tool.state === "suspicious") {
    return `${tool.reason?.trim() || "Its description reads like instructions to an agent."} Off until you’ve read it.`;
  }
  if (tool.state === "pending_changed") return `Changed: ${tool.reason?.trim() || description || "its description or inputs changed."} Off until reviewed.`;
  if (tool.state === "pending_new") return `New: ${description ? lowerFirst(description.replace(/\.$/, "")) : "a tool it didn’t list before"}. Off until reviewed.`;
  return description;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The rules of the tools Check server found, by name: what Add sends. */
export function startingRules(tools: readonly McpTool[]): Record<string, Rule> {
  return Object.fromEntries(tools.map((tool) => [tool.name, startingRule(tool)]));
}

// Sharing ---------------------------------------------------------------------------------------

export const SHARING_CHOICES: ReadonlyArray<{ value: McpSharing; title: string; line: string }> = [
  { value: "shared", title: "Shared with the team", line: "You sign in once; the folders you pick use your sign-in" },
  { value: "each_person", title: "Each person signs in", line: "Agents use the sign-in of whoever they work for; people connect theirs when first asked" },
  { value: "only_me", title: "Only me", line: "Only agents working for you; share it later from its page" },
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

// A server's page -------------------------------------------------------------------------------

/** "Signed in as sam@acme.example · 5 tools", or without whom. */
export function signedInLine(connection: Pick<McpConnection, "handle"> | null, tools: number): string {
  const count = `${tools.toLocaleString("en-US")} ${tools === 1 ? "tool" : "tools"}`;
  return connection?.handle ? `Signed in as ${connection.handle} · ${count}` : `Signed in · ${count}`;
}

/** "Fernway and Studio", "Fernway, Studio and Sales". */
export function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The status in P22's line: Connected (green), Needs signing in again (amber), Not signed in, or
 * Waiting for approval / Declined.
 */
export function serverStatus(page: Pick<McpServerPage, "server" | "myConnection">): { text: string; tone: "success" | "warning" | "muted" } {
  if (page.server.status === "pending_approval") return { text: "Waiting for an owner or admin", tone: "warning" };
  if (page.server.status === "declined") return { text: "Declined", tone: "muted" };
  if (page.server.auth === "none") return { text: "Connected", tone: "success" };
  if (page.myConnection?.status === "needs_reconnect") return { text: "Needs signing in again", tone: "warning" };
  if (page.myConnection) return { text: "Connected", tone: "success" };
  return { text: page.server.sharing === "shared" ? "Not signed in yet" : "You haven’t signed in", tone: "muted" };
}

/** P22's line after the status: "each person signs in · 4 of 9 in Fernway and Studio · added by Sam Taylor". */
export function serverFacts(page: Pick<McpServerPage, "server" | "connections" | "people">, viewerId: string): string[] {
  const { server } = page;
  const folders = andList((server.usedBy ?? []).map((entry) => entry.name));
  const facts: string[] = [sharingWords(server.sharing)];
  if (server.sharing === "each_person") {
    const signedIn = page.people ? `${page.connections} of ${page.people}` : `${page.connections} signed in`;
    facts.push(folders ? `${signedIn} in ${folders}` : signedIn);
  } else if (server.sharing === "shared" && folders) {
    facts.push(`for ${folders}`);
  }
  if (server.createdBy) facts.push(`added by ${server.createdBy.userId === viewerId ? "you" : server.createdBy.name}`);
  return facts;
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
 * P22's banner, when tools wait: "Acme CRM changed its tools yesterday" / "1 new and 1 changed.
 * They stay off until an owner or admin looks; the other 4 keep working." Null when none wait.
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
    line: `${andList(parts).replace(/^./, (first) => first.toUpperCase())}. ${pronoun} off until an owner or admin looks${others > 0 ? `; the other ${others} keep${others === 1 ? "s" : ""} working` : ""}.`,
    count: waiting.length,
  };
}

/** The words a new chat starts with for a server (Use in a chat): the server by its name, which agents pick it by. */
export function serverChatText(server: Pick<McpServer, "name">): string {
  return `Use ${server.name} to `;
}

// The Plugins page and side panel ----------------------------------------------------------------

/** A custom server's key, as policy and the strips use it: `mcp:<id>`. */
export const customKey = (serverId: string) => `mcp:${serverId}`;

/** Whether a strip's provider is a custom server's key: it draws the generic plug tile. */
export const isCustomKey = (provider: string) => provider.startsWith("mcp:");

/** Servers people use: added and on (not waiting or declined). */
export function liveServers<T extends Pick<McpServer, "status">>(servers: readonly T[]): T[] {
  return servers.filter((server) => server.status === "active");
}

/** A server as a strip draws it: the plug tile, its name, and how it's shared. */
export function serverStrip(server: McpServerListItem): StripPlugin {
  return {
    provider: customKey(server.id),
    providerName: server.name,
    group: "more",
    ...(server.sharing === "each_person" ? { mode: "each_person" as const } : {}),
  };
}

/** A team folder's custom servers: the ones whose folders name it, on. */
export function teamServers(teamId: string, servers: readonly McpServerListItem[]): StripPlugin[] {
  return liveServers(servers)
    .filter((server) => server.sharing !== "only_me" && server.usedBy?.some((entry) => entry.teamId === teamId))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(serverStrip);
}

/** "Shared with everyone": the servers shared with the team, by name. */
export function sharedServers(servers: readonly McpServerListItem[]): StripPlugin[] {
  return liveServers(servers)
    .filter((server) => server.sharing === "shared")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(serverStrip);
}

/** A list row's second line: "5 tools · each person signs in", with what waits. */
export function serverListLine(server: McpServerListItem): string {
  const tools = server.toolCount;
  return [
    typeof tools === "number" ? `${tools.toLocaleString("en-US")} ${tools === 1 ? "tool" : "tools"}` : null,
    sharingWords(server.sharing),
    server.pendingCount ? `${server.pendingCount} to review` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A list row's status: waiting, connected, or not signed in. */
export function serverListStatus(server: McpServerListItem): { text: string; tone: "success" | "warning" | "muted" } {
  if (server.status === "pending_approval") return { text: "Waiting for approval", tone: "warning" };
  if (server.status === "declined") return { text: "Declined", tone: "muted" };
  if (server.pendingCount) return { text: `${server.pendingCount} ${server.pendingCount === 1 ? "tool" : "tools"} to review`, tone: "warning" };
  if (server.auth === "none" || server.connected) return { text: "Connected", tone: "success" };
  return { text: "Not signed in", tone: "muted" };
}

/** Whether a server matches the Plugins page's search. */
export function serverMatches(server: Pick<McpServer, "name" | "url">, query: string): boolean {
  const words = query.trim().toLowerCase();
  return !words || `${server.name} ${server.url}`.toLowerCase().includes(words);
}
