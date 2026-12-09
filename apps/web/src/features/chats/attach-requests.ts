/*
 * Files asked into the chat composer from elsewhere (a file tab's "Add to chat"): the composer on
 * screen takes them as chips. A request waits until a composer takes it, so one made while the
 * chat column was hidden lands once the column shows.
 */

let pending: string[] = [];
const listeners = new Set<() => void>();

/** Asks the composer on screen to attach the file `nodeId`. */
export function requestAttach(nodeId: string): void {
  pending = [...pending, nodeId];
  for (const listener of listeners) listener();
}

/** The files asked for since the last take, oldest first; they are the caller's now. */
export function takeAttachRequests(): string[] {
  const taken = pending;
  pending = [];
  return taken;
}

export function subscribeAttachRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
