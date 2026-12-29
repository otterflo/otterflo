import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { newColumnsCrumbs, newColumnsLine, newColumnsPlace, newColumnsQuery, newColumnsRows, type NewColumnsRow } from "./new-columns";

/*
 * Databases in the Inbox: a `new_columns` item when a database has columns it didn't have before
 * (contracts/data-sources.md, "New columns"), for owners and admins. Each marks their own done. The
 * page of one is ./inbox-view.tsx.
 */

function useNewColumnsRows(options: InboxRowsOptions): InboxRows<NewColumnsRow> {
  const { workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  const open = useQuery({ ...newColumnsQuery(workspace.id, "open"), enabled: manage, refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const done = useQuery({ ...newColumnsQuery(workspace.id, "handled"), enabled: manage && options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false });
  // Someone who isn't an admin anymore doesn't keep what they were shown as one.
  const needsYou = useMemo(() => newColumnsRows((manage && open.data) || []).needsYou, [manage, open.data]);
  const handled = useMemo(() => newColumnsRows((manage && done.data) || []).handled, [manage, done.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(done), needsYou, handled, failed: failedToLoad("New columns", open, done) };
}

/** Databases' row kind in the Inbox (features/inbox/row-registry.ts). */
export const sourceInboxRows = defineInboxRows<NewColumnsRow>({
  id: "databases",
  useRows: useNewColumnsRows,
  line: newColumnsLine,
  crumbs: newColumnsCrumbs,
  place: newColumnsPlace,
  about: ({ notice: { database } }) => ({ kind: "database", id: database.id, label: database.name }),
  View: lazyView(() => import("./inbox-view").then((module) => module.NewColumnsView)),
});
