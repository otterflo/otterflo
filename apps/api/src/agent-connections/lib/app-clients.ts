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

/** Each agent's callback addresses, as its current version calls back (spike 5). */
export function appClientRedirects(agent: AppClientAgent, port: number, serverUrl: string): AppClientRedirects {
  switch (agent) {
    case 'claude-code':
      return { redirectUris: [`http://localhost:${port}/callback`, `http://127.0.0.1:${port}/callback`], callbackPort: port };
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
      return {
        redirectUris: ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect', 'https://insiders.vscode.dev/redirect'],
        callbackPort: null,
      };
    case 'antigravity':
      return { redirectUris: ['https://antigravity.google/oauth-callback'], callbackPort: null };
  }
}
