/*
 * Words another screen starts a new chat with, for the person to finish and send: the Plugins
 * activity's "Use in a chat" (contracts/plugins.md, "A plugin's page", Q6). The next new chat's
 * composer takes them once.
 */

let pending: string | null = null;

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
