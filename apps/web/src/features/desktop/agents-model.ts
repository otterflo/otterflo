/**
 * The Agents card on Settings › This computer (contracts/agents-anywhere.md, "Connect, per agent"):
 * the bridge's agents for one workspace on this computer, and the card's words. Each agent the app
 * writes a pointer file for starts the app's own helper, which gets the agent's tokens from the
 * app ("Through the Otterflo app on this computer"): nothing to sign in to. The switch writes or
 * removes that file.
 */
import { desktopBridge, type AccountOption, type OtterfloDesktop } from "./bridge";
import { localPath, pathName } from "./platform";

/** `off`; `waiting`: the pointer file is written, the agent hasn't used it yet; `signedIn`: it has; `failed`: why is in `message`. */
export type AgentConnectState = "off" | "waiting" | "signedIn" | "failed";

/** One agent the app writes a pointer file for. */
export interface DesktopAgent {
  /** `claude-code`, `github-copilot`, `grok-build`, `codex`, `cursor`, `gemini-cli`, `opencode`, `antigravity`, `kiro`. */
  id: string;
  /** "Claude Code", "VS Code with Copilot". */
  name: string;
  /** Its pointer file at the root: `.mcp.json`, `.codex/config.toml`. */
  file: string;
  /** Its CLI or app was found on this computer. */
  found: boolean;
  version: string | null;
  installUrl: string;
  /** Its switch. */
  on: boolean;
  state: AgentConnectState;
  /** When the agent last got a token from the app, for `signedIn`. Apps from before the helper leave it out. */
  lastUsedAt?: string | null;
  /** Why, for `failed`. */
  message: string | null;
  /** What to do once, for `waiting`: "Start claude in ~/Code/acme and allow otterflo". */
  firstSteps: string | null;
  /** The name its tools are under: `otterflo`, Gemini CLI's `otterflo-<slug>`. */
  server: string;
}

/** A file of the person's own that was where Otterflo writes its own, kept in `.otterflo/your-files`. */
export interface MovedAgentFile {
  /** At the root: `AGENTS.md`, `.mcp.json`. */
  path: string;
  /** Where it is now, from the root: `.otterflo/your-files/AGENTS.md`. */
  to: string;
  message: string;
  /** `AGENTS.md` or `CLAUDE.md`: "Add to my instructions" is offered. */
  instructions: boolean;
}

/** The Agents card for one workspace on this computer. */
export interface AgentsView {
  workspaceId: string;
  /** Where its files are: the workspace folder, or the drive. Null while it is neither. */
  target: "folder" | "drive" | null;
  /** The folder (or the drive's staging folder) the pointer files are in. */
  root: string | null;
  /** The workspace's MCP address, for agents without a pointer file. */
  serverUrl: string;
  agents: DesktopAgent[];
  /** "Something keeps changing AGENTS.md on this computer.", or why the files couldn't be read. */
  problem: string | null;
  moved: MovedAgentFile[];
  /** "Claude Code now reaches Otterflo through this app: nothing to sign in to." after the key connection's upgrade. */
  notice: string | null;
}

/** The agents on the bridge. Apps from before them don't have these. */
export interface DesktopAgents {
  agents(workspaceId: string, options?: AccountOption): Promise<AgentsView>;
  /** Refusals: `not_a_drive` (turn the workspace on first), `invalid`, `signed_out`, `network`. */
  setAgentConnected(workspaceId: string, agentId: string, on: boolean, options?: AccountOption): Promise<AgentsView>;
  /** The moved AGENTS.md or CLAUDE.md becomes part of the person's own instructions. */
  addMovedToInstructions(workspaceId: string, path: string, options?: AccountOption): Promise<AgentsView>;
  dismissMovedFile(workspaceId: string, path: string, options?: AccountOption): Promise<AgentsView>;
}

const AGENTS_METHODS: readonly (keyof DesktopAgents)[] = ["agents", "setAgentConnected", "addMovedToInstructions", "dismissMovedFile"];

/** The bridge's agents methods, or null when this app has none (or in a browser). */
export function desktopAgents(bridge: OtterfloDesktop | null = desktopBridge()): (OtterfloDesktop & DesktopAgents) | null {
  if (!bridge) return null;
  const has = AGENTS_METHODS.every((method) => typeof (bridge as unknown as Record<string, unknown>)[method] === "function");
  return has ? (bridge as OtterfloDesktop & DesktopAgents) : null;
}

export const agentsKeys = {
  all: ["desktop", "agents"] as const,
  one: (userId: string, workspaceId: string) => ["desktop", "agents", userId, workspaceId] as const,
};

/**
 * Whether an app change makes the card stale: `agents` (a switch, a sign-in, a file put back or
 * moved aside), and the drives and sync, which move the folder and its files.
 */
export function agentsStale(detail: unknown): boolean {
  const what = detail && typeof detail === "object" ? (detail as { what?: unknown }).what : undefined;
  return what === "agents" || what === "drives" || what === "sync" || what === "claude-code";
}

/** The logo each agent's row shows (lib/agents/logos.ts). */
const LOGOS: Record<string, string> = { "grok-build": "grok" };

export function agentLogoName(id: string): string {
  return LOGOS[id] ?? id;
}

export type AgentTone = "off" | "waiting" | "ok" | "failed";

