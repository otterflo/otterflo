import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ChangedThing } from "@/features/changes/change-entries";
import { ownTitle } from "@/features/changes/entry-words";
import type { Thing } from "@/features/changes/what-happened";
import { MOST_TEXT_BYTES, seenOf, titleAt } from "@/features/changes/what-to-see";
import { getNode } from "@/lib/tree/tree-state";
import { fileTextQuery } from "../content";
import type { PreviewSource } from "./home-previews";

/*
 * The title that a page, a project or a skill gives itself, for a row of Home. It is read from the
 * version History reads it from, once the row is on screen and with the person's own access.
 */

/** Null until it is read, and for what has none. `read`: it stays as it is. */
export function useOwnTitle(thing: (Thing & Partial<ChangedThing>) | null, { storage, workspaceId, state }: PreviewSource): { title: string | null; read: boolean } {
  const at = thing && titleAt(seenOf(thing, state));
  const node = at ? getNode(state, at.nodeId) : undefined;
  const says = Boolean(storage && node && (node.size ?? 0) <= MOST_TEXT_BYTES);
  const text = useQuery({
    ...fileTextQuery(storage!, workspaceId, at?.nodeId ?? "", at?.version ?? null),
    enabled: says,
    retry: false,
    placeholderData: keepPreviousData,
  });
  if (!thing || !says) return { title: null, read: true };
  return { title: ownTitle(thing, text.data?.text), read: text.isSuccess || text.isError };
}
