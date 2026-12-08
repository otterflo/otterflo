import { presenceOf } from "./status";
import type { Runner, RunnerAccount, RunnerClaudeCode } from "./types";

/*
 * A person's own Mac (W119; contracts/remote-runners.md, "A person's Mac"): the Otterflo app there
 * runs the tasks and chats its person starts with their own agent, on their own plan: Claude Code
 * on their Claude plan, Codex on their ChatGPT plan, or Antigravity on their Google plan, for
 * chats they type only. Only those run there, only its person sends work to it, and a run waits
 * while it sleeps. Plain functions, tested on their own (__tests__/macs.test.ts).
 */

/** An agent a Mac runs: the person's own CLI on their own plan (the API's `MAC_AGENTS`). */
export interface MacAgent {
  /** The agent's id, which is its harness. */
  id: string;
  name: string;
  /** What a run on it costs, in words: "Your Claude plan". */
  planText: string;
  /** It runs on a Mac only for chats the person types themselves, never a task (Antigravity). */
  chatsOnly?: boolean;
  /** Its CLI names no plan (Antigravity's Google sign-in): what D19's "Runs with" says instead. */
  planWords?: string;
  /** `false`: Otterflo cloud never runs it on the person's sign-in, so its waiting run never finishes there (the API's row). */
  cloud?: false;
}

export const MAC_AGENTS: readonly MacAgent[] = [
  { id: "claude-code", name: "Claude Code", planText: "Your Claude plan" },
  { id: "codex", name: "Codex", planText: "Your ChatGPT plan" },
  { id: "antigravity", name: "Antigravity", planText: "Your Google plan", chatsOnly: true, planWords: "Google plan", cloud: false },
];

/** The kind of run a place is picked for: a task's, or a chat message the person types. */
export type MacRunKind = "task" | "chat";

/** The first agent a Mac ran, and the one a Mac's run is when it doesn't say: Claude Code. */
export const MAC_AGENT_ID = "claude-code";

/** The Mac agent of an agent id, or undefined for one a Mac doesn't run. */
export function macAgentOf(id: string | null | undefined): MacAgent | undefined {
  return MAC_AGENTS.find((agent) => agent.id === id);
}

/** `mac:<id>`: where a run on that Mac goes. */
export const macWhere = (runnerId: string): `mac:${string}` => `mac:${runnerId}`;

/** The Mac id in `mac:<id>`, or null for anywhere else. */
export function macIdOf(where: string | null | undefined): string | null {
  return where?.startsWith("mac:") ? where.slice("mac:".length) || null : null;
}

/** Whether an agent runs on a Mac: Claude Code, Codex and Antigravity (chats only). */
export function runsOnMac(agent: { id?: string | null } | null | undefined): boolean {
  return Boolean(macAgentOf(agent?.id));
}

/** Why a Mac can't take a run, as the API words it (contracts/remote-runners.md, "Where a run goes"). */
export interface MacReason {
  /** `chats`: the agent runs on a Mac only for chats the person types (Antigravity), and this is a task. */
  kind: "never" | "agent" | "away" | "chats";
  short: string;
  full: string;
}

/** The API's refusal of any start but a chat its person types, for a chats-only agent ("Where a run goes", check 0). */
export const chatsOnlyText = (agentName: string) => `${agentName} runs on your computer only for chats you type yourself.`;

/**
 * Why a chats-only agent (Antigravity) can't take this kind of run anywhere, or null: it runs
 * on a Mac for chats the person types, and never in Otterflo cloud or on a runner. The API
 * checks it first, before any Mac, so it is the same on every Mac.
 */
export function chatsOnlyReason(agent: { id?: string | null; name?: string | null } | null | undefined, kind: MacRunKind): MacReason | null {
  const onMac = macAgentOf(agent?.id);
  if (!onMac?.chatsOnly || kind === "chat") return null;
  return { kind: "chats", short: "Chats only", full: chatsOnlyText(onMac.name) };
}

/**
 * Why the person's Mac can't take a run of this agent now (Claude Code when none is named), or
 * null when it can: the agent takes only chats there and this is a task (`kind`, a task when
 * not said), it never connected, the app there didn't find the agent, or it is asleep (W119:
 * "Alex's Mac is asleep. Wake it to use it."). The API would take a run for an away Mac and
 * keep it waiting; the picker doesn't offer one.
 */
