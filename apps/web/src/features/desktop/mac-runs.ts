import { MAC_AGENTS, runsWithText } from "@/features/runners/macs";
import { bridgeErrorCode, bridgeErrorMessage, type AdapterInstall, type MacAgentStatus, type MacRuns, type PlanWindow, type WhenAway } from "./bridge";

/*
 * D19, "Run my tasks on this Mac", in words: what the card says, its "If this Mac sleeps" choices,
 * and the one line it shows when the app can't turn it on. With more than one agent (2026-11-28:
 * Claude Code and Codex), each has its own Install row, "Runs with" line and plan windows. Plain
 * functions, tested on their own (__tests__/mac-runs.test.ts).
 */

/**
 * The agents on the card, in its order. An app from before 2026-11-28 sends only `claudeCode`:
 * it stands for Claude Code's entry.
 */
export function macAgents(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): MacAgentStatus[] {
  if (macRuns?.agents?.length) return macRuns.agents;
  const claude = macRuns?.claudeCode;
  if (!claude) return [];
  return [
    {
      id: "claude-code",
      name: "Claude Code",
      installed: claude.installed,
      version: claude.version,
      adapter: claude.adapter,
      ready: claude.installed && claude.adapter,
      plan: claude.plan,
      email: claude.email,
      method: null,
      note: null,
      limits: claude.limits ?? [],
      install: claude.install ?? (undefined as unknown as AdapterInstall),
    },
  ];
}

/** "Claude Code", "Claude Code or Codex": the agents found here, else every agent a Mac runs. */
function agentNames(agents: readonly { name: string }[]): string {
  const names = agents.map((agent) => agent.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? "");
}

/** "If this Mac sleeps" (D19), in the select's order. */
export const WHEN_AWAY_OPTIONS: ReadonlyArray<{ value: WhenAway; label: string }> = [
  { value: "ask", label: "Ask me to finish in the cloud" },
  { value: "wait", label: "Wait for this Mac" },
];

export function whenAwayLabel(value: WhenAway | null | undefined): string {
  return WHEN_AWAY_OPTIONS.find((option) => option.value === value)?.label ?? WHEN_AWAY_OPTIONS[0]!.label;
}

/**
 * The line under the title: "Tasks you start can run here with your own Claude Code or Codex.
 * Pick “Alex’s Mac” when you start one." It names the agents found here (all of them when none
 * is, so the card says what it is for; Claude Code alone for an app from before 2026-11-28).
 */
export function macRunsDescription(name: string, macRuns?: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null): string {
  const agents = macRuns?.agents?.length ? macRuns.agents : null;
  const found = agents?.filter((agent) => agent.installed) ?? [];
  const named = agents ? agentNames(found.length ? found : MAC_AGENTS) : "Claude Code";
  return `Tasks you start can run here with your own ${named}. Pick “${name}” when you start one.`;
}

/** D19's "Runs with": "Your Claude Code · Max plan". */
export function macRunsWith(macRuns: Pick<MacRuns, "claudeCode"> | null | undefined): string {
  return runsWithText(macRuns?.claudeCode.plan);
}

/** One line of D19's "Runs with": an agent ready here, with its plan, and a note when there is one. */
export interface RunsWithLine {
  id: string;
  name: string;
  /** "Your Codex · Plus plan", "Your Codex · OpenAI API key". */
  text: string;
  note: string | null;
}

/** "Runs with", one line per agent ready here (Claude Code first). */
export function runsWithLines(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): RunsWithLine[] {
  return macAgents(macRuns)
    .filter((agent) => agent.ready)
    .map((agent) => ({ id: agent.id, name: agent.name, text: runsWithText(agent.plan, agent.name, agent.method), note: agent.note?.trim() || null }));
}

/** The adapter's install line, for an app without Install (contracts/desktop.md, "The bridge"). */
export const ADAPTER_MISSING = "Claude Code’s ACP adapter isn’t installed. Install it with npm install -g @agentclientprotocol/claude-agent-acp.";

/**
 * The one line the card shows when something stands in the way, or null: the app's refusal when
 * turning it on failed, else the state's own message (a token the API refused). A missing adapter
 * says nothing here when the card offers Install (`adapterOffers`), which says it.
 */
export function macRunsProblem(
  macRuns: (Pick<MacRuns, "state" | "message"> & Partial<Pick<MacRuns, "claudeCode" | "agents">>) | null | undefined,
  failure: unknown,
): string | null {
  if (failure) {
    switch (bridgeErrorCode(failure)) {
      case "adapter_not_found":
        return macAgents(macRuns).some((agent) => agent.install) ? null : ADAPTER_MISSING;
      case "agent_not_found":
        return "Neither Claude Code nor Codex is installed on this Mac.";
      case "claude_not_found":
        return "Claude Code isn’t installed on this Mac.";
      case "not_a_drive":
        return "Turn this workspace on as a drive or a folder first.";
      default:
        return bridgeErrorMessage(failure);
    }
  }
  if (macRuns?.state === "error") return macRuns.message?.trim() || "Otterflo turned this Mac’s token down. Turn it off and on again.";
  return null;
}

