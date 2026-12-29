import { agentDisplayName } from "@/lib/agents";
import { toolName } from "@/features/chats/approval-text";
import type { Approval } from "@/features/chats/run-types";
import { approvalTitle } from "@/features/inbox/item-line";
import type { InboxLine, InboxLineContext } from "@/features/inbox/rows";
import type { LeadGroup } from "./group";

/*
 * What the subagents of one lead ask, and the pull requests ready to merge, as lines in the Inbox's
 * side panel. Plain functions, so the words are tested without a browser.
 */

/** "2 pushes · 1 merge · 1 question": what the group's cards ask, at a glance. */
export function groupSummary(cards: readonly Approval[]): string {
  const counts = new Map<string, number>();
  for (const card of cards) {
    const tool = toolName(card.tool);
    const kind = tool === "git_push" ? "push" : tool === "ask_to_merge" ? "merge" : tool === "ask_person" ? "question" : "approval";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const word = (kind: string, count: number) => (kind === "push" ? (count === 1 ? "push" : "pushes") : count === 1 ? kind : `${kind}s`);
  return ["push", "merge", "question", "approval"].flatMap((kind) => (counts.get(kind) ? [`${counts.get(kind)} ${word(kind, counts.get(kind)!)}`] : [])).join(" · ");
}

/** "Claude Code's agents ask 3 things"; a single card says what it asks itself. */
export function agentsLine({ lead, cards }: Pick<LeadGroup, "lead" | "cards">, { teamOf }: InboxLineContext): InboxLine {
  const name = agentDisplayName(lead.agent);
  const [only] = cards;
  const where = [lead.taskId, lead.title].filter(Boolean).join(" ");
  return {
    face: { agent: lead.agent },
    title: cards.length === 1 && only ? approvalTitle(only) : `${name}'s agents ask ${cards.length} things`,
    from: where || name,
    note: cards.length === 1 && only?.run ? agentDisplayName(only.run.agent) : groupSummary(cards),
    teamId: teamOf({ taskId: lead.taskId, chatId: lead.chatId }),
    chatId: lead.taskId ? null : lead.chatId,
  };
}

/** "Merge 3 pull requests?", and which. */
export function mergeAllLine(cards: readonly Approval[]): InboxLine {
  const numbers = cards.map((card) => (typeof card.input.number === "number" ? `#${card.input.number}` : card.title));
  return { face: { icon: "git" }, title: `Merge ${cards.length} pull requests?`, from: numbers.join(", ") };
}
