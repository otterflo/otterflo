import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';

/** A message someone typed in a chat, as decision cards read it. */
export interface TypedMessage {
  chatId: string;
  messageId: string;
  content: string;
  /** The run the message went to: the one it woke, or the one it started; null when none. */
  runId: string | null;
}

/**
 * A typed message that names an open decision card answers it (contracts/agent-swarms.md, "Asking
 * the person: decision cards": "Typing an answer that names the card's id or title answers it too"),
 * without the chats module depending on the decision cards module, which sets the hook. Unset,
 * messages answer no card.
 */
@Injectable()
export class ChatAnswers {
  private hook: ((actor: Actor, message: TypedMessage) => Promise<void>) | null = null;

  set(hook: (actor: Actor, message: TypedMessage) => Promise<void>): void {
    this.hook = hook;
  }

  async typed(actor: Actor, message: TypedMessage): Promise<void> {
    if (this.hook) await this.hook(actor, message);
  }
}
