import type { Message, MessageDelivery } from "@/lib/api/types";

/*
 * Messages a person sends while an agent works in the chat (contracts/agent-runs.md, "Messages
 * while a run works"). Enter steers: the agent reads it after its current step. The composer's
 * queue control sends a follow-up: it runs after the agent's current work. Either way the run goes
 * on. A sent message waits at the bottom of the chat, labeled, until the agent has it; then it
 * shows where it came in, among the agent's own words. Plain data, no React.
 */

export type DeliveryMode = MessageDelivery["mode"];

/** Who sent it, as the run's events say. */
export interface MessageAuthor {
  userId: string;
  name: string;
}

/** `message.queued` (the API took it for the run), `message.delivered` (the agent has it), `message.removed`. */
export type RunMessageEvent =
  | { type: "message.queued"; seq: number; messageId: string; delivery: DeliveryMode; text: string; author: MessageAuthor | null }
  | {
      type: "message.delivered";
      seq: number;
      messageId: string;
      delivery: DeliveryMode;
      /** `steer`: in the middle of the agent's work; `prompt`: as its next prompt, once its work ended. */
      via: "steer" | "prompt";
      /** Null from a server that didn't add it. */
      text: string | null;
      author: MessageAuthor | null;
    }
  | { type: "message.removed"; seq: number; messageId: string };

/** The block a delivered message makes in its run, where it came in. */
export interface RunMessageBlock {
  kind: "message";
  key: string;
  messageId: string;
  text: string;
  author: MessageAuthor | null;
  delivery: DeliveryMode;
  /** When it came (ms), when the stream dated it. */
  at: number | null;
}

/** What the run's events say of each message sent while it worked. */
export type DeliveryStates = Readonly<Record<string, "queued" | "delivered" | "removed">>;

type Data = Record<string, unknown>;

const id = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const mode = (value: unknown): DeliveryMode | null => (value === "steer" || value === "follow_up" ? value : null);

function authorOf(value: unknown): MessageAuthor | null {
  if (!value || typeof value !== "object") return null;
  const { userId, name } = value as Data;
  return typeof userId === "string" ? { userId, name: typeof name === "string" ? name : "" } : null;
}

/** One of the three events' data, or null when it isn't what the contract says. */
export function parseRunMessageEvent(type: string, seq: number, data: Data): RunMessageEvent | null {
  const messageId = id(data.messageId);
  if (!messageId) return null;
  switch (type) {
    case "message.queued": {
      const delivery = mode(data.delivery);
      if (!delivery) return null;
      return { type, seq, messageId, delivery, text: typeof data.text === "string" ? data.text : "", author: authorOf(data.author) };
    }
    case "message.delivered": {
      const delivery = mode(data.delivery);
      if (!delivery) return null;
      return {
        type,
        seq,
        messageId,
        delivery,
        via: data.via === "steer" ? "steer" : "prompt",
        text: typeof data.text === "string" ? data.text : null,
        author: authorOf(data.author),
      };
    }
    case "message.removed":
      return { type, seq, messageId };
    default:
      return null;
  }
}

/** A delivered message's block, or null when its event carries no text to show. */
export function runMessageBlock(event: Extract<RunMessageEvent, { type: "message.delivered" }> & { at?: number }): RunMessageBlock | null {
  const text = event.text?.trim();
  if (!text) return null;
  return { kind: "message", key: `message-${event.messageId}`, messageId: event.messageId, text, author: event.author, delivery: event.delivery, at: event.at ?? null };
}

/** The quiet label a sent message wears until the agent has it. */
export function deliveryLabel(delivery: DeliveryMode): string {
  return delivery === "steer" ? "Sent while working" : "Queued";
}

/** What a held message says: it waits for the run at work to end, then starts the next one, for its sender. */
export const HELD_LABEL = "Starts the next run";

/**
 * The label of a message waiting for the agent. One that went into the run (its `runId` set) steers
 * or queues; one held for the chat's next run (someone else's message, or an API key's: `runId`
 * null) only waits for this run to end, then starts the next, for its sender.
 */
export function waitingLabel(message: Pick<Message, "delivery" | "runId">): string {
  if (!message.runId) return HELD_LABEL;
  return deliveryLabel(message.delivery?.mode ?? "follow_up");
}

/**
 * Whether a message sent now goes into the run at work: only its own person's, signed in (the web
 * app always is). Anyone else's waits for it to end and starts the next run, acting for them
 * (contracts/agent-runs.md, "Messages while a run works").
 */
export function sendsIntoRun(run: { startedBy: { userId: string } } | null | undefined, viewerId: string): boolean {
  return !run || run.startedBy.userId === viewerId;
}

/** Who may take a waiting message back: its sender, when they may still write in the chat. */
export function canRemoveWaiting(message: Pick<Message, "author" | "delivery">, viewerId: string, readOnly: boolean): boolean {
  return !readOnly && isWaitingMessage(message) && message.author.userId === viewerId;
}

/** A message the agent doesn't have yet: it waits at the bottom of the chat. */
export function isWaitingMessage(message: Pick<Message, "delivery">): boolean {
  return message.delivery?.state === "queued";
}

/** The chat's messages still waiting for the agent, in the order they were sent. */
export function waitingMessages(messages: readonly Message[]): Message[] {
  return messages.filter(isWaitingMessage).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/**
 * Whether the run's events moved a message on since `before` (one was taken, delivered or
 * removed): the chat reads its messages again then.
 */
export function deliveriesChanged(before: DeliveryStates | undefined, after: DeliveryStates | undefined): boolean {
  if (before === after) return false;
  const a = before ?? {};
  const b = after ?? {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return true;
  return false;
}

/**
 * How a message the composer sends goes out: to the chat, starting a run, when nothing works there;
 * to the run at work otherwise, steering it unless the person chose to queue it.
 */
export function sendRoute(runId: string | null, running: boolean, choice: DeliveryMode | undefined): { kind: "chat" } | { kind: "run"; runId: string; delivery: DeliveryMode } {
  if (!running || !runId) return { kind: "chat" };
  return { kind: "run", runId, delivery: choice ?? "steer" };
}
