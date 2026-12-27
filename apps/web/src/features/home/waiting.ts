import { approvalLabel, canAllow, goesOut } from "@/features/chats/approval-text";
import type { InboxItem } from "@/features/inbox/use-inbox";
import type { InstructionsRequest } from "@/features/instructions/types";
import { suggestionHeading } from "@/features/memory/rows";
import type { MemorySuggestion } from "@/features/memory/types";

/*
 * "Waiting on you" (3QSS-0): the Inbox's items that need the person, as cards with their own
 * buttons. Approvals (Approve, Look first), reviews (Review), requests to open a chat (Open), and
 * requests to change the instructions (Add, Not now). The rest of the Inbox's kinds count toward
 * the number and open in the Inbox. Plain TypeScript: the words and the order are tested here.
 */

export type WaitingAction = "approve" | "look" | "review" | "open_chat" | "instructions_add" | "instructions_deny" | "memory_add" | "memory_dismiss" | "inbox";

export interface WaitingCard {
  key: string;
  at: string;
  /** Who it is from: an agent (its sparkle) or a person (their initials). */
  from: { kind: "agent"; name: string } | { kind: "person"; name: string };
  title: string;
  body: string;
  /** The first is the primary button. */
  actions: ReadonlyArray<{ id: WaitingAction; label: string }>;
  /** The team whose task it came from, by the task's key (`MKT-12` → `MKT`), when known. */
  teamKey: string | null;
  item: { kind: "inbox"; item: InboxItem } | { kind: "instructions"; request: InstructionsRequest } | { kind: "memory"; suggestion: MemorySuggestion };
}

/** `MKT-12` → `MKT`. */
export function taskKey(taskId: string | null | undefined): string | null {
  const match = taskId ? /^([A-Za-z][A-Za-z0-9]*)-\d+$/.exec(taskId) : null;
  return match ? match[1]!.toUpperCase() : null;
}

function filesLine(files: number | null, where: string | null): string {
  const count = files ? `${files} ${files === 1 ? "file" : "files"} changed` : "Changes";
  return `${count}${where ? ` in ${where}` : ""}. Keep them or put the old ones back.`;
}

/** One Inbox item as a card; null for kinds Home doesn't show as cards. */
export function inboxCard(item: InboxItem): WaitingCard | null {
  if (item.kind === "approval") {
    const { approval } = item;
    const where = item.context?.title ?? null;
    return {
      key: item.key,
      at: item.at,
      from: { kind: "agent", name: item.agentName },
      title: approvalLabel(approval),
      body: approval.hidden ? "It used something you can't open. Look first to see where it ran." : approval.details || (where ? `In ${where}.` : ""),
      // A card the API cut short, or hidden from the reader, can't be allowed from here. Nor can an email or a post: what goes out doesn't show here.
      actions: !canAllow(approval) || goesOut(approval) ? [{ id: "look", label: "Look first" }] : [{ id: "approve", label: "Approve" }, { id: "look", label: "Look first" }],
      teamKey: taskKey(approval.run?.taskId),
      item: { kind: "inbox", item },
    };
  }
  if (item.kind === "review") {
    const { review } = item;
    const where = item.context?.title ?? null;
    return {
      key: item.key,
      at: item.at,
      from: { kind: "agent", name: item.agentName ?? "An agent" },
      title: where ? `Check ${where}` : `Check ${item.agentName ?? "the agent"}'s changes`,
      body: review.routine ? `${review.routine.name} finished. ${filesLine(review.files, null)}` : filesLine(review.files, null),
      actions: [{ id: "review", label: "Review" }],
      teamKey: taskKey(review.taskId),
      item: { kind: "inbox", item },
    };
  }
  if (item.kind === "access_request") {
    const { entry } = item;
    const chat = entry.chat.title ? `“${entry.chat.title}”` : "a chat";
    return {
      key: item.key,
      at: item.at,
      from: { kind: "person", name: entry.request.requester.name || "Someone" },
      title: `${entry.request.requester.name || "Someone"} asked to open ${chat}`,
      body: entry.request.note ? `“${entry.request.note}”` : "Say yes or no from the chat.",
      actions: [{ id: "open_chat", label: "Open" }],
      teamKey: null,
      item: { kind: "inbox", item },
    };
  }
  return null;
}

/** A request to change the instructions, for owners and admins: Add (approve) or Not now (decline). */
export function instructionsCard(request: InstructionsRequest): WaitingCard {
  const where = request.scope === "team" ? (request.team?.name ?? "a team folder") : "the workspace";
  const asker = request.asker.agent?.name ?? request.asker.person.name;
  return {
    key: `instructions:${request.id}`,
    at: request.createdAt,
    from: request.asker.agent ? { kind: "agent", name: asker } : { kind: "person", name: asker },
    title: `${asker} suggests adding to ${where}'s guide`,
    body: request.reason ? `“${request.reason}”` : "A change to what agents read before every task.",
    actions: [
      { id: "instructions_add", label: "Add" },
      { id: "instructions_deny", label: "Not now" },
    ],
    teamKey: null,
    item: { kind: "instructions", request },
  };
}

/**
 * A memory Otterflo would have saved where a teamspace asks first (contracts/memory.md, "Suggested
 * by Otterflo"): Add or Not now.
 */
export function memoryCard(suggestion: MemorySuggestion): WaitingCard {
  const asker = suggestion.asker.agent?.name ?? suggestion.asker.person.name;
  return {
    key: `memory:${suggestion.id}`,
    at: suggestion.createdAt,
    from: suggestion.asker.agent ? { kind: "agent", name: asker } : { kind: "person", name: asker },
    title: suggestionHeading(suggestion),
    body: `“${suggestion.text}”`,
    actions: [
      { id: "memory_add", label: "Add" },
      { id: "memory_dismiss", label: "Not now" },
    ],
    teamKey: null,
    item: { kind: "memory", suggestion },
  };
}

/** Every card, newest first, and how many items wait in all (cards and the Inbox's other kinds). */
export function waitingCards(input: {
  inbox: readonly InboxItem[];
  instructions: readonly InstructionsRequest[];
  /** Ask first's memory suggestions the person may answer. */
  memory?: readonly MemorySuggestion[];
  /** The Inbox's other kinds that need the person (budgets, plugin requests…): counted, not shown. */
  otherCount: number;
}): { cards: WaitingCard[]; total: number } {
  const cards = [
    ...input.inbox.map(inboxCard).filter((card): card is WaitingCard => card !== null),
    ...input.instructions.filter((request) => request.kind === "instructions_request" && request.status === "pending").map(instructionsCard),
    ...(input.memory ?? []).filter((suggestion) => suggestion.status === "pending" && suggestion.canAnswer !== false).map(memoryCard),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key));
  return { cards, total: cards.length + Math.max(0, input.otherCount) };
}
