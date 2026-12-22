/**
 * The person's own MCP servers on this computer, on the desktop app's bridge (contracts/desktop.md,
 * "The bridge"; the app's src/local_servers). Kept by the app for one account's workspace and never
 * sent to Otterflo: a name, a command, its arguments and its environment, the values marked secret
 * in the computer's keychain. Each one that is on is added to the files agents on this computer
 * read (Claude Code's `.mcp.json`, Codex's config and the rest), so only agents here see it. The
 * workspace can turn them off for everyone (`allowLocal` in its plugin policy).
 */
import { desktopBridge, type AccountOption, type OtterfloDesktop } from "@/features/desktop/bridge";

/** An environment variable as the app shows it: a secret's value never leaves the app. */
export interface LocalEnvVar {
  name: string;
  /** Null for a secret. */
  value: string | null;
  secret: boolean;
}

export interface LocalServer {
  id: string;
  name: string;
  /** The name agents see its tools under: `acme-crm` (Claude Code's `mcp__acme-crm__search`). */
  entry: string;
  /** As typed: `npx`, or a full path. */
  command: string;
  args: string[];
  env: LocalEnvVar[];
  /** Off: no agent here sees it, and it doesn't start. */
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `localServers(workspaceId)`. */
export interface LocalServersView {
  workspaceId: string;
  /** The workspace allows MCP servers on people's computers (on unless an owner or admin turned it off). */
  allowed: boolean;
  /** The workspace is on this computer as a drive or a folder: where agents read the servers from. */
  onThisComputer: boolean;
  servers: LocalServer[];
}

/** What the form sends. A secret's `value` left out (or null) keeps the one saved. */
export interface LocalServerInput {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value?: string | null; secret: boolean }[];
  enabled?: boolean;
}

export interface LocalProbeTool {
  name: string;
  title: string | null;
  description: string | null;
}

/** Test: the server started, answered and listed its tools, then stopped. */
export interface LocalProbeResult {
  ok: boolean;
  /** "acme 1.2.0", as the server named itself. */
  server: string | null;
  tools: LocalProbeTool[];
  /** Why, when it failed. */
  message: string | null;
  /** The end of what it wrote on stderr, when it failed. */
  log: string | null;
}

/**
 * The bridge's local server methods. Refusals: `invalid` with `field` (`name`, `command`, `args`,
 * `env`, `env.<index>`), `not_found`, `signed_out`, `failed`.
 */
export interface DesktopLocalServers {
  localServers(workspaceId: string, options?: AccountOption): Promise<LocalServersView>;
  addLocalServer(workspaceId: string, input: LocalServerInput, options?: AccountOption): Promise<LocalServer>;
  updateLocalServer(workspaceId: string, serverId: string, input: LocalServerInput, options?: AccountOption): Promise<LocalServer>;
  setLocalServerEnabled(workspaceId: string, serverId: string, enabled: boolean, options?: AccountOption): Promise<LocalServer>;
  removeLocalServer(workspaceId: string, serverId: string, options?: AccountOption): Promise<void>;
  /** `serverId`: the saved server being edited, whose secrets fill the values left out. */
  testLocalServer(workspaceId: string, input: LocalServerInput, options?: AccountOption & { serverId?: string }): Promise<LocalProbeResult>;
}

const METHODS: readonly (keyof DesktopLocalServers)[] = ["localServers", "addLocalServer", "updateLocalServer", "setLocalServerEnabled", "removeLocalServer", "testLocalServer"];

/** The bridge's local server methods, or null in a browser and in apps from before them. */
export function desktopLocalServers(bridge: OtterfloDesktop | null = desktopBridge()): (OtterfloDesktop & DesktopLocalServers) | null {
  if (!bridge) return null;
  const has = METHODS.every((method) => typeof (bridge as unknown as Record<string, unknown>)[method] === "function");
  return has ? (bridge as OtterfloDesktop & DesktopLocalServers) : null;
}

export const localServerKeys = {
  all: ["desktop", "local-servers"] as const,
  one: (userId: string, workspaceId: string) => ["desktop", "local-servers", userId, workspaceId] as const,
};

/** Whether an app change makes the list stale: the app says `agents` when a server changes, and drives and folders move where agents read them. */
export function localServersStale(detail: unknown): boolean {
  const what = detail && typeof detail === "object" ? (detail as { what?: unknown }).what : undefined;
  return what === "agents" || what === "drives" || what === "accounts";
}

/** The form's field a bridge refusal is about (`name`, `command`, `env.0`), when it says. */
export function bridgeErrorField(error: unknown): string | null {
  const field = error && typeof error === "object" ? (error as { field?: unknown }).field : undefined;
  return typeof field === "string" ? field : null;
}
