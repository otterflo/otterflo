import { agentDisplayName, canStartAgent, unavailableText, type AgentEntry } from "@/lib/agents";
import { presenceOf, providerLabel } from "./status";
import type { Runner, RunnerPresence, Where } from "./types";

/*
 * Where a run goes (W102): Otterflo cloud, or one of the workspace's remote runners. Each choice
 * that can't take this run says why, with the API's own sentence as the full reason
 * (contracts/remote-runners.md, "Where a run goes", the 400s), so the picker refuses what the API
 * would. Owners and admins only: members get no runners, so their only place is Otterflo cloud.
 * Plain functions, tested on their own (__tests__/where.test.ts).
 */

export const CLOUD: Where = "cloud";

export const runnerWhere = (runnerId: string): Where => `runner:${runnerId}`;

/** The runner id in `runner:<id>`, or null for anywhere else. */
export function runnerIdOf(where: string | null | undefined): string | null {
  return where?.startsWith("runner:") ? where.slice("runner:".length) || null : null;
}

/** A stored or typed value as a Where: `runner:<id>` stays, anything else is the cloud. */
export function asWhere(value: string | null | undefined): Where {
  const id = runnerIdOf(value);
  return id ? runnerWhere(id) : CLOUD;
}

/** Why a place can't take this run: a few words beside it, and the whole reason. */
export interface WhereReason {
  /** What to change: connect it, put the agent there, or pick another model. */
  kind: "never" | "agent" | "model" | "cloud";
  short: string;
  full: string;
}

/** The agent of the run, as the agents list sends it. */
export type WhereAgent = Pick<AgentEntry, "id" | "name" | "kind" | "available" | "enabled" | "unavailableReason" | "personalSignIn">;

/** The run's model. */
export interface WhereModel {
  provider: string;
  id: string;
}

/** The workspace's model providers: the included row says which models are the deployment's. */
export type WhereProviders = ReadonlyArray<{ provider: string; included?: boolean }>;

export interface WhereContext {
  agent: WhereAgent | null | undefined;
  model: WhereModel | null | undefined;
  providers: WhereProviders | null | undefined;
}

/** Whether a runner can run an agent: it connected, its image is there, and the registry verified it. */
export function runnerRunsAgent(runner: Pick<Runner, "lastSeenAt" | "serves">, agent: WhereAgent): boolean {
  if (agent.kind === "mcp" || !agent.enabled) return false;
  if (agent.unavailableReason === "unverified") return false;
  return Boolean(runner.lastSeenAt) && runner.serves.agents.includes(agent.id);
}

/** The providers a runner has keys for, as the API lists them in its sentences: "Anthropic, OpenAI", or "none yet". */
export function runnerProviders(runner: Pick<Runner, "serves">): string {
  return runner.serves.models.length ? runner.serves.models.map(providerLabel).join(", ") : "none yet";
}

/**
 * Why a runner can't take this run, or null when it can. The checks and sentences are the API's
 * (RunnerTargetsService): in order, it connected, it has the agent, it has a key for the model.
 * An offline runner still takes runs: they wait for it.
 */
export function runnerReason(runner: Runner, context: WhereContext): WhereReason | null {
  const name = runner.name;
  if (!runner.lastSeenAt) {
    return {
      kind: "never",
      short: "Hasn't connected yet",
      full: `The runner ${name} hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first.`,
    };
  }
  const agent = context.agent;
  if (agent && !runnerRunsAgent(runner, agent)) {
    const agentName = agentDisplayName(agent, { list: true });
    return {
      kind: "agent",
      short: `${agentName} isn't on this machine`,
      full: `${agent.name} can't run on the runner ${name}: its image isn't on that machine.`,
    };
  }
  const model = context.model;
  if (!model || agent?.personalSignIn) return null;
  if (runner.serves.models.includes(model.provider)) return null;
  const has = runnerProviders(runner);
  const workspaceHasProvider = (context.providers ?? []).some((provider) => !provider.included && provider.provider === model.provider);
  if (!workspaceHasProvider) {
    return {
      kind: "model",
      short: "Included models run only on Otterflo's runners",
      full: `${model.id} is one of this deployment's included models, which run only on its own runners. Pick a model the runner ${name} has a key for (${has}).`,
    };
  }
  const label = providerLabel(model.provider);
  return {
    kind: "model",
    short: `No ${label} key on this runner`,
    full: `The runner ${name} has no ${label} key. Add it to the runner's settings, or pick a model it has a key for (${has}).`,
  };
}