/** What Install offers on D19's card, while an agent is here and its ACP adapter isn't. */
export interface AdapterOffer {
  /** The agent: `claude-code`, `codex`. */
  agent: string;
  title: string;
  detail: string;
  /** The button's words. */
  action: "Install" | "Update" | "Try again";
  installing: boolean;
  /** Why the last install didn't work, for the card's alert line. */
  problem: string | null;
}

/**
 * Install on D19's card, or null: Claude Code isn't here (Get Claude Code comes first), its adapter
 * was found, or the app can't install it (an app from before 2026-11-28).
 */
export function adapterOffer(macRuns: Pick<MacRuns, "claudeCode"> | null | undefined): AdapterOffer | null {
  const claude = macRuns?.claudeCode;
  if (!claude) return null;
  return offerFor({ id: "claude-code", name: "Claude Code", installed: claude.installed, adapter: claude.adapter, install: claude.install });
}

/** Install on D19's card, one row per agent found here without its adapter, in the card's order. */
export function adapterOffers(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): AdapterOffer[] {
  return macAgents(macRuns)
    .map((agent) => offerFor(agent))
    .filter((offer): offer is AdapterOffer => offer !== null);
}

function offerFor(agent: Pick<MacAgentStatus, "id" | "name" | "installed" | "adapter"> & { install?: AdapterInstall }): AdapterOffer | null {
  const install = agent.install;
  if (!agent.installed || agent.adapter || !install) return null;
  const installing = install.state === "installing";
  const failed = install.state === "failed";
  const adapter = `${agent.name}’s ACP adapter`;
  return {
    agent: agent.id,
    title: install.update ? `${adapter} needs an update` : `${adapter} isn’t installed`,
    detail: installing
      ? `Installing version ${install.version} from npm…`
      : `Runs here go through it. Otterflo installs version ${install.version} from npm; your own ${agent.name} does the work.`,
    action: failed ? "Try again" : install.update ? "Update" : "Install",
    installing,
    problem: failed ? install.message?.trim() || `${adapter} couldn’t be installed.` : null,
  };
}

/** D19's names for the plan's windows (Codex's `<n>_hour` windows are "Session" too). */
export const PLAN_WINDOW_LABELS: Record<string, string> = {
  five_hour: "Session",
  seven_day: "Weekly",
  seven_day_opus: "Weekly · Opus",
  seven_day_sonnet: "Weekly · Sonnet",
  monthly: "Monthly",
};

/** A window's name on the card, or null for one it doesn't show. */
export function planWindowLabel(window: string): string | null {
  return PLAN_WINDOW_LABELS[window] ?? (/^\d+_hour$/.test(window) ? "Session" : null);
}

const DAY_MS = 86_400_000;

/** The calendar day of an instant in a time zone, as a UTC midnight, for counting days. */
function dayOf(date: Date, timeZone?: string): number {
  return Date.parse(new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(date));
}

/** "resets 3:40 PM", "resets tomorrow 9:00 AM", "resets Mon 9:00 AM" or "resets Dec 12", in the Mac's time zone. */
export function resetsText(iso: string, now: Date = new Date(), timeZone?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  const days = Math.round((dayOf(at, timeZone) - dayOf(now, timeZone)) / DAY_MS);
  if (days <= 0) return `resets ${time}`;
  if (days === 1) return `resets tomorrow ${time}`;
  if (days <= 6) return `resets ${at.toLocaleDateString("en-US", { weekday: "short", timeZone })} ${time}`;
  return `resets ${at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}`;
}

/** "Session 62% · resets 3:40 PM": one window, as the adapter reported it. */
export function planWindowText(window: PlanWindow, now: Date = new Date(), timeZone?: string): string {
  const label = planWindowLabel(window.window) ?? window.window;
  const used = window.percent === null || window.percent === undefined ? label : `${label} ${Math.round(window.percent)}%`;
  const resets = resetsText(window.resetsAt, now, timeZone);
  return resets ? `${used} · ${resets}` : used;
}

/** The windows D19's card shows: the ones it knows, until each resets, in the app's order. */
export function planWindows(macRuns: Pick<MacRuns, "claudeCode"> | null | undefined, now: Date = new Date()): PlanWindow[] {
  return shownWindows(macRuns?.claudeCode.limits ?? [], now);
}

function shownWindows(limits: readonly PlanWindow[], now: Date): PlanWindow[] {
  return limits.filter((window) => planWindowLabel(window.window) !== null && Date.parse(window.resetsAt) > now.getTime());
}

/** One agent's plan on D19's card: "Your Claude plan", "Your ChatGPT plan", and its windows. */
export interface PlanSection {
  id: string;
  title: string;
  /** When the windows come from: a run here (Claude Code), or the agent asked (Codex). */
  hint: string;
  windows: PlanWindow[];
}

/** Each agent's windows, in the card's order, for the agents ready here that reported some. */
export function planSections(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined, now: Date = new Date()): PlanSection[] {
  return macAgents(macRuns)
    .filter((agent) => agent.ready)
    .map((agent) => ({
      id: agent.id,
      title: agent.id === "codex" ? "Your ChatGPT plan" : "Your Claude plan",
      hint: agent.id === "codex" ? "As Codex reported it to this app" : "As Claude Code reported it in the last run here",
      windows: shownWindows(agent.limits ?? [], now),
    }))
    .filter((section) => section.windows.length > 0);
}
