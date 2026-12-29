import type { Chat, MessageAboutKind } from "@/lib/api/types";
import type { ChatMembers } from "./api";
import { toolName } from "./approval-text";
import { namesIn } from "./mention";
import { pendingApprovals, type RunState } from "./run-state";

/*
 * Who a message is for, in a chat other people write in too. There an agent answers when it is
 * named; every other message is for the people. In a chat of one's own, and where the others may only
 * read, the agent always answers. Plain functions, tested in __tests__/who-answers.test.ts.
 */

/** Whether the server takes a message that no agent answers (`answer: false`). An older one always answers. */
export const takesUnanswered = (messageFields: readonly string[] | null | undefined): boolean => Boolean(messageFields?.includes("answer"));

/** Whether anyone else may write in the chat; null while its people are still loading. */
export function othersWrite(
  chat: Pick<Chat, "access" | "memberCount"> | null | undefined,
  /** Undefined while they load; null on a server that can't share chats. */
  members: ChatMembers | null | undefined,
  viewerId: string,
): boolean | null {
  if (!chat || members === null) return false;
  // Someone else's chat: the person who made it is there too.
  if (chat.access === "reply") return true;
  if (members) return members.members.some((member) => member.userId !== viewerId && member.access !== "view");
  return (chat.memberCount ?? 0) > 0 ? null : false;
}

/** The first agent a text names, by its id. "@Kiro Tanaka" is the person of that name in the chat, not the agent Kiro. */
export function agentNamed(text: string, agents: ReadonlyArray<{ id: string; name: string }>, members: ChatMembers | null | undefined): string | null {
  const people = members ? [members.creator, ...members.members] : [];
  const found = namesIn(text, [...agents.map(({ id, name }) => ({ agentId: id, name })), ...people.map(({ name }) => ({ agentId: null, name }))]);
  return found.find(({ item }) => item.agentId !== null)?.item.agentId ?? null;
}

/** A question or a plan here waits for this person: what they write answers it, so it is for the agent. */
export function waitsForWords(run: RunState, viewerId: string): boolean {
  return pendingApprovals(run).some((approval) => approval.requestedFor.userId === viewerId && (Boolean(approval.plan) || toolName(approval.tool) === "ask_person"));
}

/** Whether an agent answers a message. */
export function agentAnswers({
  others,
  named,
  about,
  waits,
}: {
  others: boolean;
  /** Its words name an agent. */
  named: boolean;
  about: MessageAboutKind | null;
  waits: boolean;
}): boolean {
  // A card is an agent's own: a message about it is for the one that asked.
  return !others || named || about === "approval" || waits;
}
