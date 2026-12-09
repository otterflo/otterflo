/** Agents signed in to the MCP server (contracts/agents-anywhere.md, "Connected agents", "The consent page"). */

export type ClientKind = "app" | "metadata" | "registered";
export type ConnectionMode = "ask_before_changes" | "accept_edits" | "auto" | "full_access";

export interface ConnectionAgent {
  /** The agent registry's id, or null for an agent it doesn't know. */
  id: string | null;
  name: string;
  logo: string | null;
}

export interface ConsentWorkspace {
  id: string;
  name: string;
  slug: string;
}

/** `GET /v1/agent-connections/consent`: what the consent page shows. */
export interface ConsentInfo {
  client: {
    id: string;
    name: string;
    agent: ConnectionAgent | null;
    kind: ClientKind;
    /** A metadata document's host, or the redirect's, for a client the app didn't make. */
    host: string | null;
    /** Where it calls back, always shown. */
    redirectHost: string | null;
    /** For a client the Otterflo app made: its device. */
    madeByAppOn: string | null;
  };
  /** The workspace the address names; null for `/mcp`, which takes a pick from `workspaces`. */
  workspace: ConsentWorkspace | null;
  workspaces: ConsentWorkspace[];
  /** The device already known: the app's client's, or a sign-in before. */
  device: string | null;
  deviceSuggestions: string[];
}

/** `GET /v1/workspaces/:id/agent-connections`. */
export interface AgentConnection {
  id: string;
  agent: ConnectionAgent;
  device: string | null;
  client: { id: string; kind: ClientKind; host: string | null };
  mode: ConnectionMode;
  createdAt: string;
  lastUsedAt: string | null;
  person: { userId: string; name: string };
}
