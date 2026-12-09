import { macAgentOf, runsWithText } from "@/features/runners/macs";
import {
  bridgeErrorCode,
  bridgeErrorMessage,
  type AdapterInstall,
  type AntigravitySignIn,
  type MacAgentStatus,
  type MacRuns,
  type PlanWindow,
  type WhenAway,
} from "./bridge";

/*
 * D19, "Run my tasks on this computer", in words: what the card says, its "If this computer
 * sleeps" choices, and the one line it shows when the app can't turn it on. With more than one
 * agent (2026-11-28: Claude Code and Codex), each has its own Install row, "Runs with" line and
 * plan windows.
 * Antigravity (Google's `agy`, for chats the person types) has a row of its own instead: turn it
 * on after the notice, install the pinned `agy`, sign in with Google. Plain functions, tested on
 * their own (__tests__/mac-runs.test.ts).
 */

/** Antigravity's id: its harness. */
export const ANTIGRAVITY_ID = "antigravity";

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

/** "Claude Code", "Claude Code or Codex", "Claude Code, Codex or Antigravity". */
function agentNames(agents: readonly { name: string }[]): string {
  const names = agents.map((agent) => agent.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? "");
}

/** "If this computer sleeps" (D19), in the select's order. */
export const WHEN_AWAY_OPTIONS: ReadonlyArray<{ value: WhenAway; label: string }> = [
  { value: "ask", label: "Ask me to finish in the cloud" },
  { value: "wait", label: "Wait for this computer" },
];

export function whenAwayLabel(value: WhenAway | null | undefined): string {
  return WHEN_AWAY_OPTIONS.find((option) => option.value === value)?.label ?? WHEN_AWAY_OPTIONS[0]!.label;
}

/**
 * The line under the title: "Tasks you start can run here with your own Claude Code, Codex or
 * Antigravity. Pick “Alex’s Mac” when you start one." It names the agents found here (Antigravity
 * once it is turned on and installed), else every agent this app lists, so the card says what it
 * is for (Claude Code alone for an app from before 2026-11-28).
 */
export function macRunsDescription(name: string, macRuns?: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null): string {
  const agents = macRuns?.agents?.length ? macRuns.agents : null;
  const found = agents?.filter((agent) => agent.installed && (agent.id !== ANTIGRAVITY_ID || agent.antigravity?.enabled)) ?? [];
  const named = agents ? agentNames(found.length ? found : agents) : "Claude Code";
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
  /** "Your Codex · Plus plan", "Your Codex · OpenAI API key", "Your Antigravity · Google plan · Chats you type only". */
  text: string;
  note: string | null;
  /** "Antigravity quota reached · resets 3:40 PM", in the warning color, until it resets. */
  quota: string | null;
}

/** "Runs with", one line per agent ready here (Claude Code first). */
export function runsWithLines(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined, now: Date = new Date()): RunsWithLine[] {
  return macAgents(macRuns)
    .filter((agent) => agent.ready)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      text: runsWithText(agent.plan, agent.name, agent.method, agent.id),
      note: agent.note?.trim() || null,
      quota: quotaText(agent, now),
    }));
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
        return "Neither Claude Code nor Codex is installed on this computer.";
      case "claude_not_found":
        return "Claude Code isn’t installed on this computer.";
      case "not_installed":
        return "Antigravity isn’t installed on this Mac yet. Install it, then sign in.";
      case "not_a_drive":
        return "Turn this workspace on as a drive or a folder first.";
      default:
        return bridgeErrorMessage(failure);
    }
  }
  if (macRuns?.state === "error") return macRuns.message?.trim() || "Otterflo turned this computer’s token down. Turn it off and on again.";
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

