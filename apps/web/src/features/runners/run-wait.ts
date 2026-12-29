import { minutesText, presenceOf } from "./status";
import { whereOfSandbox } from "./where";
import { restartModel, type Effort } from "@/lib/effort";
import { ONLINE_SECONDS, RUNNER_GRACE_MINUTES, type Runner } from "./types";

/*
 * A run on a remote runner, while it waits and once it ended because of the runner (W103):
 * "Waiting for Build server · offline 4 min · starts when it's back", the 10 minutes it has before
 * the API ends it, and the API's endings read back ("The runner restarted while …"). Plain
 * functions, tested on their own (__tests__/run-wait.test.ts).
 */

const MINUTE = 60_000;
const GRACE_MS = RUNNER_GRACE_MINUTES * MINUTE;

/** What a run needs for this: its status, when it was made, and the runner it went to. */
export interface RunOnRunner {
  status: string | null | undefined;
  createdAt: string | null | undefined;
  /** `sandbox.runnerId`. */
  runnerId: string | null | undefined;
}

export interface RunnerWait {
  /** "Waiting for Build server", "Build server went offline". */
  title: string;
  /** "offline 4 min · starts when it's back". */
  detail: string;
  /** "ends in 6 min if it stays offline"; null when nothing ends it. */
  deadline: string | null;
  /** How much of its 10 minutes went by, 0 to 1; null without a deadline. */
  elapsed: number | null;
  /** The runner's state: gray for offline or never connected, the agents' color for busy. */
  tone: "offline" | "busy";
}

const whenMs = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

function deadlineText(endsAt: number, now: number, unless: string): { deadline: string; elapsed: number } {
  // Never more than the grace: the server's clock may run a little ahead of the browser's.
  const left = Math.min(GRACE_MS, Math.max(0, endsAt - now));
  const deadline = left < MINUTE ? `ends within a minute ${unless}` : `ends in ${Math.ceil(left / MINUTE)} min ${unless}`;
  return { deadline, elapsed: Math.min(1, Math.max(0, 1 - left / GRACE_MS)) };
}

/**
 * Why a run on a runner hasn't started or carries on in silence, or null when it is just at work.
 * The API ends a queued run 10 minutes after it was made when no runner claimed it, and a claimed
 * run once its runner has been offline for 10 minutes (contracts/remote-runners.md, "Offline").
 * `runner` is null when the person can't see runners (members): the line names no runner then.
 */
export function runnerWait(run: RunOnRunner, runner: Pick<Runner, "name" | "status" | "lastSeenAt"> | null, now: Date = new Date()): RunnerWait | null {
  if (!run.runnerId) return null;
  const at = now.getTime();
  const name = runner?.name ?? null;
  if (run.status === "queued") {
    const created = whenMs(run.createdAt);
    const ends = Number.isFinite(created) ? created + GRACE_MS : null;
    if (!runner) {
      const timing = ends ? deadlineText(ends, at, "if no runner picks it up") : null;
      return { title: "Waiting for its runner", detail: "starts when the runner picks it up", deadline: timing?.deadline ?? null, elapsed: timing?.elapsed ?? null, tone: "offline" };
    }
    const presence = presenceOf(runner);
    if (presence === "online") {
      const timing = ends ? deadlineText(ends, at, `if ${name} doesn't pick it up`) : null;
      return { title: `Waiting for ${name}`, detail: "online · starts when it has room", deadline: timing?.deadline ?? null, elapsed: timing?.elapsed ?? null, tone: "busy" };
    }
    const timing = ends ? deadlineText(ends, at, "if it stays offline") : null;
    const since = presence === "never" ? "not connected yet" : `offline ${minutesText(Math.max(0, at - whenMs(runner.lastSeenAt)))}`;
    return { title: `Waiting for ${name}`, detail: `${since} · starts when it's back`, deadline: timing?.deadline ?? null, elapsed: timing?.elapsed ?? null, tone: "offline" };
  }
  if ((run.status === "running" || run.status === "waiting_approval") && runner && presenceOf(runner) === "offline") {
    const seen = whenMs(runner.lastSeenAt);
    const ends = Number.isFinite(seen) ? seen + ONLINE_SECONDS * 1000 + GRACE_MS : null;
    const timing = ends ? deadlineText(ends, at, "if it stays offline") : null;
    return {
      title: `${name} went offline`,
      detail: `offline ${minutesText(Math.max(0, at - seen))} · carries on when it's back`,
      deadline: timing?.deadline ?? null,
      elapsed: timing?.elapsed ?? null,
      tone: "offline",
    };
  }
  return null;
}

