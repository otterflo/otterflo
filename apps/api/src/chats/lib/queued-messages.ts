// Messages sent while an agent works (contracts/agent-runs.md, "Messages while a run works"):
// what a client sees of one, which wait for the chat's next run, and how that run is made. No
// decorators: only HttpException, to tell a refusal from a passing failure.
import { HttpException } from '@nestjs/common';
import type { DeliveryState, MessageAttachment, MessageDelivery, MessageSentWith } from '../entities/chat-message.entity.js';
import type { Effort } from '../../runs/lib/effort.js';
import type { PermissionMode } from '../../runs/lib/run-types.js';
import type { StoredAbout } from './message-about.js';

/** A message's `delivery` as clients see it: how it goes to the agent, and whether the agent has it. Null on every other message. */
export function deliveryOf(message: { delivery: MessageDelivery | null; deliveryState: DeliveryState | null }): { mode: MessageDelivery; state: 'queued' | 'delivered' } | null {
  if (!message.delivery || (message.deliveryState !== 'queued' && message.deliveryState !== 'delivered')) return null;
  return { mode: message.delivery, state: message.deliveryState };
}

/** A queued message as the run-end listener reads it. */
export interface QueuedMessage {
  id: string;
  runId: string | null;
  authorUserId: string | null;
  sentWith: MessageSentWith | null;
  content: string;
  attachments: MessageAttachment[];
  /** What it is about, when it says (contracts/product-api.md, "What a message is about"). */
  about?: StoredAbout | null;
}

/** Whether a message names something in its sender's own My files: attached, or what it is about. */
export const namesMyFiles = (message: Pick<QueuedMessage, 'attachments' | 'about'>): boolean =>
  message.attachments.some((attachment) => attachment.myFile) || !!message.about?.file?.myFile;

/** Its sender sent it signed in: not with an API key (nor as an agent). */
export function sentSignedIn(message: Pick<QueuedMessage, 'sentWith'> & { authorAgent?: unknown }): boolean {
  return !message.sentWith?.apiKey && !message.authorAgent;
}

/** Who sent a message, and how: one run acts for one sender, signed in or with one key. */
const senderOf = (message: Pick<QueuedMessage, 'authorUserId' | 'sentWith'>): string => `${message.authorUserId ?? ''}|${message.sentWith?.apiKey?.id ?? ''}`;

/**
 * The messages that start the chat's next run: the oldest queued one's, with what its sender sent
 * right after it the same way (signed in, or with the same key). Everyone else's wait for that
 * run's end, so each run acts for one sender, as they sent it.
 */
export function nextBatch<T extends Pick<QueuedMessage, 'authorUserId' | 'sentWith'>>(queued: readonly T[]): T[] {
  const first = queued[0];
  if (!first) return [];
  const batch: T[] = [];
  for (const message of queued) {
    if (senderOf(message) !== senderOf(first)) break;
    batch.push(message);
  }
  return batch;
}

/** The next run's instruction: the messages' words, a blank line apart, in the order they were sent. */
export function batchInstruction(batch: ReadonlyArray<{ content: string }>): string {
  return batch.map((message) => message.content.trim()).filter(Boolean).join('\n\n');
}

/**
 * What the next run is started with, as `POST /v1/chats/:chatId/messages` would have started it
 * for the batch's first message: its sender's agent choice, its effort, plan first and Ask, and My files
 * only when they chose it or attached their own, signed in. Never anything of the run that ended.
 * `effort` null: the chat's last, else the defaults, as for a message that names none.
 */
export function nextRunChoice(batch: ReadonlyArray<Pick<QueuedMessage, 'sentWith' | 'attachments' | 'about'>>): {
  agentId: string | null;
  model: { provider: string; id: string } | null;
  where: string | null;
  myFiles: boolean;
  effort: Effort | null;
  planFirst: boolean;
  permissionMode: PermissionMode | null;
} {
  const first = batch[0]?.sentWith ?? null;
  const signedIn = !first?.apiKey;
  return {
    agentId: first?.agent?.id ?? null,
    model: first?.agent?.model ?? null,
    where: first?.agent?.where ?? null,
    myFiles: signedIn && batch.some((message) => message.sentWith?.agent?.myFiles === true || namesMyFiles(message)),
    effort: first?.agent?.effort ?? null,
    planFirst: first?.agent?.planFirst === true,
    permissionMode: first?.agent?.permissionMode === 'ask' ? 'ask' : null,
  };
}

/**
 * Hands out strictly increasing offsets, in milliseconds after the transaction's `now()`, for the
 * messages one run-end moves in the conversation: those a stop kept, then those that start the
 * next run. No two share a time, even as clients read times (to the millisecond), so the chat's
 * order, and a later run's history, read by time, never fall back on ids.
 */
export class Offsets {
  private next = 0;

  take(): number {
    return this.next++;
  }
}

/** Whether a run's stop was a move's: the run that carries it on takes its queued messages, not the run-end listener. */
export function movedStop(data: Record<string, unknown> | null | undefined): boolean {
  return data?.reason === 'moved' || data?.handoff === true;
}

/**
 * Whether the next run's start was refused (a spent budget, an agent turned off, a place the sender
 * may not use: a 4xx): its messages stay as plain messages. Anything else (a service down, a 5xx)
 * may pass, so the run-end hook tries again and they stay queued.
 */
export function refusedStart(error: unknown): error is HttpException {
  return error instanceof HttpException && error.getStatus() < 500;
}
