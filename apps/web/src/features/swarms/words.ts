import {
  GOING_STATES,
  isHiddenHelper,
  type Helper,
  type HelperRow,
  type HelperReview,
  type HelperState,
  type PlaceBillingRef,
  type StartCard,
  type SwarmEstimate,
} from "./types";

/*
 * What screens say about a lead and the subagents it started (contracts/agent-swarms.md, "What
 * people see" and "Screen words"). People read "subagents", one word, as Claude Code says it:
 * "Claude Code started 3 subagents", "the 3 subagents Claude Code started", "Started from DEV-12".
 * "Agent" stays the word for any agent (Claude Code, Codex, Otterflo's own), and a lead is named
 * by its agent. Never helper, swarm, raft or sandbox.
 */

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** "$1.40", always with cents, as the contract writes money: "$1.40 of $5.00". */
export function money(cents: number): string {
  return `$${(Math.max(0, Math.round(cents)) / 100).toFixed(2)}`;
}

/** "1 subagent", "3 subagents". */
export function agentsText(count: number): string {
  return `${count} ${count === 1 ? "subagent" : "subagents"}`;
}

/** "Claude Code started 3 subagents". */
export function startedTitle(leadAgent: string, total: number): string {
  return `${leadAgent} started ${agentsText(total)}`;
}

/** How a row reads: its state's words, more about it, and how it looks. */
export type RowTone = "muted" | "working" | "waiting" | "review" | "failing" | "failed" | "done";

export interface RowWords {
  /** "Working", "Needs you", "Ready for review", "PR open", "Done". */
  label: string;
  /** What follows it: "14 steps · Edit PricingTable.tsx", "git_push", "3 files +142 −8", "checks failing". */
  detail: string | null;
  tone: RowTone;
  /** A Ready for review row has Review, which opens that run's own review. */
  review: boolean;
}

/** Files its person hasn't kept or rewound yet. */
export function filesLeft(review: HelperReview | null): number {
  if (!review) return 0;
  return Math.max(0, review.files - review.kept - review.rewound);
}

/** `+142 −8`, with a real minus. */
/** "otterflo/DEV-12-annual-plan-toggle into main · by sam-taylor": what a merge card merges into what, and who opened it. */
export function mergeBranchesText(pull: { headBranch: string | null; baseBranch: string | null; author: string | null }): string | null {
  if (!pull.baseBranch) return null;
  const branches = pull.headBranch ? `${pull.headBranch} into ${pull.baseBranch}` : `Into ${pull.baseBranch}`;
  return pull.author ? `${branches} · by ${pull.author}` : branches;
}

export function linesText(lines: { added: number; removed: number } | null): string | null {
  return lines ? `+${lines.added} −${lines.removed}` : null;
}

