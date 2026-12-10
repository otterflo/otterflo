// Messages sent while an agent works (contracts/agent-runs.md, "Messages while a run works"):
// what a client sees of one, and which wait for the chat's next run. Framework-free.
import type { DeliveryState, MessageDelivery } from '../entities/chat-message.entity.js';

/** A message's `delivery` as clients see it: how it goes to the agent, and whether the agent has it. Null on every other message. */
export function deliveryOf(message: { delivery: MessageDelivery | null; deliveryState: DeliveryState | null }): { mode: MessageDelivery; state: 'queued' | 'delivered' } | null {
  if (!message.delivery || (message.deliveryState !== 'queued' && message.deliveryState !== 'delivered')) return null;
  return { mode: message.delivery, state: message.deliveryState };
}

/**
 * The messages that start the chat's next run: the oldest queued one's, with what its sender sent
 * right after it. Everyone else's wait for that run's end, so each run acts for one person.
 */
export function nextBatch<T extends { authorUserId: string | null }>(queued: readonly T[]): T[] {
  const first = queued[0];
  if (!first) return [];
  const batch: T[] = [];
  for (const message of queued) {
    if (message.authorUserId !== first.authorUserId) break;
    batch.push(message);
  }
  return batch;
}

/** The next run's instruction: the messages' words, a blank line apart, in the order they were sent. */
export function batchInstruction(batch: ReadonlyArray<{ content: string }>): string {
  return batch.map((message) => message.content.trim()).filter(Boolean).join('\n\n');
}

/**
 * Where the next run goes when it acts for the ended run's person: the same Mac or remote runner
 * they picked (a Mac runs on their own plan). Null: the usual place.
 */
export function sameWhere(run: { sandbox: { kind: string; runnerId?: string } | null }): `mac:${string}` | `runner:${string}` | null {
  const sandbox = run.sandbox;
  if (!sandbox?.runnerId) return null;
  if (sandbox.kind === 'mac') return `mac:${sandbox.runnerId}`;
  if (sandbox.kind === 'runner') return `runner:${sandbox.runnerId}`;
  return null;
}
