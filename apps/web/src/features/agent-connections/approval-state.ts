/*
 * An approval card's own page (contracts/agents-anywhere.md, "Asking"): the words for who asks,
 * where the card stands, and what the person's answer did. Plain functions, tested without a
 * browser.
 */
import type { Approval } from "@/features/chats/run-types";

export type ApprovalPageState = "pending" | "expired" | "answered" | "canceled";

/** Where the card stands now: a pending card past its time is expired, whatever its status says. */
export function approvalPageState(approval: Pick<Approval, "status" | "expiresAt">, now: number = Date.now()): ApprovalPageState {
  if (approval.status === "pending") {
    const ends = approval.expiresAt ? Date.parse(approval.expiresAt) : Number.NaN;
    return Number.isFinite(ends) && ends <= now ? "expired" : "pending";
  }
  if (approval.status === "expired") return "expired";
  if (approval.status === "canceled") return "canceled";
  return "answered";
}

/** Who asks: a local session's agent on its device ("Claude Code on Alex's Mac"), or a run's agent. */
export function askerName(approval: Pick<Approval, "agent" | "run">): string {
  if (approval.agent) return approval.agent.device ? `${approval.agent.name} on ${approval.agent.device}` : approval.agent.name;
  return approval.run?.agent.name || "An agent";
}

/** The agent alone, for "You can go back to Claude Code." */
export function agentName(approval: Pick<Approval, "agent" | "run">): string {
  return approval.agent?.name || approval.run?.agent.name || "your agent";
}

/** The logo's id: the registry's id, when there is one. */
export function agentLogoId(approval: Pick<Approval, "agent" | "run">): string | null {
  return approval.agent?.id ?? approval.run?.agent.id ?? null;
}

/** What an answered card says. */
export function answerTitle(approval: Pick<Approval, "status" | "decision" | "message" | "tool">): string {
  if (approval.status === "allowed") return approval.decision === "always_allow" ? "You always allow it now" : "You allowed it once";
  if (approval.status === "denied") return "You said no";
  return "Answered";
}

/** The line under an answered, expired or canceled card. */
export function answerLine(approval: Pick<Approval, "status" | "decision" | "message" | "agent" | "run">, state: ApprovalPageState): string {
  const agent = agentName(approval);
  if (state === "expired") return `Nobody answered in time, so it didn't run. ${capitalized(agent)} carried on without it.`;
  if (state === "canceled") return `${capitalized(agent)} stopped asking: its run ended.`;
  if (approval.status === "denied") return approval.message ? `${capitalized(agent)} was told: “${approval.message}”` : `${capitalized(agent)} carries on without it.`;
  return approval.decision === "always_allow" ? `${capitalized(agent)} runs it now, and won't ask about this again.` : `${capitalized(agent)} runs it now.`;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
