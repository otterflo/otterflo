import type { PostMessageInput } from "@/lib/api/types";

/*
 * Messages sent while an agent is still at work in their chat. The API takes one run per chat at
 * a time (409 while one goes), so the message waits here and goes out when the run ends, even if
 * the person has moved to another chat by then. What is written after it joins it, unless it is about
 * something else or for someone else: then it waits its turn behind it, and goes out after the run the
 * first one starts.
 */

export interface QueuedMessage {
  chatId: string;
  input: PostMessageInput & { agent: NonNullable<PostMessageInput["agent"]> };
  /** The names of the files on it, for their chips when it is taken back to edit: a chat's own files aren't in the file tree. */
  names?: Readonly<Record<string, string>>;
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

/** One message can say both: they are about the same thing, and the same ones answer. */
const joins = (a: QueuedMessage, b: QueuedMessage): boolean =>
  JSON.stringify(a.input.about ?? null) === JSON.stringify(b.input.about ?? null) && a.input.answer === b.input.answer;

/** Two messages as one, in the order they were written, with the newer choice of agent. */
function join(first: QueuedMessage, second: QueuedMessage): QueuedMessage {
  const names = { ...first.names, ...second.names };
  return {
    chatId: first.chatId,
    input: {
      ...second.input,
      content: `${first.input.content}\n\n${second.input.content}`,
      attachments: joinAttachments(first.input.attachments, second.input.attachments),
    },
    ...(Object.keys(names).length ? { names } : {}),
  };
}

/** Where a queue keeps its messages between page loads (sessionStorage in the app). */
export interface QueueStorage {
  load(): QueuedMessage[];
  save(messages: QueuedMessage[]): void;
}

export class MessageQueue {
  /** Each chat's messages, the next one to go first. */
  readonly #messages = new Map<string, QueuedMessage[]>();
  readonly #listeners = new Set<() => void>();
  readonly #storage: QueueStorage | undefined;
  #version = 0;

  constructor(storage?: QueueStorage) {
    this.#storage = storage;
    for (const message of storage?.load() ?? []) {
      if (message?.chatId && message.input?.content && message.input.agent?.id) this.#messages.set(message.chatId, [...this.list(message.chatId), message]);
    }
  }

  /** The message that goes out next in the chat. */
  get(chatId: string | null | undefined): QueuedMessage | undefined {
    return this.list(chatId)[0];
  }

  /** Every message waiting in the chat, the next one first. */
  list(chatId: string | null | undefined): readonly QueuedMessage[] {
    return (chatId && this.#messages.get(chatId)) || [];
  }

  /** Queues a message, or adds to the last one already waiting in the chat (keeping its wait). */
  add(message: QueuedMessage): void {
    const waiting = this.list(message.chatId);
    const last = waiting.at(-1);
    const added = { chatId: message.chatId, input: message.input, ...(message.names ? { names: message.names } : {}) };
    this.#set(
      message.chatId,
      last && joins(last, message) ? [...waiting.slice(0, -1), { ...join(last, added), attempts: last.attempts, waitFor: last.waitFor }] : [...waiting, added],
    );
  }

  /** Takes the chat's next message out, to send it. */
  take(chatId: string): QueuedMessage | undefined {
    const [message, ...rest] = this.list(chatId);
    if (message) this.#set(chatId, rest);
    return message;
  }

  /**
   * Puts a message back after a failed send. A message queued while this one was on its way
   * isn't lost and doesn't push it out: they join, this one first, or it waits behind it.
   */
  restore(message: QueuedMessage, state: RestoreState = {}): void {
    const [next, ...rest] = this.list(message.chatId);
    const { chatId, input, names } = message;
    const back: QueuedMessage = { chatId, input, ...(names ? { names } : {}) };
    this.#set(chatId, next && joins(back, next) ? [{ ...join(back, next), ...state }, ...rest] : [{ ...back, ...state }, ...(next ? [next] : []), ...rest]);
  }

  /** Takes a message out for good: the chat's next one, or this one of those that wait. */
  remove(chatId: string, message = this.get(chatId)): void {
    const waiting = this.list(chatId);
    const rest = waiting.filter((each) => each !== message);
    if (rest.length < waiting.length) this.#set(chatId, rest);
  }

  getVersion = (): number => this.#version;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(chatId: string, messages: QueuedMessage[]): void {
    if (messages.length) this.#messages.set(chatId, messages);
    else this.#messages.delete(chatId);
    this.#version++;
    this.#storage?.save([...this.#messages.values()].flat());
    for (const listener of this.#listeners) listener();
  }
}
