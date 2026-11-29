// Which agent a client is (contracts/agents-anywhere.md, "Registering a client"): the app's client
// names it; otherwise its name and `software_id` are matched as `mcpClientNames` are.
import { agentForClient, findAgent } from '@otterflo/agent-registry';
import type { ClientKind } from './connection-types.js';

export interface ClientAgent {
  /** The registry's id, or null. */
  id: string | null;
  name: string;
  logo: string | null;
}

export interface ClientRow {
  client_id: string;
  name: string | null;
  software_id: string | null;
  client_discovery_id: string | null;
}

/** The agent a client is: the app's client's agent, else the registry's match, else the client's own name. */
export function agentOfClient(client: ClientRow, appAgent: string | null): ClientAgent {
  const known = (appAgent ? findAgent(appAgent) : undefined) ?? agentForClient(client.name) ?? (client.software_id ? (findAgent(client.software_id) ?? agentForClient(client.software_id)) : undefined);
  if (known) return { id: known.id, name: known.name, logo: known.logo };
  const name = client.name?.trim().slice(0, 80) || 'An MCP client';
  return { id: null, name, logo: null };
}

/** How a client came to be. */
export function kindOfClient(client: ClientRow, madeByApp: boolean): ClientKind {
  if (madeByApp) return 'app';
  return client.client_discovery_id === 'cimd' || client.client_id.startsWith('https://') ? 'metadata' : 'registered';
}
