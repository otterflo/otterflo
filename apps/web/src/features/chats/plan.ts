import type { ApprovalStatus, RunMode } from "./run-types";

/*
 * Plan first (contracts/agent-runs.md, "Plan first"): a run started plan first researches without
 * changing anything, then proposes a plan with `propose_plan`, which waits on an approval card.
 * Approved, the run carries on in its mode; asked for changes, the agent revises the plan and
 * proposes it again; canceled, the run ends. The card's plan as the API sends it (`approval.plan`).
 */

/** How the person answered a plan card. */
export type PlanAnswer = "approved" | "changed" | "canceled";

export interface ApprovalPlan {
  summary: string;
  /** In order. */
  steps: string[];
  /** Longer notes: what the agent found, what it would touch. */
  details: string | null;
  /** The mode the run works in once the plan is approved; null when this app doesn't know it. */
  mode: RunMode | null;
  /** Null until it is answered. */
  answer: PlanAnswer | null;
}

const ANSWERS: readonly PlanAnswer[] = ["approved", "changed", "canceled"];
const MODES: readonly RunMode[] = ["ask_before_changes", "accept_edits", "auto", "full_access"];

/** An answer as the API sends it (`plan.answer`, `approval.resolved`'s `planAnswer`), or null. */
export function readPlanAnswer(value: unknown): PlanAnswer | null {
  return ANSWERS.find((answer) => answer === value) ?? null;
}

/** A run mode as the API sends it, or null. */
export function readRunMode(value: unknown): RunMode | null {
  return MODES.find((mode) => mode === value) ?? null;
}

/** `approval.plan`, or null when there is none: a plan has a summary or at least one step. */
export function readApprovalPlan(value: unknown): ApprovalPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const summary = typeof data.summary === "string" ? data.summary.trim() : "";
  const steps = Array.isArray(data.steps)
    ? data.steps.flatMap((step) => (typeof step === "string" && step.trim() ? [step.trim()] : []))
    : [];
  if (!summary && steps.length === 0) return null;
  const details = typeof data.details === "string" && data.details.trim() ? data.details : null;
  return { summary, steps, details, mode: readRunMode(data.mode), answer: readPlanAnswer(data.answer) };
}

/** What the answered card needs: its status, the person's words, and the plan's own answer. */
type Answered = { status: ApprovalStatus; message: string | null; plan: Pick<ApprovalPlan, "answer"> };

/**
 * The answer a plan card got: its own (`plan.answer`), else as its status and words say. Null
 * while it waits, and when nobody answered it.
 */
export function planAnswerOf(approval: Answered): PlanAnswer | null {
  if (approval.plan.answer) return approval.plan.answer;
  if (approval.status === "allowed") return "approved";
  // Change plan always says what to change; Cancel says nothing.
  if (approval.status === "denied") return approval.message?.trim() ? "changed" : "canceled";
  return null;
}

/** The line an answered plan card folds to: "Plan approved", "Changes asked: …", "Plan canceled". */
export function planOutcome(approval: Answered): string {
  switch (planAnswerOf(approval)) {
    case "approved":
      return "Plan approved";
    case "changed": {
      const feedback = approval.message?.replace(/\s+/g, " ").trim();
      return feedback ? `Changes asked: ${feedback}` : "Changes asked";
    }
    case "canceled":
      return "Plan canceled";
    default:
      if (approval.status === "expired") return "Nobody answered in time";
      return approval.status === "canceled" ? "The run ended first" : "";
  }
}

/** A plan in one line: the first line of its summary, else its first step. */
export function planHeadline(plan: Pick<ApprovalPlan, "summary" | "steps">): string {
  const text = plan.summary || plan.steps[0] || "";
  return (
    text
      .split("\n")
      .find((line) => line.trim())
      ?.trim() ?? ""
  );
}

/** A plan card in a list (the Inbox, Home): "Plan: Move the pricing page to the new template". */
export function planLabel(plan: Pick<ApprovalPlan, "summary" | "steps">): string {
  const headline = planHeadline(plan);
  return headline ? `Plan: ${headline}` : "Plan";
}