/** Why Otterflo cloud can't run the agent, or null when it can. */
export function cloudReason(agent: WhereAgent | null | undefined): WhereReason | null {
  if (!agent || canStartAgent(agent)) return null;
  const text = unavailableText(agent) ?? { short: "Not available", full: `${agent.name} can't start on Otterflo cloud right now.` };
  return { kind: "cloud", short: text.short, full: text.full };
}

export interface WhereOption {
  where: Where;
  kind: "cloud" | "runner";
  /** "Otterflo cloud", or the runner's name. */
  name: string;
  runner: Runner | null;
  /** The runner's presence; null for the cloud. */
  presence: RunnerPresence | null;
  /** Why it can't take this run, or null. */
  reason: WhereReason | null;
}

/** The places a run can go: Otterflo cloud first, then each runner the person may use, by name. */
export function whereOptions(runners: readonly Runner[], context: WhereContext): WhereOption[] {
  const cloud: WhereOption = { where: CLOUD, kind: "cloud", name: "Otterflo cloud", runner: null, presence: null, reason: cloudReason(context.agent) };
  const sorted = [...runners].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return [
    cloud,
    ...sorted.map(
      (runner): WhereOption => ({
        where: runnerWhere(runner.id),
        kind: "runner",
        name: runner.name,
        runner,
        presence: presenceOf(runner),
        reason: runnerReason(runner, context),
      }),
    ),
  ];
}

/**
 * Where the run goes: the place picked when it can take the run, else the first that can (the
 * cloud first). The picked place stays when nothing can, so the API says why. Derived at each
 * render, never stored: a runner list that hasn't loaded yet doesn't overwrite the choice.
 */
export function settleWhere(options: readonly WhereOption[], wanted: Where | null | undefined, { loaded = true }: { loaded?: boolean } = {}): Where {
  const picked = options.find((option) => option.where === wanted);
  if (picked && !picked.reason) return picked.where;
  // Before the runners load, a runner picked earlier stays picked, so a slow list doesn't move the run.
  if (wanted && !picked && runnerIdOf(wanted) && !loaded) return wanted;
  return options.find((option) => !option.reason)?.where ?? (picked ? picked.where : CLOUD);
}

/** Whether an agent can start somewhere the person may send it: Otterflo cloud or one of their runners. */
export function canStartSomewhere(agent: WhereAgent, runners: readonly Runner[]): boolean {
  return canStartAgent(agent) || runners.some((runner) => runnerRunsAgent(runner, agent));
}

/**
 * The hint under a runner a model keeps out (W102, the task's Start menu): "Pick a model it has a
 * key for (OpenAI, local) to use Build server". Null when no runner waits on the model.
 */
export function modelHint(options: readonly WhereOption[]): string | null {
  const blocked = options.find((option) => option.reason?.kind === "model" && option.runner);
  if (!blocked?.runner) return null;
  const has = blocked.runner.serves.models.length ? blocked.runner.serves.models.map(hintProvider).join(", ") : null;
  return has ? `Pick a model it has a key for (${has}) to use ${blocked.name}` : `Add a model key to ${blocked.name} to use it`;
}

const hintProvider = (provider: string) => (provider === "openai-compatible" ? "local" : providerLabel(provider));

/** The `where` of a start: the runner's, or nothing for the cloud (the API's default). */
export function whereInput(where: Where): `runner:${string}` | undefined {
  return runnerIdOf(where) ? (where as `runner:${string}`) : undefined;
}

/** The place's name for a trigger or a card: "Otterflo cloud", "Priya's Mac", or "a runner" when it isn't listed. */
export function whereName(where: Where | string | null | undefined, runners: readonly Pick<Runner, "id" | "name">[]): string {
  const id = runnerIdOf(where);
  if (!id) return "Otterflo cloud";
  return runners.find((runner) => runner.id === id)?.name ?? "a runner";
}
