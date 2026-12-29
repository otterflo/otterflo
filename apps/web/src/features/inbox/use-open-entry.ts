import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Approval } from "@/features/chats/run-types";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { approvalQuery } from "./approval-query";
import { approvalInboxRows, approvalRow } from "./approval-rows";
import { entryOf, type InboxEntry } from "./inbox-list";
import type { InboxList } from "./use-inbox-list";

const CARD = /^approval:(.+)$/;

export interface OpenEntry {
  /** What there is of it: as a list has it, as it was read by its id, or as it was before it left. Null while nobody knows. */
  entry: InboxEntry | null;
  /** It is in no list anymore, and nothing says how it ended. */
  left: boolean;
  /** There is no such item, or it isn't this person's. */
  missing: boolean;
  /** An agent's card, as the server has it now. */
  card: Approval | null;
  /** It couldn't be read. */
  failed: (() => void) | null;
}

/**
 * The open item, wherever it went. One that leaves the list stays on the page, and an agent's card is
 * read by its id, so a link to an old one opens it too. `whole`: the list has everything there ever was.
 */
export function useOpenEntry(key: string | null, list: InboxList, whole: boolean): OpenEntry {
  const { workspace } = useActiveWorkspace();
  const id = (key && CARD.exec(key)?.[1]) || null;
  const read = useQuery({ ...approvalQuery(id ?? ""), enabled: id !== null });
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  const card = read.data ?? null;
  const listed = key ? list.find(key) : undefined;
  const byId = useMemo(
    () => (listed || !card ? undefined : entryOf(approvalInboxRows, approvalRow(card, agents), card.status !== "pending", list.context)),
    [listed, card, agents, list.context],
  );
  const found = listed ?? byId;
  const last = useRef<InboxEntry | null>(null);
  useEffect(() => {
    if (found) last.current = found;
  }, [found]);
  const kept = !found && last.current?.key === key ? last.current : null;
  const nowhere = key !== null && !found && !kept;
  return {
    entry: found ?? kept,
    left: kept !== null,
    missing: nowhere && (id ? read.data === null : whole && list.loaded && list.handledLoaded),
    card,
    failed: nowhere && id && read.isError ? () => void read.refetch() : null,
  };
}
