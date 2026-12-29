import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { ROUTINES_SENDER } from "@/features/inbox/result-rows";
import { defineInboxRows, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { routineKeys, routinesApi } from "./api";
import { noticeCrumbs, noticeLine, noticePlace, noticeRows, type RoutineNoticeRow } from "./notices";

/*
 * Routines in the Inbox: `routine_paused` notices (contracts/routines.md, "Pausing"). After three
 * failed runs in a row its owner gets one; when its owner leaves, owners and admins do; after a
 * take-over or a lost folder, the owner. Each person marks their own done, and resuming or taking
 * over marks it done. The page of one is ./inbox-view.tsx.
 */

function useRoutineNoticeRows(options: InboxRowsOptions): InboxRows<RoutineNoticeRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({
    queryKey: [...routineKeys.notices(workspace.id), "open"],
    queryFn: () => routinesApi.notices(workspace.id, { status: "open" }),
    refetchInterval: refreshEvery(options, 15_000, 60_000),
    retry: false,
  });
  const done = useQuery({
    queryKey: [...routineKeys.notices(workspace.id), "handled"],
    queryFn: () => routinesApi.notices(workspace.id, { status: "handled" }),
    enabled: options.handled !== null,
    refetchInterval: refreshEvery(options, 30_000, false),
    retry: false,
  });
  const needsYou = useMemo(() => noticeRows(open.data ?? []).needsYou, [open.data]);
  const handled = useMemo(() => noticeRows(done.data ?? []).handled, [done.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(done), needsYou, handled, failed: failedToLoad("Routines that paused", open, done) };
}

/** Under From › Routines with the results to check. */
export const routineInboxRows = defineInboxRows<RoutineNoticeRow>({
  id: "routines",
  useRows: useRoutineNoticeRows,
  line: noticeLine,
  crumbs: noticeCrumbs,
  place: noticePlace,
  sender: () => ROUTINES_SENDER,
  about: ({ notice: { routine } }) => ({ kind: "routine", id: routine.id, label: routine.name }),
  View: lazyView(() => import("./inbox-view").then((module) => module.RoutineNoticeView)),
});