/** How a run on a runner ended, read from the API's message (contracts/remote-runners.md). */
export type RunnerEndingKind = "restarted" | "stopped" | "lost" | "offline" | "not-picked-up" | "removed";

export interface RunnerEnding {
  kind: RunnerEndingKind;
  /** The runner's name, when the message says it. */
  runnerName: string | null;
  /** Whether starting it again on the same runner makes sense: not once the runner is removed. */
  canStartAgain: boolean;
}

const ENDINGS: ReadonlyArray<{ kind: RunnerEndingKind; pattern: RegExp }> = [
  { kind: "restarted", pattern: /^The runner restarted while .+ was working on this run\. Start the run again\.$/ },
  { kind: "lost", pattern: /^The runner (.+) restarted or lost this run\. Start the run again\.$/ },
  { kind: "not-picked-up", pattern: /^The runner (.+) didn't pick up this run within \d+ minutes\.$/ },
  { kind: "removed", pattern: /^The runner (.+) was removed, so this run ended\.$/ },
  { kind: "offline", pattern: /^The runner (.+) is offline\.$/ },
  // A person's own Mac (contracts/remote-runners.md, "When the Mac is away").
  { kind: "offline", pattern: /^(.+) was away for a day, so this run ended\. Start it again, or run it in Otterflo cloud\.$/ },
  { kind: "stopped", pattern: /^The Otterflo app on (.+) quit while .+ was working on this run\. Start the run again\.$/ },
  { kind: "lost", pattern: /^The Otterflo app on (.+) restarted or lost this run\. Start the run again\.$/ },
  { kind: "removed", pattern: /^Run my tasks on this (?:Mac|computer) was turned off on (.+), so this run ended\.$/ },
];

/**
 * A remote runner stopped on purpose (a restart, `docker stop`) ends its runs the way server
 * runners do on a deploy (apps/runner/src/records.rs, `interrupted_message`), so this one counts
 * only for a run that went to a remote runner.
 */
const STOPPED = /^The runner stopped while .+ was working on this run\. It can't pick up where it left off yet, so start the run again\.(?: .*)?$/;

/**
 * The runner's part in a failed run, or null when the run failed for another reason.
 * `onRemoteRunner`: the run went to a remote runner (`sandbox.runnerId`).
 */
export function runnerEnding(error: string | null | undefined, { onRemoteRunner = false }: { onRemoteRunner?: boolean } = {}): RunnerEnding | null {
  const text = error?.trim();
  if (!text) return null;
  for (const { kind, pattern } of ENDINGS) {
    const match = pattern.exec(text);
    if (match) return { kind, runnerName: match[1] ?? null, canStartAgain: kind !== "removed" };
  }
  if (onRemoteRunner && STOPPED.test(text)) return { kind: "stopped", runnerName: null, canStartAgain: true };
  return null;
}

/** "ran 6 min before it ended", from when it started and ended; null when it never started. */
export function ranFor(startedAt: string | null | undefined, finishedAt: string | null | undefined): string | null {
  const started = whenMs(startedAt);
  const finished = whenMs(finishedAt);
  if (!Number.isFinite(started) || !Number.isFinite(finished)) return null;
  return `ran ${minutesText(Math.max(0, finished - started))} before it ended`;
}

/** What a run started with, as far as starting it again needs. */
export interface RunStartSettings {
  agent: { id: string };
  model: { provider: string; id: string };
  sandbox: { kind: string; runnerId?: string; name?: string } | null;
  budget: { maxCostCents: number; maxMinutes: number };
  mode: string;
  /** On Auto, and how hard it worked (contracts/model-routing.md). Older servers leave them out. */
  auto?: boolean;
  effort?: Effort | null;
  /** It planned first (features/chats/plan.ts). */
  planFirst?: boolean;
}

/**
 * The start that runs it again the same way (W103's Start again): the same agent, model (Auto when
 * it ran on Auto), effort, budget and mode, plan first when it was, on the same runner
 * (`runner:<id>`) or Mac (`mac:<id>`), or the same kind of sandbox. The built-in agent on the
 * deployment's own runners has no sandbox and
 * takes no `where`.
 */
export function startAgainInput<Mode extends string>(
  run: RunStartSettings & { mode: Mode },
): { agent: string; model: { provider: string; id: string }; effort?: Effort; where?: string; budget: { maxCostCents: number; maxMinutes: number }; mode: Mode; planFirst?: boolean } {
  const where = whereOfSandbox(run.sandbox);
  return {
    agent: run.agent.id,
    ...restartModel(run),
    ...(where ? { where } : {}),
    budget: { maxCostCents: run.budget.maxCostCents, maxMinutes: run.budget.maxMinutes },
    mode: run.mode,
    ...(run.planFirst ? { planFirst: true } : {}),
  };
}
