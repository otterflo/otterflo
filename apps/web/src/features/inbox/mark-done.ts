import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { plural } from "@/features/chats/format";
import { filesHomeKeys } from "@/features/files/home/api";
import { inboxApi } from "./api";
import { inboxKeys } from "./use-inbox";

/*
 * Mark all done (W24, the side panel's double tick): every open review is marked done at once,
 * and the toast that says so can undo it. Approvals are answered, never marked done.
 */

export interface MarkDoneContext {
  workspaceId: string;
  queryClient: QueryClient;
  /** Default: the app's Inbox endpoints; tests pass fakes. */
  api?: Pick<typeof inboxApi, "markDone" | "undoDone">;
  /** Default: the app's toasts. */
  notify?: Pick<typeof toast, "success" | "error"> & ((message: string) => unknown);
}

/** The Inbox's reviews, and Files Home's runs, which say where the same reviews stand. */
const refresh = (context: MarkDoneContext) =>
  Promise.all([
    context.queryClient.invalidateQueries({ queryKey: inboxKeys(context.workspaceId).reviews }),
    context.queryClient.invalidateQueries({ queryKey: filesHomeKeys.home(context.workspaceId) }),
  ]);

/** Puts reviews marked done back in Needs you. Answers whether every one went back. */
export async function undoReviewsDone(context: MarkDoneContext, runIds: readonly string[]): Promise<boolean> {
  const api = context.api ?? inboxApi;
  const notify = context.notify ?? toast;
  const results = await Promise.allSettled(runIds.map((runId) => api.undoDone(context.workspaceId, runId)));
  void refresh(context);
  const failed = results.filter((result) => result.status === "rejected").length;
  if (failed) notify.error(failed === runIds.length ? "Couldn't undo it" : `Couldn't put back ${plural(failed, "review", "reviews")}`);
  return failed === 0;
}

/** Marks every open review done, with Undo in the toast. Answers the runs it marked. */
export async function markAllReviewsDone(context: MarkDoneContext): Promise<string[]> {
  const api = context.api ?? inboxApi;
  const notify = context.notify ?? toast;
  try {
    const runIds = await api.markDone(context.workspaceId, { all: true });
    void refresh(context);
    if (runIds.length === 0) notify("Nothing to mark done");
    else {
      notify.success(`Marked ${plural(runIds.length, "review", "reviews")} done`, {
        action: { label: "Undo", onClick: () => void undoReviewsDone(context, runIds) },
      });
    }
    return runIds;
  } catch (error) {
    notify.error("Couldn't mark them done", { description: error instanceof Error ? error.message : undefined });
    return [];
  }
}
