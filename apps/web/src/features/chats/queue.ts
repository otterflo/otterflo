import type { PostMessageInput } from "@/lib/api/types";

/*
 * Messages sent while an agent is still at work in their chat. The API takes one run per chat at
 * a time (409 while one goes), so the message waits here and goes out when the run ends, even if
 * the person has moved to another chat by then.
 */

export interface QueuedMessage {
  chatId: string;
  input: PostMessageInput & { agent: NonNullable<PostMessageInput["agent"]> };
  /** Set when sending it failed; the panel offers to try again. */
  error?: string;
  /** Times the API answered 409: another run was going. 0 or unset: not tried yet. */
  attempts?: number;
  /** The run that was going at the last 409: the message goes out when it ends. */
  waitFor?: string | null;
}

/** How a message comes back to the queue after a failed send. */
export interface RestoreState {
  error?: string;
  attempts?: number;
  waitFor?: string | null;
}

function joinAttachments(...lists: ReadonlyArray<PostMessageInput["attachments"]>): NonNullable<PostMessageInput["attachments"]> {
  const seen = new Set<string>();
  const out: NonNullable<PostMessageInput["attachments"]> = [];
  for (const list of lists) {
    for (const item of list ?? []) {
      if (seen.has(item.nodeId)) continue;
      seen.add(item.nodeId);
      out.push(item);
    }
  }
  return out;
}

/** Where a queue keeps its messages between page loads (sessionStorage in the app). */
export interface QueueStorage {
  load(): QueuedMessage[];
  save(messages: QueuedMessage[]): void;
}

export class MessageQueue {
  readonly #messages = new Map<string, QueuedMessage>();
  readonly #listeners = new Set<() => void>();
  readonly #storage: QueueStorage | undefined;
  #version = 0;

  constructor(storage?: QueueStorage) {
    this.#storage = storage;
    for (const message of storage?.load() ?? []) {
      if (message?.chatId && message.input?.content && message.input.agent?.id) this.#messages.set(message.chatId, message);
    }
  }

  get(chatId: string | null | undefined): QueuedMessage | undefined {
    return chatId ? this.#messages.get(chatId) : undefined;
  }

  /** Queues a message, or adds to the one already waiting in the chat (keeping its wait). */
  add(message: QueuedMessage): void {
    const waiting = this.#messages.get(message.chatId);
    if (waiting) {
      this.#messages.set(message.chatId, {
        chatId: message.chatId,
        input: {
          ...message.input,
          content: `${waiting.input.content}\n\n${message.input.content}`,
          attachments: joinAttachments(waiting.input.attachments, message.input.attachments),
        },
        attempts: waiting.attempts,
        waitFor: waiting.waitFor,
      });
    } else {
      this.#messages.set(message.chatId, { chatId: message.chatId, input: message.input });
    }
    this.#emit();
  }

  /** Takes the chat's message out, to send it. */
  take(chatId: string): QueuedMessage | undefined {
    const message = this.#messages.get(chatId);
    if (message) {
      this.#messages.delete(chatId);
      this.#emit();
    }
    return message;
  }

  /**
   * Puts a message back after a failed send. A message queued while this one was on its way
   * isn't lost and doesn't push it out: they join, this one first, with the newer agent choice.
   */
  restore(message: QueuedMessage, state: RestoreState = {}): void {
    const newer = this.#messages.get(message.chatId);
    const input = newer
      ? {
          ...newer.input,
          content: `${message.input.content}\n\n${newer.input.content}`,
          attachments: joinAttachments(message.input.attachments, newer.input.attachments),
        }
      : message.input;
    this.#messages.set(message.chatId, { chatId: message.chatId, input, ...state });
    this.#emit();
  }

  remove(chatId: string): void {
    if (this.#messages.delete(chatId)) this.#emit();
  }

  getVersion = (): number => this.#version;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #emit(): void {
    this.#version++;
    this.#storage?.save([...this.#messages.values()]);
    for (const listener of this.#listeners) listener();
  }
}
