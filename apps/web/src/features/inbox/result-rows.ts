import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { InboxReview } from "./api";
import { resultLine } from "./item-line";
import { lazyView } from "./lazy-view";
import { defineInboxRows, runPlace, type InboxCrumb, type InboxFace, type InboxRow, type InboxRows, type InboxRowsOptions, type InboxSender } from "./rows";
import { areLoaded, failedToLoad, handledLimit, inboxResultsQuery, refreshEvery } from "./use-inbox";

/*
 * A routine's result somebody was named to check (contracts/routines.md, "Keeper"): it waits for that
 * person until they say that it looks good. What else an agent changed asks for nothing: it is in History.
 */

export interface ResultRow extends InboxRow {
  review: InboxReview;
}

export const resultKeyOf = (runId: string): string => `review:${runId}`;

const resultRow = (review: InboxReview): ResultRow => ({ key: resultKeyOf(review.runId), at: review.handledAt ?? review.finishedAt ?? "", review });

function useResultRows(options: InboxRowsOptions): InboxRows<ResultRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...inboxResultsQuery(workspace.id, "open"), refetchInterval: refreshEvery(options, 15_000, 60_000) });
  const checked = useQuery({
    ...inboxResultsQuery(workspace.id, "handled", handledLimit(options.handled)),
    enabled: options.handled !== null,
    refetchInterval: refreshEvery(options, 30_000, false),
  });
  const needsYou = useMemo(() => (open.data ?? []).filter((review) => !review.handledAt).map(resultRow), [open.data]);
  const handled = useMemo(() => (checked.data ?? []).filter((review) => review.handledAt).map(resultRow), [checked.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(checked), needsYou, handled, failed: failedToLoad("Routines' results", open, checked) };
}

/** Routines as one place to look for what they sent, their results and their notices alike (`?from=routines`). */
export const ROUTINES_SENDER: InboxSender = { id: "routines", label: "Routines", face: { icon: "routines" } satisfies InboxFace };

function resultCrumbs({ review: { routine } }: ResultRow): InboxCrumb[] {
  const what: InboxCrumb = { label: "Result" };
  return routine ? [{ label: routine.name, icon: "routines", leads: { item: { kind: "routine", routine } } }, what] : [{ label: "Routines", icon: "routines" }, what];
}

export const resultInboxRows = defineInboxRows<ResultRow>({
  id: "results",
  useRows: useResultRows,
  line: ({ review }, context) => resultLine(review, context),
  crumbs: resultCrumbs,
  place: ({ review }) => runPlace(review),
  sender: () => ROUTINES_SENDER,
  about: ({ review }, line) => (review.taskId ? { kind: "task", id: review.taskId, label: review.title ?? line.title } : null),
  View: lazyView(() => import("./result-view").then((module) => module.ResultView)),
});
