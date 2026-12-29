import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { cloudLinkQuery } from "./api";
import { cloudLimitCrumbs, cloudLimitLine, cloudLimitPlace, cloudLimitRows, cloudLimitsQuery, type CloudLimitRow } from "./limit-notices";

/*
 * Otterflo Cloud in the Inbox: a `cloud_limit` item when this server reached a plan limit
 * (contracts/cloud-services.md, "The Inbox at a plan limit"), for owners, admins and server
 * admins. The page of one is ./inbox-view.tsx.
 */

function useCloudLimitRows(options: InboxRowsOptions): InboxRows<CloudLimitRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...cloudLimitsQuery(workspace.id, "open"), refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const done = useQuery({ ...cloudLimitsQuery(workspace.id, "handled"), enabled: options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false });
  // On hosted Otterflo the plan is the workspace's own: its rows lead to Settings › Billing.
  const hosted = useQuery(cloudLinkQuery()).data?.mode === "hosted";
  const needsYou = useMemo(() => cloudLimitRows(open.data ?? []).needsYou.map((row) => ({ ...row, hosted })), [open.data, hosted]);
  const handled = useMemo(() => cloudLimitRows(done.data ?? []).handled.map((row) => ({ ...row, hosted })), [done.data, hosted]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(done), needsYou, handled, failed: failedToLoad("Plan limits", open, done) };
}

/** Otterflo Cloud's row kind in the Inbox (features/inbox/row-registry.ts). */
export const cloudInboxRows = defineInboxRows<CloudLimitRow>({
  id: "otterflo-cloud",
  useRows: useCloudLimitRows,
  line: cloudLimitLine,
  crumbs: cloudLimitCrumbs,
  place: cloudLimitPlace,
  View: lazyView(() => import("./inbox-view").then((module) => module.CloudLimitView)),
});
