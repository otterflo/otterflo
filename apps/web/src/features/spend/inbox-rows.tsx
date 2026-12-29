import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, type InboxCrumb, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { budgetNoticesQuery, spendInboxItems, spendLine, spendPlace, type SpendInboxItem } from "./inbox-data";
import { spendInboxQuery } from "./requests";

/*
 * Spend in the Inbox: someone asks to go over a budget, a budget reached 80% or 100%, and what became
 * of the person's own request. Its page is ./inbox-view.tsx.
 */

function useSpendRows(options: InboxRowsOptions): InboxRows<SpendInboxItem> {
  const { workspace } = useActiveWorkspace();
  const waits = { refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false };
  const over = { enabled: options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false };
  const openRequests = useQuery({ ...spendInboxQuery(workspace.id, "open"), ...waits });
  const openNotices = useQuery({ ...budgetNoticesQuery(workspace.id, "open"), ...waits });
  const doneRequests = useQuery({ ...spendInboxQuery(workspace.id, "handled"), ...over });
  const doneNotices = useQuery({ ...budgetNoticesQuery(workspace.id, "handled"), ...over });
  const { needsYou } = useMemo(() => spendInboxItems({ requests: openRequests.data ?? [], notices: openNotices.data ?? [] }), [openRequests.data, openNotices.data]);
  const { handled } = useMemo(() => spendInboxItems({ requests: doneRequests.data ?? [], notices: doneNotices.data ?? [] }), [doneRequests.data, doneNotices.data]);
  return {
    loaded: areLoaded(openRequests, openNotices),
    handledLoaded: areLoaded(doneRequests, doneNotices),
    needsYou,
    handled,
    failed: failedToLoad("Budgets", openRequests, openNotices, doneRequests, doneNotices),
  };
}

/** "Budgets › Marketing". Only owners and admins have the page of them. */
function spendCrumbs(item: SpendInboxItem): InboxCrumb[] {
  const budgets: InboxCrumb = { label: "Budgets", icon: "dashboards" };
  if (item.kind === "spend_outcome") return [budgets, { label: "Your request" }];
  const { budget } = item.kind === "budget_notice" ? item.notice : item.request;
  return [{ ...budgets, leads: { target: at.settings("budgets") } }, { label: budget.name || "Workspace" }];
}

export const spendInboxRows = defineInboxRows<SpendInboxItem>({
  id: "spend",
  useRows: useSpendRows,
  line: spendLine,
  crumbs: spendCrumbs,
  place: spendPlace,
  View: lazyView(() => import("./inbox-view").then((module) => module.SpendView)),
});
