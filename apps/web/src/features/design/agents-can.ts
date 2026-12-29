import { isMyFilesRoot, isPrivateRootId } from "@/features/files/my-files";
import { getNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Whether an agent can change a thing, by the folder at the top of the tree it lies in. The one place that
 * answers it: the message boxes ask before they offer a change, the New design window before it lets an
 * agent fill one, and an empty design before it leaves the drawing to one.
 */

/**
 * In a team folder an agent can do what the person who asks can. In somebody's Private, the person's own or
 * one that something was shared from, it only reads (contracts/product-api.md, "Runs and My files").
 */
export const agentsCanChange = (rootId: string): boolean => !isPrivateRootId(rootId);

/** Why they can't, in one line, and whether it lies in the person's own Private: then it can be moved out. Null when they can. */
export function whyAgentsCant(state: TreeState, rootId: string): { reason: string; isOwn: boolean } | null {
  if (agentsCanChange(rootId)) return null;
  const root = getNode(state, rootId);
  const isOwn = Boolean(root && isMyFilesRoot(root));
  return { reason: `Agents can read what is ${isOwn ? "in Private" : "shared with you"}, not change it.`, isOwn };
}
