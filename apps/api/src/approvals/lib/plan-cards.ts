// Plan cards (contracts/agent-runs.md, "Plan first"): a plan-first run's `propose_plan` holds its
// call on an approval card whose tool is `propose_plan` and whose `card` is `{ kind: "plan" }`.
// Approve plan is `allow_once`, Change plan is `deny` with the person's feedback as `message`, and
// Cancel is `deny` with `cancel`, which ends the run. Framework-free.
import type { ApprovalCard, ApprovalDecision } from '../entities/approval.entity.js';
import { PLAN_TOOL } from '../../plans/lib/plan-words.js';

/** How a person answered a plan card. */
export const PLAN_ANSWERS = ['approved', 'changed', 'canceled'] as const;
export type PlanAnswer = (typeof PLAN_ANSWERS)[number];

/** A plan card's data, as the approval's `card`. */
export type PlanCard = Extract<ApprovalCard, { kind: 'plan' }>;

/** Whether a card is a plan card: `propose_plan`'s, with the API's data for it. */
export function isPlanCard(approval: { tool: string; card?: ApprovalCard | null }): approval is { tool: string; card: PlanCard } {
  return approval.tool === PLAN_TOOL && approval.card?.kind === 'plan';
}

/** What a decision on a plan card means. */
export function planAnswerOf(decision: ApprovalDecision, cancel: boolean): PlanAnswer {
  if (decision !== 'deny') return 'approved';
  return cancel ? 'canceled' : 'changed';
}

/**
 * The words a plan card's answer is refused with, or null when it stands: Cancel goes with `deny`
 * only, and Change plan needs the person's feedback.
 */
export function planDecisionRefusal(input: { decision: ApprovalDecision; message?: string | null; cancel?: boolean }): string | null {
  if (input.cancel && input.decision !== 'deny') return 'cancel goes with deny: it cancels the plan and ends the run.';
  if (input.decision === 'deny' && !input.cancel && !input.message?.trim()) return 'Say what to change in the plan, or cancel it.';
  return null;
}
