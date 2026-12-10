/*
 * The agents Otterflo knows, as `GET /v1/workspaces/:id/agents` lists them
 * (contracts/agent-runs.md, "Agents list"), and the rules every picker shares: which agents a
 * workspace offers, which can start, why one can't, and what to call them.
 */

/** `builtin`: Otterflo's own agent. `coding`: started on a task, in a sandbox. `mcp`: an assistant that works over MCP. */
export type AgentKind = "builtin" | "coding" | "mcp";

/** Why a coding agent can't start on this server now. */
export type AgentUnavailableReason = "unverified" | "no_sandbox" | "not_installed";

export interface AgentModel {
  id: string;
  /** "Claude Sonnet 5.5". */
  name: string;
  /** The model provider: `anthropic`, `openai`, `google`, `mistral` or `openai-compatible`. */
  provider: string;
  /** Today's price in US dollars per million tokens; null or left out (older servers) when Otterflo has none. */
  price?: { input: number; output: number } | null;
  /** How many tokens it reads at once; null or left out when unknown. */
  contextWindow?: number | null;
}

/** An agent as the agents list sends it. */
export interface AgentEntry {
  /** The registry id: what runs record, and what a task assigned to it holds (`agent:<id>`). */
  id: string;
  name: string;
  kind: AgentKind;
  /** A file name in assets/agent-logos, without its extension. Null for the built-in agent (the otter). */
  logo: string | null;
  builtIn: boolean;
  /** Otterflo can start it on this server now. Always false for `mcp`: assistants are assigned, never started. */
  available: boolean;
  /** Why a coding agent can't start. Null when it can, and for `builtin` and `mcp`. */
  unavailableReason: AgentUnavailableReason | null;
  /** The workspace's switch. Pickers leave out agents the workspace turned off. */
  enabled: boolean;
  /** It works with the person's own account or plan, not the workspace's model keys. */
  personalSignIn: boolean;
  /** The models a run of it can pick here. Empty for `mcp` and for agents that bring their own. */
  models: AgentModel[];
  /** Model providers its runs can use. Empty when it brings its own models. */
  modelProviders: string[];
}

/** Otterflo's own agent. */
export const BUILT_IN_AGENT_ID = "otterflo";

/** What it takes to tell Otterflo's own agent apart: any of its id, kind or `builtIn`. */
export interface AgentIdentity {
  id?: string | null;
  kind?: AgentKind | null;
  builtIn?: boolean | null;
}

export function isBuiltInAgent(agent: AgentIdentity | null | undefined): boolean {
  return Boolean(agent && (agent.kind === "builtin" || agent.builtIn || agent.id === BUILT_IN_AGENT_ID));
}

/** Assistants work over MCP: a task is assigned to them, and they pick it up with `next_task`. */
export function isAssistant(agent: Pick<AgentIdentity, "kind"> | null | undefined): boolean {
  return agent?.kind === "mcp";
}

/** The agents a workspace offers, in the list's order: every one it didn't turn off. The built-in agent is always on. */
export function offeredAgents<T extends AgentIdentity & { enabled: boolean }>(agents: readonly T[] | null | undefined): T[] {
  return (agents ?? []).filter((agent) => agent.enabled || isBuiltInAgent(agent));
}

/** Whether a run can start with it now: the workspace offers it and this server can run it. Never an assistant. */
export function canStartAgent(agent: Pick<AgentEntry, "kind" | "available" | "enabled"> | null | undefined): boolean {
  return Boolean(agent && agent.kind !== "mcp" && agent.available && agent.enabled);
}

/**
 * What to call an agent. Otterflo's own is "Otterflo" where it works (chats, activity, the
 * status bar) and "Otterflo agent" in lists of agents (pickers, the Inbox: W21, W24). The rest
 * go by their registry names.
 */
export function agentDisplayName(
  agent: { id?: string | null; name?: string | null } | null | undefined,
  options: { list?: boolean } = {},
): string {
  if (agent?.id === BUILT_IN_AGENT_ID) return options.list ? "Otterflo agent" : "Otterflo";
  return agent?.name?.trim() || agent?.id || "Agent";
}

/** Why an agent can't start: a word or two beside its name, and the whole reason for its tooltip. */
export interface UnavailableText {
  short: string;
  full: string;
}

/** Null when it can start, and for assistants, which are never started. */
export function unavailableText(
  agent: Pick<AgentEntry, "name" | "kind" | "available" | "unavailableReason">,
): UnavailableText | null {
  if (agent.kind === "mcp" || agent.available) return null;
  switch (agent.unavailableReason) {
    case "unverified":
      return { short: "Soon", full: `${agent.name} hasn't finished a task through Otterflo yet, so it stays off for now.` };
    case "no_sandbox":
      return {
        short: "Not set up",
        full: `${agent.name} works in a sandbox, and no runner here can start one. A runner with Docker turns it on.`,
      };
    case "not_installed":
      return { short: "Not set up", full: `No runner here has ${agent.name}'s sandbox image yet.` };
    default:
      return { short: "Not available", full: `${agent.name} can't run tasks on this server right now.` };
  }
}
