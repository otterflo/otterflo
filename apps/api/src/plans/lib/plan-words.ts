// Plan first (contracts/agent-runs.md, "Plan first"): what `propose_plan` takes and the words an
// agent and its person read. Framework-free.

export const PLAN_TOOL = 'propose_plan';

export const MAX_PLAN_SUMMARY_CHARS = 2_000;
export const MAX_PLAN_STEPS = 30;
export const MAX_PLAN_STEP_CHARS = 500;
export const MAX_PLAN_DETAILS_CHARS = 20_000;
/** A card's title and details, as the MCP server's cards keep them (contracts/agent-runs.md, "Approvals"). */
const MAX_TITLE_CHARS = 80;
const MAX_DETAILS_CHARS = 240;

/** What an agent proposes. */
export interface PlanInput {
  summary: string;
  steps: string[];
  details?: string | null;
}

/**
 * The tool's description: it tells any agent, Claude Code included, how plan first works, so no
 * agent needs a prompt of its own for it.
 */
export const PLAN_TOOL_DESCRIPTION =
  'Proposes your plan to the person you work for, and waits for their answer. When your run plans first, changes are blocked until a plan is approved: ' +
  'first research with tools that only read (read and search files and tasks, look things up on the web), without changing anything, ' +
  'then call propose_plan with a short summary and the steps you will take. ' +
  'Approved: the answer starts with "Approved. Go ahead." and lists the steps; carry them out. ' +
  'Changes asked: the answer says what to change; revise the plan and call propose_plan again. ' +
  'Canceled: stop. Outside plan mode it answers "Not in plan mode; go ahead."';

/** The line a planning run's instruction gets, for every agent. */
export const PLAN_FIRST_NOTE =
  'Plan first: your person wants a plan before any change. Research with tools that only read (files, tasks, search and the web), ' +
  'then call propose_plan with a short summary and numbered steps, and wait for the answer. Changes are blocked until a plan is approved.';

/** Why a start with `planFirst` is refused where its agent applies the rules itself, and can't switch them when the plan is approved. */
export const PLAN_FIRST_NOT_HERE = "Plan first runs on Otterflo's runners and remote runners only, for now: not on a person's own Mac, server or cloud machine.";

/** The refusal's `reason` beside its words (`{ error: { code: "invalid", message, reason } }`), so a client can show the choice off where the run goes. */
export const PLAN_FIRST_NOT_HERE_REASON = { reason: 'plan_first_not_here' } as const;

/** The kinds of place a run that plans first never goes to (PLAN_FIRST_NOT_HERE). */
export const PLAN_FIRST_OFF_PLACES: readonly string[] = ['mac', 'server', 'machine'];

/** Whether a run that plans first may go to a place of this kind. */
export function planFirstGoesTo(kind: string): boolean {
  return !PLAN_FIRST_OFF_PLACES.includes(kind);
}

/** Whether a start's `where` names a place a run that plans first never goes to: `mac:<id>`, `server:<id>` or `machine`. */
export function planFirstRefusedAt(where: string | null | undefined): boolean {
  const named = (where ?? '').trim().toLowerCase();
  return named === 'machine' || named.startsWith('mac:') || named.startsWith('server:');
}

/** The places a run may be placed at, or moved or rerouted to: for one that plans first, none of PLAN_FIRST_OFF_PLACES. */
export function placesForPlan<T extends { kind: string }>(places: readonly T[], planFirst: boolean): T[] {
  return planFirst ? places.filter((place) => planFirstGoesTo(place.kind)) : [...places];
}

/** The line "Your access" gets in a planning run's AGENTS.md: the rules it shows are the ones after approval. */
export const PLAN_ACCESS_NOTE =
  '- Plan first: nothing changes until your person approves your plan (propose_plan). The rules below are the ones you work by once they approve it.';

/** What get_instructions adds while the run plans: its `change` values are the ones after approval. */
export const PLAN_INSTRUCTIONS_NOTE =
  "You plan first: nothing changes until your person approves your plan. `change` is what applies once they do, so put any instruction changes in your plan.";

/**
 * How long a plan card holds its call, in seconds: as long as any call under Ask, or less for an
 * agent whose own MCP client gives up sooner and can't be told otherwise. Codex gives a call 60
 * seconds (not settable over ACP), so its plan card is held 50, and Codex hears how it ended.
 */
export function planHoldSeconds(harness: string | null | undefined, defaultSeconds: number): number {
  return harness === 'codex' ? Math.min(CODEX_PLAN_HOLD_SECONDS, defaultSeconds) : defaultSeconds;
}
export const CODEX_PLAN_HOLD_SECONDS = 50;

export const NOT_PLANNING_TEXT = 'Not in plan mode; go ahead.';
export const CANCELED_TEXT = 'The person canceled the plan, so this run ends now. Stop here.';

/** The answer to an approved plan: the steps to carry out. */
export function approvedText(steps: readonly string[]): string {
  return ['Approved. Go ahead.', '', 'The plan:', ...steps.map((step, index) => `${index + 1}. ${step}`)].join('\n');
}

/** The answer when the person asked for changes. */
export function changeText(feedback: string | null): string {
  const asked = feedback?.trim() ? `The person wants changes to the plan: ${feedback.trim()}` : 'The person wants changes to the plan.';
  return `${asked}\n\nRevise the plan, then call propose_plan again. Changes stay blocked until a plan is approved.`;
}

/** The answer when nobody answered in time. */
export function expiredText(seconds: number): string {
  const wait = seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? '' : 's'}` : `${seconds} seconds`;
  return (
    `Nobody answered your plan within ${wait}, so changes stay blocked. ` +
    "Don't make changes: end your turn with your plan as your answer, so the person can read it and reply."
  );
}

/** The refusal of a change tool while the run plans. */
export function planLockedText(tool: string): string {
  return `${tool} changes things, so it waits until the person approves your plan. Research with tools that only read, then call propose_plan with your plan.`;
}

/** A plugin write's refusal while the run plans. */
export function planLockedPluginText(ability: string, account: string): string {
  return `${ability} for ${account} changes things, so it waits until the person approves your plan. Put it in your plan with propose_plan.`;
}

/** Text in one line, cut by characters to `max`, with "…" when cut. */
function cut(value: string, max: number): string {
  const line = value.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('')}…`;
}

/** The card's title and details: "Plan: <summary>", and who wants to carry it out. */
export function planCardText(agentName: string, summary: string): { title: string; details: string } {
  return {
    title: cut(`Plan: ${summary}`, MAX_TITLE_CHARS),
    details: cut(`${agentName} wants to carry out this plan. Nothing changes until you approve it.`, MAX_DETAILS_CHARS),
  };
}

/** The plan as the card keeps it: trimmed, steps without blanks, details null when empty. */
export function cleanPlan(input: PlanInput): { summary: string; steps: string[]; details: string | null } {
  return {
    summary: input.summary.trim(),
    steps: input.steps.map((step) => step.trim()).filter(Boolean),
    details: input.details?.trim() || null,
  };
}
