import type { MessageAbout } from "@/lib/api/types";

/*
 * The message box of the chat on screen, for what sends through it from a page: a small box at a
 * thing, an empty page's line. The chat panel hands it out while it shows a chat, so such a message
 * goes with the agent, model and mode picked there, and what stops it shows there too.
 */

export interface ColumnBox {
  /** The chat it writes in: its id, or `new`. */
  chat: string;
  /** What a send needs has loaded: the agents, their places, the chat itself. */
  ready: boolean;
  /** The person can only read this chat. */
  readOnly: boolean;
  /** Resolves with the chat it went to, made by it when it was a new one. Rejects when it couldn't go. */
  send: (message: BoxMessage) => Promise<{ chatId: string }>;
}

export interface BoxMessage {
  content: string;
  /** Files, by id. */
  attachments: string[];
  about?: MessageAbout;
  /** The folder a new chat works in: a team's root or a project's folder, by its node id (../focus-api.ts, `ChatFocus`). */
  focusId?: string;
}

let box: ColumnBox | null = null;
const listeners = new Set<() => void>();

export const columnBox = {
  get: (): ColumnBox | null => box,
  /** The panel's box as it is now; null as it goes. */
  set: (next: ColumnBox | null): void => {
    box = next;
    for (const listener of [...listeners]) listener();
  },
};

/** The box once it writes in `chat` and is ready. It gives up after a while, so the asker keeps its words. */
export function boxOf(chat: string, wait = 20_000): Promise<ColumnBox> {
  const found = () => (box?.chat === chat && box.ready ? box : null);
  const now = found();
  if (now) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    const stop = () => {
      listeners.delete(look);
      clearTimeout(timer);
    };
    const look = () => {
      const next = found();
      if (!next) return;
      stop();
      resolve(next);
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error("The chat didn't open. Try again."));
    }, wait);
    listeners.add(look);
  });
}

/** For tests. */
export function resetColumnBox(): void {
  box = null;
  listeners.clear();
}
