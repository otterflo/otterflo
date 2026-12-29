import type { Request } from 'express';
import type { Run } from '../../runs/entities/run.entity.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';

/** The workspace API key a request authenticated with. */
export interface ApiKeyContext {
  id: string;
  name: string;
  /** A key works in this workspace only. */
  workspaceId: string;
}

/** The agent run a run token belongs to (MCP only). */
export interface RunContext {
  id: string;
  /** The agent working for the person, recorded as "<agent> for <person>". */
  agent: ActingAgent;
  /** When the run token expires, if the run hasn't ended by then. */
  expiresAt: Date;
  /**
   * The run as authenticate read it, with the person's membership, in the same request: the MCP
   * server uses it instead of reading the run again.
   */
  record?: Run;
  /** The person's role in the run's workspace when authenticate read it; null when they're no longer a member. */
  role?: 'owner' | 'admin' | 'member' | null;
  /** Whether the run's workspace was suspended when authenticate read it (the same query). */
  suspended?: boolean;
}

/**
 * An agent signed in to the MCP server with OAuth (contracts/agents-anywhere.md, "Connected
 * agents"): the connection its token names. Its calls act as the person, with the person's rules
 * and the connection's mode; `apiKey` is set beside it to the connection's workspace, so everything
 * that refuses keys (approving, managing keys and connections) refuses it too.
 */
export interface ConnectionContext {
  id: string;
  /** The agent, from the connection: never from what the client says. */
  agent: ActingAgent;
  /** The device the connection is labeled with: "Alex's Mac". */
  device: string | null;
  mode: 'ask_before_changes' | 'accept_edits' | 'auto' | 'full_access';
}

/** Who is calling: a person with a session cookie, or a person's workspace API key. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  /** The key, or for a run token the run (`run:<id>`, named after its agent). */
  apiKey: ApiKeyContext | null;
  /**
   * The session's active workspace (cookie sessions), or the key's workspace; for an actor built
   * for a run or a routine, the workspace it acts in. For sessions it is informational only:
   * requests never act in it (contracts/product-api.md, "One workspace per request").
   */
  activeWorkspaceId: string | null;
  /** Set when an agent run calls with its run token. */
  run?: RunContext | null;
  /** Set when an agent calls the MCP server with an OAuth access token. */
  connection?: ConnectionContext | null;
  /**
   * Set when the request's session was made by desktop sign-in (contracts/desktop.md): the
   * device it is for. Only such a session may label storage tokens with an agent and a device.
   */
  desktop?: { device: string } | null;
}

export interface RequestWithActor extends Request {
  actor?: Actor;
}

/** The person's display name, as recorded on versions and messages. */
export function displayName(actor: Pick<Actor, 'name' | 'email'>): string {
  return actor.name?.trim() || actor.email;
}

/**
 * Whether the person is signed in themselves: not one of their API keys, an agent run or a
 * connected agent. Only then is their own Private open.
 */
export function isSignedIn(actor: Pick<Actor, 'apiKey' | 'run' | 'connection'>): boolean {
  return !actor.apiKey && !actor.run && !actor.connection;
}

/**
 * Requests made with an API key outside MCP (scripts) are attributed to the key, so the
 * storage service shows "<key name> for <person>".
 */
export function actorAgent(actor: Actor): ActingAgent | null {
  if (actor.run) return actor.run.agent;
  return actor.apiKey ? { id: 'api-key', name: actor.apiKey.name } : null;
}
