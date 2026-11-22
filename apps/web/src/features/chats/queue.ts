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

  /** Queues a message, or adds to the one already waiting in the chat. */
  add(message: QueuedMessage): void {
    const waiting = this.#messages.get(message.chatId);
    if (waiting) {
      const attachments = [...(waiting.input.attachments ?? []), ...(message.input.attachments ?? [])];
      const seen = new Set<string>();
      this.#messages.set(message.chatId, {
        chatId: message.chatId,
        input: {
          ...message.input,
          content: `${waiting.input.content}\n\n${message.input.content}`,
          attachments: attachments.filter((item) => !seen.has(item.nodeId) && Boolean(seen.add(item.nodeId))),
        },
      });
    } else {
      this.#messages.set(message.chatId, { ...message, error: undefined });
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

  /** Puts a message back after a failed send, with the reason. */
  restore(message: QueuedMessage, error?: string): void {
    if (this.#messages.has(message.chatId)) return;
    this.#messages.set(message.chatId, { ...message, error });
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
