import { Injectable } from '@nestjs/common';

/** A chat message to a run waiting for the agents it started. */
export interface WakingMessage {
  messageId: string;
  /** Who sent it. */
  from: string;
  text: string;
}

/** Wakes a waiting run with a message; false when it wasn't waiting any more. */
export type RunWaker = (runId: string, message: WakingMessage) => Promise<boolean>;

/**
 * Lets the chats module wake a lead waiting for the agents it started with a message sent in its
 * chat (contracts/agent-swarms.md, "Waiting and waking"), without RunsModule depending on the
 * swarms module, which sets the waker. Without it, nothing is woken.
 */
@Injectable()
export class WaitingRuns {
  private waker: RunWaker | null = null;

  set(waker: RunWaker): void {
    this.waker = waker;
  }

  wake(runId: string, message: WakingMessage): Promise<boolean> {
    return this.waker ? this.waker(runId, message) : Promise.resolve(false);
  }
}