export function macReason(
  mac: Pick<Runner, "name" | "status" | "lastSeenAt" | "serves">,
  agent: { id?: string | null } | null | undefined = { id: MAC_AGENT_ID },
  kind: MacRunKind = "task",
): MacReason | null {
  const chatsOnly = chatsOnlyReason(agent, kind);
  if (chatsOnly) return chatsOnly;
  const name = mac.name;
  if (!mac.lastSeenAt) {
    return {
      kind: "never",
      short: "Hasn't connected yet",
      full: `${name} hasn't connected yet. Turn on Run my tasks on this computer in the Otterflo app there.`,
    };
  }
  const onMac = macAgentOf(agent?.id ?? MAC_AGENT_ID) ?? MAC_AGENTS[0]!;
  if (!mac.serves.agents.includes(onMac.id)) {
    return {
      kind: "agent",
      short: `${onMac.name} isn’t set up there`,
      full: `The Otterflo app on ${name} didn't find ${onMac.name} and its ACP adapter. Set them up there, then try again.`,
    };
  }
  if (presenceOf(mac) !== "online") return { kind: "away", short: "Asleep", full: asleepText(name) };
  return null;
}

/** W119's line under an away Mac in the picker. */
export const asleepText = (name: string) => `${name} is asleep. Wake it to use it.`;

