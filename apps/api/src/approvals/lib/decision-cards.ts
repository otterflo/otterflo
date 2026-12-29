// Decision cards (contracts/agent-swarms.md, "Asking the person: decision cards"): an agent asks its
// person with buttons, as an approval whose tool is `ask_person` or `ask_to_merge`. Unlike other
// cards they hold nothing: the call answers at once, the run goes on (or parks at its turn's end),
// and the card waits for the person past its run's end. Framework-free, so the run-events consumer
// and the approvals service read them the same way.
import { deletesArtboard } from '../../design/lib/artboard-delete.js';
import type { ApprovalCard } from '../entities/approval.entity.js';

export const DECISION_CARD_TOOLS = ['ask_person', 'ask_to_merge'] as const;
export type DecisionCardTool = (typeof DECISION_CARD_TOOLS)[number];

/** In SQL over `approvals`: the row is a decision card (the API's own: a runner's card carries no `card`). */
export const DECISION_CARD_SQL = `("tool" IN (${DECISION_CARD_TOOLS.map((tool) => `'${tool}'`).join(', ')}) AND "card" IS NOT NULL)`;

export function isDecisionTool(tool: string): tool is DecisionCardTool {
  return (DECISION_CARD_TOOLS as readonly string[]).includes(tool);
}

/** Whether a card is a decision card: the tool's, with the API's data for it. */
export function isDecisionCard(approval: { tool: string; card?: ApprovalCard | null }): boolean {
  return isDecisionTool(approval.tool) && approval.card?.kind === approval.tool;
}

/** A start card that asks whatever its rule says (a private chat's start, a plan helper's): Always allow counts as Allow once. */
export function isForcedStartCard(approval: { card?: ApprovalCard | null }): boolean {
  return approval.card?.kind === 'start' && !!approval.card.forced;
}

/**
 * A card for a call that asks whatever its tool's rule says: a forced start's, a whole artboard's
 * (contracts/design.md, "Agents: the design tools"), one that raises a routine's own limits
 * (contracts/routines.md, "A routine's own rules"), or one that changes what agents may do with an
 * app account (contracts/plugins.md, "Asked for in a chat"). Always allow counts as Allow once.
 */
export function asksEveryTime(approval: { tool: string; input: Record<string, unknown>; card?: ApprovalCard | null }): boolean {
  return isForcedStartCard(approval) || deletesArtboard(approval.tool, approval.input) || approval.card?.kind === 'routine' || approval.tool === 'change_plugin_rules';
}