function filesText(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

/**
 * A finished agent: what is left of it (its review's files, its pull request and checks), or
 * Done once every file is reviewed or its pull request merged.
 */
function finishedWords(helper: Pick<Helper, "review">): RowWords {
  const review = helper.review;
  const pr = review?.pullRequest ?? null;
  if (pr && pr.state === "merged") return { label: "Done", detail: null, tone: "done", review: false };
  if (pr && pr.state === "open") {
    if (pr.checks === "failing") return { label: "PR open", detail: "checks failing", tone: "failing", review: false };
    if (pr.checks === "pending") return { label: "PR open", detail: "checks running", tone: "muted", review: false };
    if (pr.checks === "passing") return { label: "PR open", detail: "checks passing", tone: "muted", review: false };
    return { label: "PR open", detail: null, tone: "muted", review: false };
  }
  const left = filesLeft(review);
  if (left > 0) {
    const detail = [filesText(left), linesText(review?.lines ?? null)].filter(Boolean).join(" ");
    return { label: "Ready for review", detail, tone: "review", review: true };
  }
  if (pr && pr.state === "closed") return { label: "PR closed", detail: null, tone: "muted", review: false };
  return { label: "Done", detail: null, tone: "done", review: false };
}

/**
 * A row's words, from the helper's state and records only (never from reading the agent's text).
 * `person`: whom its cards wait for; "Needs you" when that is the viewer.
 */
export function rowWords(helper: Pick<Helper, "state" | "progress" | "waitingFor" | "review">, person: { name: string; isViewer: boolean } | null = null): RowWords {
  switch (helper.state) {
    case "pending":
      return { label: "Waiting for a place", detail: null, tone: "muted", review: false };
    case "queued": {
      const wait = helper.waitingFor;
      const detail =
        wait?.kind === "place" && wait.name
          ? `waiting for ${wait.name}`
          : wait?.kind === "sign_in" && wait.agent
            ? `${wait.agent} needs signing in`
            : null;
      return { label: "Starting", detail, tone: "muted", review: false };
    }
    case "working": {
      const steps = helper.progress?.steps ?? 0;
      const detail = [steps > 0 ? `${steps} ${steps === 1 ? "step" : "steps"}` : null, helper.progress?.lastStep ?? null].filter(Boolean).join(" · ");
      return { label: "Working", detail: detail || null, tone: "working", review: false };
    }
    case "needs_person": {
      const tool = helper.waitingFor?.kind === "approval" ? helper.waitingFor.tool : null;
      const label = !person || person.isViewer ? "Needs you" : `Needs ${firstName(person.name)}`;
      return { label, detail: tool || null, tone: "waiting", review: false };
    }
    case "finished":
      return finishedWords(helper);
    case "failed":
      return { label: "Failed", detail: null, tone: "failed", review: false };
    case "stopped":
      return { label: "Stopped", detail: null, tone: "muted", review: false };
  }
}

/** The row's words in one line: "Working · 14 steps · Edit PricingTable.tsx". */
export function rowText(words: RowWords): string {
  return words.detail ? `${words.label} · ${words.detail}` : words.label;
}

export function isGoing(state: HelperState | null | undefined): boolean {
  return Boolean(state && (GOING_STATES as readonly string[]).includes(state));
}

/** Agents still going (hidden ones included, when the API says how they are). */
export function goingCount(rows: readonly HelperRow[]): number {
  return rows.filter((row) => isGoing(row.state)).length;
}

/** Agents whose card waits for the person now: the only "needs you" an agent has. */
export function needsYouCount(rows: readonly HelperRow[]): number {
  return rows.filter((row) => !isHiddenHelper(row) && row.state === "needs_person").length;
}

/** The agents card's header count: "2 need you", or nothing. */
export function needsYouText(count: number): string | null {
  return count > 0 ? `${count} ${count === 1 ? "needs" : "need"} you` : null;
}

/** Ready for review rows, for Review all. */
export function readyForReview(rows: readonly HelperRow[]): Helper[] {
  return rows.filter((row): row is Helper => !isHiddenHelper(row) && rowWords(row).review);
}

/** "Waiting for 2 of 3 subagents": a lead whose turn ended while its subagents work. */
export function waitingLine(going: number, total: number): string {
  return `Waiting for ${going} of ${agentsText(total)}`;
}

/** "Waiting on 2 of 5": a standing lead's state in Chats. */
export function waitingOnText(going: number, total: number): string {
  return `Waiting on ${going} of ${total}`;
}

/** "22 min", or "1 h 5 min". */
export function minutesText(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * The pool's line in the card's footer: what the lead and its subagents spent of the lead's budget.
 * "$1.40 of $5.00 · 22 of 60 min"; a pool without money (a plan's) says the minutes only.
 */
export function poolLine(pool: { spentCents: number; maxCostCents: number; spentMinutes: number; maxMinutes: number }): string {
  const parts: string[] = [];
  if (pool.maxCostCents > 0) parts.push(`${money(pool.spentCents)} of ${money(pool.maxCostCents)}`);
  if (pool.maxMinutes > 0) parts.push(`${Math.round(pool.spentMinutes)} of ${Math.round(pool.maxMinutes)} min`);
  return parts.join(" · ");
}

/** What the subagents may still spend: "Up to $3.60 and 45 min for 3 subagents". */
export function reservedLine(reserved: { cents: number; minutes: number }, going: number): string | null {
  if (going === 0 || (reserved.cents <= 0 && reserved.minutes <= 0)) return null;
  const parts = [reserved.cents > 0 ? money(reserved.cents) : null, reserved.minutes > 0 ? `${Math.round(reserved.minutes)} min` : null].filter(Boolean);
  return `Up to ${parts.join(" and ")} for ${agentsText(going)}`;
}

/** Who pays at a place: "on Acme's keys", "on your Claude plan". */
export function billingWords(billing: PlaceBillingRef | null, workspaceName: string, planName?: string | null): string | null {
  if (!billing) return null;
  if (billing.model === "plan") return planName ? `on your ${planName}` : "on your own plan";
  if (billing.model === "keys") return `on ${workspaceName}'s keys`;
  return null;
}

/**
 * The estimate in words ("Where helpers run"): "Up to 4 subagents · up to $4.00 and 60 minutes ·
 * in Otterflo cloud on Acme's keys · up to 60 of the 540 included minutes left this month".
 * A plan's: "… · on your Claude plan · 3 sessions at once with this one".
 */
export function estimateLine(estimate: SwarmEstimate, workspaceName: string): string {
  const parts: string[] = [`Up to ${agentsText(estimate.helpers)}`];
  const spend = [estimate.maxCostCents > 0 ? money(estimate.maxCostCents) : null, estimate.maxMinutes > 0 ? `${estimate.maxMinutes} minutes` : null].filter(Boolean);
  if (spend.length) parts.push(`up to ${spend.join(" and ")}`);
  if (estimate.plan) {
    parts.push(`on your ${estimate.plan.name}`);
    if (estimate.plan.sessionsAtOnce > 1) parts.push(`${estimate.plan.sessionsAtOnce} sessions at once with this one`);
  } else if (estimate.places.length === 1) {
    const place = estimate.places[0]!;
    parts.push([`in ${place.name}`, billingWords(place.billing, workspaceName)].filter(Boolean).join(" "));
  } else if (estimate.places.length > 1) {
    parts.push(estimate.places.map((place) => `${place.helpers} in ${place.name}`).join(", "));
  }
  if (!estimate.plan && estimate.sandboxMinutes > 0 && estimate.includedMinutesLeft !== null) {
    parts.push(`up to ${estimate.sandboxMinutes} of the ${estimate.includedMinutesLeft} included minutes left this month`);
  }
  return parts.join(" · ");
}

/** The start card's question: "Start 3 subagents?". */
export function startQuestion(count: number): string {
  return `Start ${agentsText(count)}?`;
}

/**
 * The start card's one sentence: "Up to $3.00 and 45 minutes of Otterflo cloud time, from this
 * run's $5.00 and 60 minutes." Null when the card doesn't say what they may spend.
 */
export function startSummary(card: Pick<StartCard, "estimate" | "pool" | "plan">): string | null {
  const estimate = card.estimate;
  if (!estimate) return null;
  const spend = [estimate.maxCostCents > 0 && !card.plan ? money(estimate.maxCostCents) : null, estimate.maxMinutes > 0 ? `${estimate.maxMinutes} minutes` : null].filter(Boolean);
  if (spend.length === 0) return null;
  const onlyPlace = estimate.places.length === 1 ? estimate.places[0]!.name : null;
  const where = card.plan ? ` on your ${card.plan.name}` : estimate.sandboxMinutes > 0 && onlyPlace === "Otterflo cloud" ? " of Otterflo cloud time" : onlyPlace ? ` in ${onlyPlace}` : "";
  const pool = card.pool ? [card.pool.maxCostCents > 0 && !card.plan ? money(card.pool.maxCostCents) : null, card.pool.maxMinutes > 0 ? `${card.pool.maxMinutes} minutes` : null].filter(Boolean) : [];
  return `Up to ${spend.join(" and ")}${where}${pool.length ? `, from this run's ${pool.join(" and ")}` : ""}.`;
}

/** The plan warning ("Plans"): one plan's limits shared by several sessions. */
export function planWarning(plan: { name: string; sessionsAtOnce: number }, agents: number): string {
  const sessions = plan.sessionsAtOnce > 0 ? plan.sessionsAtOnce : agents + 1;
  return `This runs ${agentsText(agents)} on your ${plan.name} at once, with this run: ${sessions} sessions drawing on one plan's 5-hour limit.`;
}

/** "/Finance and sam@acme.example", "a, b and c". */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * The private-context line ("A private chat starting team tasks"): "This chat used /Finance and
 * sam@acme.example, which some of Sales can't open. Everyone on Sales will see these 3 tasks and
 * what the subagents do on them."
 */
export function privateContextLine(context: NonNullable<StartCard["privateContext"]>, tasks: number): string {
  if (context.text) return context.text;
  const team = context.team ?? "the team";
  const used = context.used.length ? `This chat used ${listText(context.used)}, which some of ${team} can't open. ` : "";
  const these = tasks === 1 ? "this task and what the subagent does on it" : `these ${tasks} tasks and what the subagents do on them`;
  return `${used}Everyone on ${team} will see ${these}.`;
}

/** The stop confirm: "Stop Claude Code and the 3 subagents it started?". */
export function stopQuestion(leadAgent: string, going: number): string {
  return going === 1 ? `Stop ${leadAgent} and the subagent it started?` : `Stop ${leadAgent} and the ${going} subagents it started?`;
}

/** A row the reader can't see: "A run in Sales". */
export function hiddenRowText(team: string): string {
  return team ? `A run in ${team}` : "A run you can't see";
}

/** Where a helper task was started from: "DEV-12", or "a chat for Alex Morgan". */
export function startedFromPlace(from: { leadTaskId: string | null; startedFor: string | null }): string {
  if (from.leadTaskId) return from.leadTaskId;
  return from.startedFor ? `a chat for ${from.startedFor}` : "a chat";
}

/** A helper task's line: "Started from DEV-12", or "Started from a chat for Alex Morgan". */
export function startedFromText(from: { leadTaskId: string | null; startedFor: string | null }): string {
  return `Started from ${startedFromPlace(from)}`;
}

/** An activity's author: "OpenCode, started by Claude Code for Alex Morgan". */
export function startedByText(agent: string, leadAgent: string, person: string): string {
  return `${agent}, started by ${leadAgent} for ${person}`;
}

/** The Inbox's group: "Claude Code for Alex Morgan · 3 subagents it started". */
export function leadGroupTitle(leadAgent: string, person: string | null, agents: number): string {
  const who = person ? `${leadAgent} for ${person}` : leadAgent;
  return agents > 0 ? `${who} · ${agentsText(agents)} it started` : who;
}

/** A standing lead's state in Chats ("A lead that stays"). */
export type StandingState = { kind: "needs_you" } | { kind: "waiting"; going: number; total: number } | { kind: "working" } | { kind: "idle" };

export function standingWord(state: StandingState): string {
  switch (state.kind) {
    case "needs_you":
      return "Needs you";
    case "waiting":
      return waitingOnText(state.going, state.total);
    case "working":
      return "Working";
    case "idle":
      return "Idle";
  }
}

/** Review all's confirm ("What people see", Review all): "Keep every change Claude Code and its 3 subagents made?". */
export function reviewAllQuestion(decision: "keep" | "rewind", leadAgent: string, agents: number): string {
  const who = agents > 0 ? `${leadAgent} and its ${agentsText(agents)}` : leadAgent;
  return `${decision === "keep" ? "Keep" : "Rewind"} every change ${who} made?`;
}

/** What Review all does to the subagents' tasks, under its question. */
export function reviewAllNote(decision: "keep" | "rewind"): string {
  return decision === "keep"
    ? "Their tasks in review move to Done. Files someone changed since stay as they are. Code goes through its pull requests."
    : "Every file goes back to its version from before, and their tasks in review move to Canceled. Files someone changed since stay as they are. Code goes through its pull requests.";
}

/** "3 on Alex's MacBook Pro, 5 in Otterflo cloud": runs going now, by place. */
export function placesLine(groups: ReadonlyArray<{ name: string; kind: string; count: number }>): string {
  return groups.map((group) => `${group.count} ${group.kind === "cloud" ? "in" : "on"} ${group.name}`).join(", ");
}

/**
 * A lead's row in Usage's top runs: "Started 3 subagents · $4.12 in all", what its whole tree cost
 * beside its own. Null for a run that started none.
 */
export function treeCostLine(run: { helpers: number; treeCostCents: number; costCents: number }): string | null {
  if (!(run.helpers > 0)) return null;
  const started = `Started ${agentsText(run.helpers)}`;
  return run.treeCostCents > run.costCents ? `${started} · ${money(run.treeCostCents)} in all` : started;
}
