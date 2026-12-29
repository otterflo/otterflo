import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { accessCrumbs, type InboxAccessEntry } from "./access";
import { accessLine } from "./item-line";
import { lazyView } from "./lazy-view";
import { defineInboxRows, type InboxRow, type InboxRows, type InboxRowsOptions } from "./rows";
import { areLoaded, failedToLoad, handledLimit, inboxAccessQuery, refreshEvery } from "./use-inbox";

/** Someone asks to read or reply in a chat the person answers for, or said no when the person asked. */
export interface AccessRow extends InboxRow {
  entry: InboxAccessEntry;
}

/** Asked, or refused. Once it was dealt with, when that was. */
const accessAt = ({ handledAt, kind, request }: InboxAccessEntry): string => handledAt ?? (kind === "access_denied" ? (request.answeredAt ?? request.createdAt) : request.createdAt);

const accessRow = (entry: InboxAccessEntry): AccessRow => ({ key: `${entry.kind}:${entry.request.id}`, at: accessAt(entry), entry });

function useAccessRows(options: InboxRowsOptions): InboxRows<AccessRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...inboxAccessQuery(workspace.id, "open"), refetchInterval: refreshEvery(options, 15_000, 60_000) });
  const answered = useQuery({
    ...inboxAccessQuery(workspace.id, "handled", handledLimit(options.handled)),
    enabled: options.handled !== null,
    refetchInterval: refreshEvery(options, 30_000, false),
  });
  const needsYou = useMemo(() => (open.data ?? []).filter((entry) => !entry.handledAt).map(accessRow), [open.data]);
  const handled = useMemo(() => (answered.data ?? []).filter((entry) => entry.handledAt).map(accessRow), [answered.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(answered), needsYou, handled, failed: failedToLoad("Requests to join your chats", open, answered) };
}

export const accessInboxRows = defineInboxRows<AccessRow>({
  id: "access",
  useRows: useAccessRows,
  line: ({ entry }, context) => accessLine(entry, context),
  crumbs: ({ entry }) => accessCrumbs(entry),
  // Whoever answers for a creator who left can't open the chat, and nobody can whose request was refused: there it says so, and takes a new one.
  place: ({ entry }) => (entry.chat.title || entry.kind === "access_denied" ? { label: "Open the chat", item: { kind: "chat", chat: entry.chat } } : null),
  View: lazyView(() => import("./access-view").then((module) => module.AccessView)),
});
