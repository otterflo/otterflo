import { readStartCard } from "./parse";

/*
 * When a `start_helpers` card asks every time (contracts/agent-swarms.md, "Approvals"): a start
 * whose agents' team can't open what the chat used, and a start of agents on the person's own
 * plan. Those offer Allow once and Deny, never Always allow. Kept apart from the card so the
 * chats' approval rules can read it without the card's components.
 */

const name = (tool: string) => tool.slice(tool.lastIndexOf(":") + 1);

export function startAlwaysAsks(approval: { tool: string; input?: unknown; start?: unknown; estimate?: unknown }): boolean {
  if (name(approval.tool) !== "start_helpers") return false;
  const card = readStartCard(approval);
  return Boolean(card?.privateContext || card?.plan);
}
