/*
 * Files asked into a message box from elsewhere: "Add to chat" on a file's tab, "Ask about this file".
 * The chat panel's box takes them as chips when it is on screen, for the chat beside the file is what the
 * person means; else the only box there is (Home's, a team folder's). While there is none a request
 * waits, so one made while the chat was hidden lands once it shows.
 */

/** A message box on screen. */
export interface AttachBox {
  /** The chat panel's own, which comes before any other. */
  inPanel: boolean;
  attach: (nodeId: string) => void;
}

let pending: string[] = [];
const boxes = new Set<AttachBox>();

/** The files asked for so far, oldest first, to the box they are for; once. */
function deliver(): void {
  const shown = [...boxes];
  const box = shown.find((each) => each.inPanel) ?? shown.at(-1);
  if (!box || pending.length === 0) return;
  const asked = pending;
  pending = [];
  for (const nodeId of asked) box.attach(nodeId);
}

/** Asks for the file `nodeId` in the message box. */
export function requestAttach(nodeId: string): void {
  pending = [...pending, nodeId];
  deliver();
}

/** A box came on screen: it takes what waits, once those that came with it are here too. Answers how to leave. */
export function takesAttachRequests(box: AttachBox): () => void {
  boxes.add(box);
  queueMicrotask(deliver);
  return () => {
    boxes.delete(box);
  };
}

/** For tests. */
export function resetAttachRequests(): void {
  pending = [];
  boxes.clear();
}
