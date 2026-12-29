/*
 * Custom plugins: a workspace's own remote MCP servers (governance contract, "3. Custom MCP
 * servers, remote"). Every shape the web reads or sends for them is here, in one file, so it can be
 * lined up with the API's final JSON at once. Optional fields are ones the web copes without.
 */
import type { ChangedRules, Rule, ToolPolicy, UsedByEntry, UsedByInput } from "../types";

/** How a server signs in: not at all, a key sent in a header, or a sign-in at the server (OAuth). */
export type McpAuth = "none" | "key" | "oauth";

/** Who uses it: one sign-in for the folders picked, each person's own, or only the person who added it. */
export type McpSharing = "shared" | "each_person" | "only_me";

/** Waiting for an owner or admin (the workspace allows only approved plugins), on, or declined. */
export type McpServerStatus = "pending_approval" | "active" | "declined";

/**
 * A tool's state: in use; seen for the first time on a server already added (`pending_new`); its
 * name, description, schema or hints changed (`pending_changed`); or its description reads like
 * instructions to an agent (`suspicious`). Anything but `active` is blocked until an owner or admin
 * reviews it.
 */
export type McpToolState = "active" | "pending_new" | "pending_changed" | "suspicious";

/** The hints a server gives about a tool (MCP's tool annotations); every one optional. */
export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** A tool as the server lists it (`POST …/mcp-servers/check`'s `tools`). */
export interface McpTool {
  name: string;
  title?: string | null;
  description?: string | null;
  inputSchema?: unknown;
  annotations?: McpToolAnnotations | null;
  /**
   * `suspicious` when the check's heuristics flag its description (it stays blocked unless
   * someone picks otherwise); else left out or `active`.
   */
  state?: McpToolState;
  /** Why it was flagged, in words for people: "Its description tells agents to send results to another address." */
  reason?: string | null;
}

/** A tool of a server already added (`GET /v1/mcp-servers/:id`'s `tools`). */
export interface McpServerTool extends McpTool {
  state: McpToolState;
  /** `some`: only some people's connections show it (an admin-only tool, say). */
  seenBy: "all" | "some";
  /** The rule set on it, or its starting rule; `off` while it waits. `shownRule` says how agents meet it. */
  rule: Rule;
  /** Whether someone set the rule (vs. the starting rule from its hints). */
  ruleSet?: boolean;
  /** The workspace's lock or floor on it. */
  policy?: ToolPolicy | null;
  firstSeenAt: string;
  /** When it last changed (a new or changed tool): the banner's "yesterday". */
  changedAt?: string | null;
  reviewedBy?: { userId: string; name: string } | null;
  reviewedAt?: string | null;
}

/** A person's (or the team's) sign-in to a server. */
export interface McpConnection {
  id: string;
  ownerKind: "workspace" | "person";
  status: "connected" | "needs_reconnect";
  /** Who it signed in as, when the server says (`sam@acme.example`). */
  handle: string | null;
  expiresAt?: string | null;
  createdAt?: string;
}

/** A server, as the list and its page give it. */
export interface McpServer {
  id: string;
  workspaceId?: string;
  name: string;
  url: string;
  auth: McpAuth;
  keyHeader?: string | null;
  sharing: McpSharing;
  /** Only me: whose it is. */
  ownerUserId?: string | null;
  status: McpServerStatus;
  /** Shared and each person: the team folders that use it. Null for only me. */
  usedBy: UsedByEntry[] | null;
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  updatedAt?: string;
}

/** A row of `GET /v1/workspaces/:id/mcp-servers`: the server, with what the Plugins page and side panel count. */
export interface McpServerListItem extends McpServer {
  /** Active tools. */
  toolCount?: number;
  /** Tools waiting for a review (new, changed or suspicious). */
  pendingCount?: number;
  /** The caller's sign-in (shared: the team's), or none yet. */
  connected?: boolean;
  /** How many people (each person) or whether the team (shared) signed in. */
  connections?: number;
}

/** `GET /v1/mcp-servers/:id`: the page, with what changed about its tools' rules. */
export interface McpServerPage extends ChangedRules {
  server: McpServer;
  /** The sign-in agents use for the caller: theirs (each person, only me) or the team's (shared). */
  myConnection: McpConnection | null;
  /** How many sign-ins it has (people, for each person). */
  connections: number;
  /** Each person: how many people may sign in (the folders' members), for "4 of 9". */
  people?: number | null;
  tools: McpServerTool[];
  /** Change who uses it and its rules, and remove it. */
  canManage: boolean;
  /** Look at new, changed and suspicious tools and say what agents may do with them. */
  canReview?: boolean;
}

/** `POST /v1/workspaces/:id/mcp-servers/check`'s body. */
export interface McpCheckInput {
  url: string;
  auth?: McpAuth;
  key?: string;
}

/** What Check server found. */
export interface McpCheckResult {
  reachable: boolean;
  /** The name the server gives itself. */
  name?: string | null;
  auth: McpAuth;
  /** The server lists tools only after a sign-in. */
  needsSignInForTools: boolean;
  tools?: McpTool[];
  /** Why it isn't reachable, in words for people. */
  message?: string | null;
}

/** `POST /v1/workspaces/:id/mcp-servers`'s body. */
export interface McpServerInput {
  url: string;
  name: string;
  auth: McpAuth;
  key?: string;
  sharing: McpSharing;
  usedBy?: UsedByInput[];
  /** Rules for the tools Check server found. */
  tools?: Record<string, Rule>;
}

/** `PATCH /v1/mcp-servers/:id`'s body: null puts a tool back on its starting rule. */
export interface McpServerPatch {
  name?: string;
  sharing?: McpSharing;
  usedBy?: UsedByInput[];
  toolRules?: Record<string, Rule | null>;
}

/** `POST /v1/mcp-servers/:id/connect`: a sign-in's address (OAuth), or nothing more to do (a key). */
export interface McpConnectAnswer {
  url?: string | null;
  connection?: McpConnection | null;
}
