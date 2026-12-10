import { RUN_MODES, runModeLabels } from "@/features/tasks/picker-state";
import { firstName } from "./format";
import { planAnswerOf, planOutcome, type ApprovalPlan, type PlanAnswer } from "./plan";
import { parseApproval, type Approval, type RunMode } from "./run-types";

/*
 * The plan card (./plan-card.tsx; contracts/agent-runs.md, "Plan first") as plain functions,
 * tested on their own (__tests__/plan-card.test.ts): whether a card is a plan, who may answer it,
 * what each answer sends, and the mode the run works in once the plan is approved.
 */

/** A card that holds a plan the agent proposes (`propose_plan`). */
export type PlanApproval = Approval & { plan: ApprovalPlan };

/** A plan the reader can see. A card hidden from them (a shared chat) stays a hidden card. */
export function isPlanCard<T extends Pick<Approval, "plan" | "hidden">>(approval: T): approval is T & { plan: ApprovalPlan } {
  return Boolean(approval.plan) && approval.hidden !== true;
}

/** A card as a task's activity keeps it (the API's own shape) read as a plan card, or null for any other card. */
export function readPlanCard(approval: unknown): PlanApproval | null {
  const card = parseApproval(approval);
  return card && isPlanCard(card) ? card : null;
}

/** A mode by the name the run pickers give it: "Auto", "Ask before changes". Null for one this app doesn't know. */
export function planModeLabel(mode: string | null | undefined): string | null {
  return mode && (RUN_MODES as readonly string[]).includes(mode) ? runModeLabels[mode as RunMode] : null;
}

/** "Then works in Auto": what the run does once its plan is approved. */
export function planThenLine(mode: string | null | undefined): string | null {
  const label = planModeLabel(mode);
  return label ? `Then works in ${label}` : null;
}

/** The card's three answers. */
export type PlanAction = "approve" | "change" | "cancel";

/**
 * What `POST /v1/approvals/:id` takes for each answer: Approve plan allows it once, and the run
 * carries on in its mode; Change plan denies it with what to change, and the agent revises the
 * plan; Cancel denies it and ends the run.
 */
export type PlanAnswerBody = { decision: "allow_once" } | { decision: "deny"; message: string } | { decision: "deny"; cancel: true };

/** The body for an answer; null for Change plan with nothing typed, which the API refuses. */
export function planAnswerBody(action: PlanAction, feedback = ""): PlanAnswerBody | null {
  if (action === "approve") return { decision: "allow_once" };
  if (action === "cancel") return { decision: "deny", cancel: true };
  const message = feedback.trim();
  return message ? { decision: "deny", message } : null;
}

/**
 * What the card shows the reader: the answers, for the person the run acts for; whom it waits for,
 * to anyone else (a shared chat, a teammate's run); once answered, or out of time, the one line
 * it folds to.
 */
export type PlanCardView =
  | { state: "open"; answerable: true }
  | { state: "open"; answerable: false; waitingFor: string }
  | { state: "answered"; answer: PlanAnswer | null; line: string };

export function planCardView(
  approval: Pick<Approval, "status" | "message" | "requestedFor"> & { plan: Pick<ApprovalPlan, "answer"> },
  viewerId: string,
  options: { expired?: boolean } = {},
): PlanCardView {
  const status = options.expired && approval.status === "pending" ? "expired" : approval.status;
  if (status !== "pending") {
    const answered = { ...approval, status };
    return { state: "answered", answer: planAnswerOf(answered), line: planOutcome(answered) };
  }
  if (approval.requestedFor.userId === viewerId) return { state: "open", answerable: true };
  return { state: "open", answerable: false, waitingFor: firstName(approval.requestedFor.name) || "its person" };
}