/** "max" → "Max": the plan as Claude Code names it, with a capital. */
export function planName(plan: string | null | undefined): string | null {
  const text = plan?.trim();
  if (!text) return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A Mac's account for an agent: its `accounts` entry, or, from an older server, Claude Code's `claudeCode`. */
export function macAccountOf(
  mac: Pick<Runner, "claudeCode" | "accounts"> | null | undefined,
  agentId: string = MAC_AGENT_ID,
): (RunnerClaudeCode & Partial<Pick<RunnerAccount, "method">>) | null {
  const account = mac?.accounts?.[agentId];
  if (account) return account;
  return agentId === MAC_AGENT_ID ? (mac?.claudeCode ?? null) : null;
}

/** "Max plan", or "OpenAI API key" for a Codex signed in with the person's own key. */
function planWords(account: (RunnerClaudeCode & { method?: string | null }) | null | undefined): string | null {
  if (account?.method === "apiKey") return "OpenAI API key";
  const plan = planName(account?.plan);
  return plan ? `${plan} plan` : null;
}

/**
 * "Your own Claude Code · Max plan · alex@acme.example", "Your own Codex · Plus plan ·
 * alex@acme.example" (W119), leaving out what the Mac didn't say. An agent whose CLI names no
 * plan or email (Antigravity) says it is signed in: "Your own Antigravity · Signed in".
 */
export function macAccountLine(account: (RunnerClaudeCode & { method?: string | null }) | null | undefined, agentId: string = MAC_AGENT_ID): string {
  const agent = macAgentOf(agentId);
  const name = agent?.name ?? "Claude Code";
  const words = planWords(account) ?? (agent?.planWords && account?.method ? "Signed in" : null);
  return [`Your own ${name}`, words, account?.email?.trim() || null].filter(Boolean).join(" · ");
}

/**
 * "Your Claude Code · Max plan", "Your Codex · OpenAI API key", "Your Antigravity · Google plan ·
 * Chats you type only" (D19's "Runs with"). `agentId` adds what that agent's row says.
 */
export function runsWithText(plan: string | null | undefined, agentName = "Claude Code", method: string | null = null, agentId?: string | null): string {
  const agent = macAgentOf(agentId);
  const words = planWords({ version: null, email: null, plan: plan ?? null, method }) ?? agent?.planWords ?? null;
  return [`Your ${agentName}`, words, agent?.chatsOnly ? "Chats you type only" : null].filter(Boolean).join(" · ");
}

/** A run's sandbox, as the API sends it: a Mac's has its id and name, and the words shown instead of a cost. */
export interface RunSandboxRef {
  kind: string;
  runnerId?: string;
  name?: string;
  /** A Mac's run: "Your Claude plan", "Your OpenAI API key", fixed when it started. Runs from before 2026-11-28 have none. */
  plan?: string;
}

/** Whether a run went to someone's Mac. */
export function isMacRun(run: { sandbox?: RunSandboxRef | null } | null | undefined): boolean {
  return run?.sandbox?.kind === "mac";
}

/** The Mac a run went to: its id, and the name it had when the run started ("Alex's Mac"). */
export function macOfRun(run: { sandbox?: RunSandboxRef | null } | null | undefined): { runnerId: string | null; name: string } | null {
  if (!isMacRun(run)) return null;
  return { runnerId: run!.sandbox!.runnerId ?? null, name: run!.sandbox!.name?.trim() || "their computer" };
}

/** What a run on a Mac costs the workspace: nothing. It's the person's plan (W119). Claude Code's words. */
export const PLAN_COST_TEXT = "Your Claude plan";

/** What a run on a Mac costs, for its agent: "Your Claude plan", "Your ChatGPT plan", "Your Google plan". */
export function planCostText(agentId: string | null | undefined): string {
  return macAgentOf(agentId)?.planText ?? PLAN_COST_TEXT;
}

/**
 * What a run on a Mac shows instead of a cost: the words the API fixed when it started
 * (`sandbox.plan`: "Your OpenAI API key" for a Codex on the person's own key), else its agent's.
 */
export function macPlanText(run: { sandbox?: RunSandboxRef | null; agent?: { id: string } | null } | null | undefined): string {
  return run?.sandbox?.plan?.trim() || planCostText(run?.agent?.id ?? MAC_AGENT_ID);
}

/** The chip teammates see on a Mac's run (W119): "on Alex's Mac". */
export const onMacText = (name: string) => `on ${name}`;

/** A run waiting for its Mac while it is away (W119, "If it went to sleep mid-run"). */
export interface MacWait {
  /** "Waiting for Alex's Mac". */
  title: string;
  /** "Paused at step 3 · picks up when it wakes", or "Starts when it wakes" before it began. */
  detail: string;
}

/**
 * A run on the person's own Mac that waits for it, or null when it doesn't. The run waits while it
 * is queued, running or waiting for an approval and the Mac is away (no heartbeat for a minute).
 * `steps` is how many steps it started. The client doesn't know how many steps a run will take, so
 * the board's "of 5" is left out. Only the Mac's person sees its presence; others get null.
 */
export function macWait(
  run: { status: string | null | undefined },
  mac: Pick<Runner, "name" | "status" | "lastSeenAt"> | null,
  steps: number,
): MacWait | null {
  if (!mac) return null;
  const active = run.status === "queued" || run.status === "running" || run.status === "waiting_approval";
  if (!active || presenceOf(mac) === "online") return null;
  const title = `Waiting for ${mac.name}`;
  if (steps > 0) return { title, detail: `Paused at step ${steps} · picks up when it wakes` };
  return { title, detail: "Starts when it wakes" };
}

/** What W119's "Finish in Otterflo cloud" needs: who looks, whose run it is, the Mac, and the run's agent in the cloud. */
export interface FinishInCloudContext {
  viewerId: string;
  /** The person the run acts for. */
  startedBy: string;
  mac: Pick<Runner, "whenAway"> | null;
  /** The run's agent: one that runs only on a Mac (Antigravity) never finishes in the cloud. */
  agentId?: string | null;
  /** The agents list's entry for the run's agent: whether Otterflo cloud can run it. */
  cloudAgent: { available: boolean; enabled: boolean; models: readonly unknown[] } | null | undefined;
}

/**
 * Whether the waiting run offers "Finish in Otterflo cloud" and "Wait": to its own person only,
 * when their Mac asks ("If this Mac sleeps: Ask me to finish in the cloud", D19), and when the
 * cloud can run the run's agent now (it is available here and has a model: the workspace's key).
 * Codex isn't verified in the cloud yet, so a Codex run on a Mac never offers it; Antigravity
 * runs only on the Mac (the API's `cloud: false`), so its run never does.
 */
export function canFinishInCloud(context: FinishInCloudContext): boolean {
  if (context.viewerId !== context.startedBy || !context.mac) return false;
  if (macAgentOf(context.agentId)?.cloud === false) return false;
  if ((context.mac.whenAway ?? "ask") !== "ask") return false;
  const agent = context.cloudAgent;
  return Boolean(agent && agent.available && agent.enabled && agent.models.length > 0);
}

/** W119's footnote under the choice: the cloud spends the workspace's keys, not the person's plan. */
export const cloudCostText = (workspaceName: string) => `The cloud uses ${workspaceName}’s keys, so it costs ${workspaceName}, not your plan`;
