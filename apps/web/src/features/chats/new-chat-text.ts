/*
 * Words another screen starts a new chat with, for the person to finish and send: "Use in a chat" on a
 * plugin's, an account's or a database's page (contracts/plugins.md, "A plugin's page", Q6). The chat
 * panel's own box takes them, after what is typed there; until it shows a new chat they wait.
 */

let pending: string | null = null;
const listeners = new Set<() => void>();

/** Leaves these words for the next new chat. */
export function startNewChatWith(text: string): void {
  pending = text;
  for (const listener of [...listeners]) listener();
}

/** Whether words wait for a new chat. */
export const newChatTextWaits = (): boolean => pending !== null;

/** The words that wait, once; null when nobody left any. */
export function takeNewChatText(): string | null {
  const text = pending;
  pending = null;
  return text;
}

/**
 * Gives a message box the words left for a new chat: those that wait as it comes to the chat `chatId`
 * (null: a new one), and any that come while it is there. Only the chat panel's own box takes them
 * (`inPanel`): the screen that leaves them sends the person to the chat, so that is the field they look
 * at next, and Home's box, or a small one at a thing on a page, would swallow them out of sight.
 * Answers how to stop.
 */
export function hearNewChatText({ chatId, inPanel }: { chatId: string | null; inPanel: boolean }, put: (text: string) => void): () => void {
  if (!inPanel || chatId) return () => undefined;
  const take = () => {
    const text = takeNewChatText();
    if (text) put(text);
  };
  take();
  listeners.add(take);
  return () => {
    listeners.delete(take);
  };
}

/** For tests. */
export function resetNewChatText(): void {
  pending = null;
  listeners.clear();
}
