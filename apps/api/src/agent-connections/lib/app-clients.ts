// Clients the Otterflo app makes for one agent on one device (contracts/agents-anywhere.md,
// "Registering a client" and "The pointer files"): each agent's own callback addresses.
import { createHash } from 'node:crypto';

/** The agents whose pointer file can carry an app-made client id. */
export const APP_CLIENT_AGENTS = ['claude-code', 'codex', 'cursor', 'github-copilot', 'gemini-cli', 'opencode', 'antigravity', 'kiro'] as const;
export type AppClientAgent = (typeof APP_CLIENT_AGENTS)[number];

export const isAppClientAgent = (agent: unknown): agent is AppClientAgent =>
  typeof agent === 'string' && (APP_CLIENT_AGENTS as readonly string[]).includes(agent);

/** The callback ports the app's clients use, one stable port per client: 47100 to 47899. */
const PORT_BASE = 47100;
const PORT_SPAN = 800;

/** A stable port for a person, workspace, agent and device. */
export function callbackPortFor(seed: string): number {
  return PORT_BASE + (createHash('sha256').update(seed).digest().readUInt32BE(0) % PORT_SPAN);
}

/** Codex's callback path for a server: the base64url of the first 9 bytes of its address's SHA-256. */
export function codexCallbackId(serverUrl: string): string {
  return createHash('sha256').update(serverUrl).digest().subarray(0, 9).toString('base64url');
}

export interface AppClientRedirects {
  redirectUris: string[];
  /** The port the pointer file names, or null when the agent's callback is fixed. */
  callbackPort: number | null;
}

/** VS Code's callback addresses: its own loopback port, and vscode.dev's (Insiders' too). */
export const VSCODE_REDIRECTS: readonly string[] = ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect', 'https://insiders.vscode.dev/redirect'];

/**
 * Each agent's callback addresses, as its current version calls back (spike 5). Claude Code's
 * client is the root `.mcp.json`'s, which VS Code and Grok Build read too ("Shared files"), so it
 * takes VS Code's addresses as well. Grok Build's own callback isn't documented: with the file's
 * `oauth.callbackPort` it calls back where Claude Code does (the live check, stream 11, confirms it).
 */
export function appClientRedirects(agent: AppClientAgent, port: number, serverUrl: string): AppClientRedirects {
  switch (agent) {
    case 'claude-code':
      return { redirectUris: [`http://localhost:${port}/callback`, `http://127.0.0.1:${port}/callback`, ...VSCODE_REDIRECTS], callbackPort: port };
    case 'codex':
      return { redirectUris: [`http://127.0.0.1:${port}/callback/${codexCallbackId(serverUrl)}`], callbackPort: port };
    case 'gemini-cli':
      return { redirectUris: [`http://localhost:${port}/oauth/callback`], callbackPort: port };
    case 'kiro':
      return { redirectUris: [`http://127.0.0.1:${port}/oauth/callback`], callbackPort: port };
    case 'opencode':
      return { redirectUris: [`http://127.0.0.1:${port}/mcp/oauth/callback`], callbackPort: port };
    case 'cursor':
      return { redirectUris: ['http://localhost:8787/callback'], callbackPort: null };
    case 'github-copilot':
      // VS Code's: Copilot CLI has a "copy the address" row until the live check.
      return { redirectUris: [...VSCODE_REDIRECTS], callbackPort: null };
    case 'antigravity':
      return { redirectUris: ['https://antigravity.google/oauth-callback'], callbackPort: null };
  }
}

/**
 * Which agent a sign-in with an app-made client is, from where it calls back: the `.mcp.json`
 * client signs in Claude Code, VS Code or Grok Build, and each calls back to its own address
 * ("Needs an OK", 1). VS Code's addresses are VS Code's; any other is the client's own agent.
 */
export function appAgentForRedirect(appAgent: string, redirectUri: string | null): { id: string; name: string | null } {
  if (appAgent === 'claude-code' && redirectUri && VSCODE_REDIRECTS.includes(redirectUri)) return { id: 'github-copilot', name: 'VS Code' };
  return { id: appAgent, name: null };
}
