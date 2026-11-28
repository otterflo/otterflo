import { presenceOf } from "./status";
import type { Runner, RunnerClaudeCode } from "./types";

/*
 * A person's own Mac (W119; contracts/remote-runners.md, "A person's Mac"): the Otterflo app there
 * runs the tasks and chats its person starts with their own Claude Code, on their own Claude plan.
 * Only Claude Code runs there, only its person sends work to it, and a run waits while it sleeps.
 * Plain functions, tested on their own (__tests__/macs.test.ts).
 */

/** The one agent a Mac runs: the person's own Claude Code. */
export const MAC_AGENT_ID = "claude-code";

/** `mac:<id>`: where a run on that Mac goes. */
export const macWhere = (runnerId: string): `mac:${string}` => `mac:${runnerId}`;

/** The Mac id in `mac:<id>`, or null for anywhere else. */
export function macIdOf(where: string | null | undefined): string | null {
  return where?.startsWith("mac:") ? where.slice("mac:".length) || null : null;
}

/** Whether an agent runs on a Mac: Claude Code only. */
export function runsOnMac(agent: { id?: string | null } | null | undefined): boolean {
  return agent?.id === MAC_AGENT_ID;
}

/** Why a Mac can't take a run, as the API words it (contracts/remote-runners.md, "Where a run goes"). */
export interface MacReason {
  kind: "never" | "agent" | "away";
  short: string;
  full: string;
}

/**
 * Why the person's Mac can't take a run now, or null when it can: it never connected, the app there
 * found no Claude Code, or it is asleep (W119: "Alex's Mac is asleep. Open the lid to use it.").
 * The API would take a run for an away Mac and keep it waiting; the picker doesn't offer one.
 */
export function macReason(mac: Pick<Runner, "name" | "status" | "lastSeenAt" | "serves">): MacReason | null {
  const name = mac.name;
  if (!mac.lastSeenAt) {
    return {
      kind: "never",
      short: "Hasn't connected yet",
      full: `${name} hasn't connected yet. Turn on Run my tasks on this Mac in the Otterflo app there.`,
    };
  }
  if (!mac.serves.agents.includes(MAC_AGENT_ID)) {
    return {
      kind: "agent",
      short: "Claude Code isn’t set up there",
      full: `The Otterflo app on ${name} didn't find Claude Code and its ACP adapter. Set them up there, then try again.`,
    };
  }
  if (presenceOf(mac) !== "online") return { kind: "away", short: "Asleep", full: asleepText(name) };
  return null;
}

/** W119's line under an away Mac in the picker. */
export const asleepText = (name: string) => `${name} is asleep. Open the lid to use it.`;

/** "max" → "Max": the plan as Claude Code names it, with a capital. */
export function planName(plan: string | null | undefined): string | null {
  const text = plan?.trim();
  if (!text) return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Your own Claude Code · Max plan · alex@acme.example" (W119), leaving out what the Mac didn't say. */
export function macAccountLine(claudeCode: RunnerClaudeCode | null | undefined): string {
  const plan = planName(claudeCode?.plan);
  return ["Your own Claude Code", plan ? `${plan} plan` : null, claudeCode?.email?.trim() || null].filter(Boolean).join(" · ");
}

/** "Your Claude Code · Max plan" (D19's "Runs with"). */
export function runsWithText(plan: string | null | undefined): string {
  const name = planName(plan);
  return name ? `Your Claude Code · ${name} plan` : "Your Claude Code";
}

/** A run's sandbox, as the API sends it: a Mac's has its id and name. */
export interface RunSandboxRef {
  kind: string;
  runnerId?: string;
  name?: string;
}

/** Whether a run went to someone's Mac. */
export function isMacRun(run: { sandbox?: RunSandboxRef | null } | null | undefined): boolean {
  return run?.sandbox?.kind === "mac";
}

/** The Mac a run went to: its id, and the name it had when the run started ("Alex's Mac"). */
export function macOfRun(run: { sandbox?: RunSandboxRef | null } | null | undefined): { runnerId: string | null; name: string } | null {
  if (!isMacRun(run)) return null;
  return { runnerId: run!.sandbox!.runnerId ?? null, name: run!.sandbox!.name?.trim() || "their Mac" };
}

/** What a run on a Mac costs the workspace: nothing. It's the person's plan (W119). */
export const PLAN_COST_TEXT = "Your Claude plan";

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

/** What W119's "Finish in Otterflo cloud" needs: who looks, whose run it is, the Mac, and Claude Code in the cloud. */
export interface FinishInCloudContext {
  viewerId: string;
  /** The person the run acts for. */
  startedBy: string;
  mac: Pick<Runner, "whenAway"> | null;
  /** The agents list's Claude Code entry: whether Otterflo cloud can run it. */
  cloudAgent: { available: boolean; enabled: boolean; models: readonly unknown[] } | null | undefined;
}

/**
 * Whether the waiting run offers "Finish in Otterflo cloud" and "Wait": to its own person only,
 * when their Mac asks ("If this Mac sleeps: Ask me to finish in the cloud", D19), and when the
 * cloud can run Claude Code now (it is available here and has a model: the workspace's key).
 */
export function canFinishInCloud(context: FinishInCloudContext): boolean {
  if (context.viewerId !== context.startedBy || !context.mac) return false;
  if ((context.mac.whenAway ?? "ask") !== "ask") return false;
  const agent = context.cloudAgent;
  return Boolean(agent && agent.available && agent.enabled && agent.models.length > 0);
}

/** W119's footnote under the choice: the cloud spends the workspace's keys, not the person's plan. */
export const cloudCostText = (workspaceName: string) => `The cloud uses ${workspaceName}’s keys, so it costs ${workspaceName}, not your plan`;