/** "just now", "2 minutes ago", "3 hours ago", "5 days ago": when an agent last used its entry. */
export function lastUsedAgo(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const seconds = Math.floor((now.getTime() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return null;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "just now";
  const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  if (minutes < 60) return ago(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ago(hours, "hour");
  return ago(Math.floor(hours / 24), "day");
}

/** What a connected agent's line says of its use: "last used 2 minutes ago", "not used yet". Null when the app doesn't say. */
export function agentUse(agent: DesktopAgent, now: Date = new Date()): string | null {
  if (agent.state === "waiting") return "not used yet";
  const ago = agent.state === "signedIn" ? lastUsedAgo(agent.lastUsedAt, now) : null;
  return ago ? `last used ${ago}` : null;
}

/** The row's state, as the contract's table words it. */
export function agentStateLine(agent: DesktopAgent, now: Date = new Date()): { text: string; tone: AgentTone } {
  switch (agent.state) {
    case "signedIn":
    case "waiting": {
      const use = agentUse(agent, now);
      return { text: use ? `Connected · ${use}` : "Connected", tone: agent.state === "waiting" ? "waiting" : "ok" };
    }
    case "failed":
      return { text: agent.message ?? "It couldn’t be connected. Try again.", tone: "failed" };
    default:
      return { text: "Not connected", tone: "off" };
  }
}

/** "Found · 2.1.331", or "Not found on this computer". */
export function agentFoundLine(agent: DesktopAgent): string {
  if (!agent.found) return "Not found on this computer";
  return agent.version ? `Found · ${agent.version}` : "Found on this computer";
}

/**
 * The rows the card shows at once (switched on, or found on this computer, in the app's order) and
 * the ones it keeps behind "More agents" (neither).
 */
export function agentRows(agents: readonly DesktopAgent[]): { shown: DesktopAgent[]; more: DesktopAgent[] } {
  const shown = agents.filter((agent) => agent.on || agent.found || agent.state === "failed");
  const more = agents.filter((agent) => !shown.includes(agent));
  return { shown, more };
}

/** The other agents that read the same pointer file, by name ("VS Code with Copilot and Grok Build"). */
export function sharedWith(agent: DesktopAgent, agents: readonly DesktopAgent[]): string | null {
  const others = agents.filter((other) => other.file === agent.file && other.id !== agent.id).map((other) => other.name);
  if (others.length === 0) return null;
  return others.length === 1 ? others[0]! : `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
}

/** The pointer file's tooltip: who reads it, and that it stays while one of them is on. */
export function pointerFileHint(agent: DesktopAgent, agents: readonly DesktopAgent[]): string {
  const others = sharedWith(agent, agents);
  const base = `Otterflo writes ${agent.file} for ${agent.name}, read only.`;
  return others ? `${base} ${others} ${others.includes(" and ") ? "read" : "reads"} it too, so it stays while one of them is on.` : base;
}

/** The card's description line. */
export function agentsDescription(view: AgentsView | null | undefined, displayRoot: string | null): string {
  const where = view?.target === "drive" ? "this drive" : displayRoot ? displayRoot : "this folder";
  return `Your own agents reach Otterflo through this app with your account and work in ${where}, with the same tools, rules and approvals as on the web.`;
}

/** `/Users/alex/Code/acme` + `.otterflo/your-files/AGENTS.md`, with the root's own separator. */
export function movedFilePath(root: string | null, to: string): string | null {
  if (!root) return null;
  return localPath(root, to);
}

/** What a refused switch says, in the card's words. */
export function agentSwitchProblem(error: unknown, agent: DesktopAgent | undefined): string {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  if (code === "not_a_drive") return "Turn this workspace on as a drive or a folder first.";
  if (code === "signed_out") return "Sign in to this account again, then try again.";
  if (code === "network") return `Otterflo couldn’t be reached, so ${agent?.name ?? "the agent"} isn’t connected yet. Try again.`;
  return error instanceof Error && error.message ? error.message : "Something went wrong. Try again.";
}

// D18b: read-only team folders in a workspace folder ("Read only on the computer") -------------

/** One "Can't sync" row: what stays on this computer because its team folder is read only for the person. */
export interface CantSyncRow {
  /** `/Finance/q3.md`, or a changed file kept beside Otterflo's: `/Finance/budget (changed on Alex’s Mac).xlsx`. */
  path: string;
  /** "Finance is read only for you", or the kept file's sentence. */
  message: string;
}

/** D18b's row, with what apps since 2026-11-28 add: older apps leave both out. */
export interface ReadOnlyFields {
  /** In a team folder the person can only view. */
  readOnly?: boolean;
  /** A team folder's "Can't sync" rows. */
  cantSync?: CantSyncRow[];
}

export function readOnlyOf(row: object): boolean {
  return (row as ReadOnlyFields).readOnly === true;
}

export function cantSyncOf(row: object): CantSyncRow[] {
  const rows = (row as ReadOnlyFields).cantSync;
  return Array.isArray(rows) ? rows.filter((item) => typeof item?.path === "string" && typeof item?.message === "string") : [];
}

/** A changed file the mirror kept beside Otterflo's version: its sentence says so. */
export function isKeptAside(row: CantSyncRow): boolean {
  return row.message.includes(", so your change to ");
}

/**
 * A "Can't sync" row's second line: "Can’t sync: Finance is read only for you", or for a kept
 * file, "Your change to budget.xlsx, kept here: Finance is read only for you".
 */
export function cantSyncLine(row: CantSyncRow): string {
  const kept = /^(.+?) is read only for you, so your change to (.+?) stayed on this (?:Mac|computer)/.exec(row.message);
  if (kept) return `Your change to ${kept[2]}, kept here: ${kept[1]} is read only for you`;
  return `Can’t sync: ${row.message}`;
}

/** The name at the end of a path. */
export function baseName(path: string): string {
  return pathName(path);
}

/** The kept files not told yet, once each (the app's notification, contracts/agents-anywhere.md). */
export function untoldKeptAside(rows: readonly CantSyncRow[], told: ReadonlySet<string>): CantSyncRow[] {
  return rows.filter((row) => isKeptAside(row) && !told.has(row.path));
}