/** Install on D19's card, one row per agent found here without its adapter, in the card's order. Antigravity has its own row. */
export function adapterOffers(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): AdapterOffer[] {
  return macAgents(macRuns)
    .filter((agent) => agent.id !== ANTIGRAVITY_ID)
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

/** "resets 3:40 PM", "resets tomorrow 9:00 AM", "resets Mon 9:00 AM" or "resets Dec 12", in the computer's time zone. */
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

/**
 * Each agent's windows, in the card's order, for the agents ready here that reported some.
 * Antigravity's quota isn't a window here: it is a line under its "Runs with" (`quotaText`).
 */
export function planSections(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined, now: Date = new Date()): PlanSection[] {
  return macAgents(macRuns)
    .filter((agent) => agent.ready)
    .map((agent) => ({
      id: agent.id,
      title: macAgentOf(agent.id)?.planText ?? "Your Claude plan",
      hint: agent.id === "codex" ? "As Codex reported it to this app" : "As Claude Code reported it in the last run here",
      windows: shownWindows(agent.limits ?? [], now),
    }))
    .filter((section) => section.windows.length > 0);
}

/** "Antigravity quota reached · resets 3:40 PM": while the agent's `quota` window holds; null otherwise. */
export function quotaText(agent: Pick<MacAgentStatus, "name" | "limits">, now: Date = new Date(), timeZone?: string): string | null {
  const quota = (agent.limits ?? []).find((window) => window.window === "quota" && Date.parse(window.resetsAt) > now.getTime());
  if (!quota) return null;
  return `${agent.name} quota reached · ${resetsText(quota.resetsAt, now, timeZone)}`;
}

/** What the person is told before Antigravity turns on for this account on this Mac (D19's Antigravity row). */
export const ANTIGRAVITY_NOTICE =
  "Google’s terms don’t support third-party apps like Otterflo on personal Google plans. Google may suspend an account it thinks breaks them, and the Google account is yours.";

/** A code the app refused as not a code (`invalid`). */
export const ANTIGRAVITY_NOT_A_CODE = "That doesn’t look like Google’s code. Copy the whole code, then paste it here again.";

/**
 * D19's Antigravity row, the step the person is at: turn it on (after the notice), install the
 * pinned `agy`, or sign in with Google. Once signed in it has no row: it is a "Runs with" line.
 */
export type AntigravityRow =
  | { step: "off"; title: string; detail: string; problem: null }
  | {
      step: "install";
      title: string;
      detail: string;
      action: "Install" | "Update" | "Try again";
      installing: boolean;
      /** Why the last install didn't work, for the card's alert line. */
      problem: string | null;
    }
  | {
      step: "signIn";
      state: Exclude<AntigravitySignIn["state"], "signedIn">;
      title: string;
      detail: string;
      action: "Sign in with Google" | "Try again";
      /** Starting, or checking the code: the button is busy. */
      busy: boolean;
      /** While waiting for the code: the code field, and "Open the page again". */
      code: boolean;
      /** Google's sign-in page (https only), for "Open the page again". */
      url: string | null;
      problem: string | null;
    };

/** Antigravity's row on D19's card, or null: the app doesn't offer Antigravity, or it is signed in. */
export function antigravityRow(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): AntigravityRow | null {
  const agent = macAgents(macRuns).find((candidate) => candidate.id === ANTIGRAVITY_ID);
  const setup = agent?.antigravity;
  if (!agent || !setup) return null;
  if (!setup.enabled) {
    return { step: "off", title: agent.name, detail: "Use Google’s Antigravity on your own Google plan, for chats you type yourself.", problem: null };
  }
  if (!agent.installed) {
    const install = agent.install as AdapterInstall | undefined;
    const installing = install?.state === "installing";
    const failed = install?.state === "failed";
    const version = install?.version ? `agy ${install.version}` : "agy";
    const progress = installing && typeof install?.progress === "number" ? ` ${Math.round(Math.min(100, Math.max(0, install.progress)))}%` : "";
    return {
      step: "install",
      title: install?.update ? `${agent.name} needs an update` : `${agent.name} isn’t installed`,
      detail: installing
        ? `Downloading ${version} from Google…${progress}`
        : `Otterflo downloads Google’s ${version} and checks it before use. It updates only with Otterflo.`,
      action: failed ? "Try again" : install?.update ? "Update" : "Install",
      installing,
      problem: failed ? install?.message?.trim() || `${agent.name} couldn’t be installed.` : null,
    };
  }
  const signIn = setup.signIn;
  if (signIn.state === "signedIn") return null;
  const code = signIn.state === "waitingForCode" || signIn.state === "verifying";
  return {
    step: "signIn",
    state: signIn.state,
    title: `Sign in to ${agent.name}`,
    detail: code
      ? "Google’s sign-in opened in your browser. When it shows a code, paste it here."
      : "With your Google account, in a profile of Otterflo’s own on this Mac. Otterflo never sees your Google login.",
    action: signIn.state === "failed" ? "Try again" : "Sign in with Google",
    busy: signIn.state === "starting" || signIn.state === "verifying",
    code,
    url: code && signIn.url && /^https:\/\//i.test(signIn.url) ? signIn.url : null,
    problem: signIn.state === "failed" ? signIn.message?.trim() || `Signing in to ${agent.name} didn’t work.` : null,
  };
}

/** Why the code wasn't taken: not a code (`invalid`), else the app's own words (`sign_in_failed`). */
export function antigravityCodeProblem(error: unknown): string {
  return bridgeErrorCode(error) === "invalid" ? ANTIGRAVITY_NOT_A_CODE : bridgeErrorMessage(error, "Signing in to Antigravity didn’t work. Try again.");
}

/** Whether the card is waiting on the app (an install, or Antigravity's sign-in): it reads the card again sooner. */
export function macRunsBusy(macRuns: Partial<Pick<MacRuns, "claudeCode" | "agents">> | null | undefined): boolean {
  return macAgents(macRuns).some(
    (agent) => agent.install?.state === "installing" || agent.antigravity?.signIn.state === "starting" || agent.antigravity?.signIn.state === "verifying",
  );
}
