import { TinyFaces } from "./faces";
import { useLiveStatus, useNodePresence } from "./hooks";
import { personSubject } from "./presence-model";

/*
 * Tiny faces on a Files row or a tab (W143b): the other people who have the file open. Agents keep
 * the row's own signals (the halftone sea while one works, the orange dot for changes to review),
 * so they aren't faces here too.
 */
export function NodeFaces({ nodeId, edgeClassName }: { nodeId: string; edgeClassName?: string }) {
  const { people } = useNodePresence(nodeId);
  const status = useLiveStatus();
  const others = people.filter((person) => !person.isMe);
  if (others.length === 0) return null;
  return <TinyFaces subjects={others.map(personSubject)} edgeClassName={edgeClassName} stale={status === "reconnecting"} />;
}
