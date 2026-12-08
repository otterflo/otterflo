/*
 * Words another screen starts a new chat with. Two ways:
 *
 * - `startNewChatWith`: for the person to finish and send, the Plugins activity's "Use in a chat"
 *   (contracts/plugins.md, "A plugin's page", Q6). The next new chat's composer takes them once.
 * - `sendInNewChat`: already asked, sent as the new chat's first message: Home's and a teamspace's
 *   ask box (features/home). The chat panel sends it with the agent, model and place it would pick
 *   for a message typed there, with the attachments that scope it (a teamspace's folder).
 */

let pending: string | null = null;

/** A message another screen asked to send as a new chat's first one. */
export interface NewChatSend {
  text: string;
  /** Files or folders the message attaches: a teamspace's folder scopes it to the teamspace. */
  attachments: string[];
}

let pendingSend: NewChatSend | null = null;

/** Starts the next new chat with these words in its composer. */
export function startNewChatWith(text: string): void {
  pending = text;
}

/** The words a new chat starts with, once; null when nobody asked. */
export function takeNewChatText(): string | null {
  const text = pending;
  pending = null;
  return text;
}

/** Sends this as the next new chat's first message. */
export function sendInNewChat(message: NewChatSend): void {
  pendingSend = { text: message.text, attachments: [...message.attachments] };
}

/** The message a new chat sends first, once; null when nobody asked. */
export function takeNewChatSend(): NewChatSend | null {
  const message = pendingSend;
  pendingSend = null;
  return message;
}

/** For tests. */
export function resetNewChatText(): void {
  pending = null;
  pendingSend = null;
}
