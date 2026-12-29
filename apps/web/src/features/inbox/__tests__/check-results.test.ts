import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { taskKeys, taskQuery } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { answeredItems } from "../answered";
import type { InboxReview } from "../api";
import { checkResults, uncheckResults, type CheckContext } from "../check-results";
import { inboxKeys } from "../use-inbox";

/*
 * "Looks good", for one of a routine's results or for all that wait, and its Undo.
 */

const WS = "ws-1";
const result = (runId: string, more: Partial<InboxReview> = {}): InboxReview =>
  ({ runId, taskId: null, title: null, routine: { id: "rt-1", name: "Monday client report", lane: null, dueAt: null, late: false, holder: null, backup: null }, ...more }) as InboxReview;
const task = (more: Partial<TaskSummary> = {}): TaskSummary => ({ id: "SAL-4", title: "Client report", teamId: "sales", status: "in_review", rank: "a1", running: null, parent: null, ...more }) as unknown as TaskSummary;

function setting(stands: TaskSummary | null = null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(inboxKeys(WS).reviewList("open"), []);
  queryClient.setQueryData(taskKeys.list(WS, {}), stands ? [stands] : []);
  // The task as the server has it now.
  vi.spyOn(queryClient, "fetchQuery").mockImplementation(async ({ queryKey }) => {
    expect(queryKey).toEqual(taskQuery(WS, "SAL-4").queryKey);
    if (!stands) throw new Error("Not found");
    return stands as never;
  });
  const markDone = vi.fn(async (_ws: string, runIds: readonly string[]) => [...runIds]);
  const undoDone = vi.fn(async () => undefined);
  const send = vi.fn(async (moved: TaskSummary) => ({ kind: "moved" as const, task: moved }));
  const notify = { success: vi.fn(), error: vi.fn() };
  const context = { workspaceId: WS, queryClient, send, api: { markDone, undoDone }, notify } as unknown as CheckContext;
  const undo = () => (notify.success.mock.calls.at(-1) as [string, { action: { label: string; onClick: () => void } }])[1].action;
  return { context, markDone, undoDone, send, notify, queryClient, undo };
}

beforeEach(() => vi.restoreAllMocks());

describe("Looks good", () => {
  it("checks the results it is told, reads them again and offers Undo", async () => {
    const { context, markDone, undoDone, notify, queryClient, undo } = setting();
    answeredItems.add("review:run-9", 1);
    await checkResults(context, [result("run-9"), result("run-3")]);
    expect(markDone.mock.calls).toEqual([[WS, ["run-9", "run-3"]]]);
    expect(queryClient.getQueryState(inboxKeys(WS).reviewList("open"))?.isInvalidated).toBe(true);
    expect(notify.success.mock.calls[0]?.[0]).toBe("You checked 2 results");
    expect(undo().label).toBe("Undo");

    undo().onClick();
    await vi.waitFor(() => expect(undoDone).toHaveBeenCalledTimes(2));
    expect(undoDone.mock.calls).toEqual([
      [WS, "run-9"],
      [WS, "run-3"],
    ]);
    // It waits again, so it stands in the list again.
    await vi.waitFor(() => expect(answeredItems.keys().has("review:run-9")).toBe(false));
  });

  it("names the one it checked, and does nothing for none", async () => {
    const { context, markDone, notify } = setting();
    await checkResults(context, [result("run-9")]);
    expect(notify.success.mock.calls[0]?.[0]).toBe("You checked Monday client report");
    await checkResults(context, []);
    expect(markDone).toHaveBeenCalledTimes(1);
  });

  it("finishes the task the result put in review, and Undo puts it back where it was", async () => {
    const { context, send, undoDone, undo } = setting(task());
    await checkResults(context, [result("run-9", { taskId: "SAL-4" })]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]).toMatchObject([{ id: "SAL-4" }, { status: "done" }]);

    undo().onClick();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(undoDone).toHaveBeenCalledWith(WS, "run-9");
    expect((send.mock.calls as unknown[][])[1]).toEqual([expect.objectContaining({ id: "SAL-4" }), { status: "in_review", rank: "a1" }]);
  });

  it("leaves a task that is somewhere else by now, that an agent works on, or that the person can't open", async () => {
    for (const stands of [task({ status: "todo" }), task({ running: { runId: "run-10" } as never }), null]) {
      const { context, send, notify } = setting(stands);
      await checkResults(context, [result("run-9", { taskId: "SAL-4" })]);
      await uncheckResults(context, [result("run-9", { taskId: "SAL-4" })]);
      expect(send).not.toHaveBeenCalled();
      expect(notify.success).toHaveBeenCalledTimes(1);
      expect(notify.error).not.toHaveBeenCalled();
    }
  });

  it("throws when the server doesn't take it, and says how many didn't go back", async () => {
    const { context, markDone, undoDone, notify } = setting();
    markDone.mockRejectedValueOnce(new Error("Not today"));
    await expect(checkResults(context, [result("run-9")])).rejects.toThrow("Not today");
    expect(notify.success).not.toHaveBeenCalled();

    undoDone.mockRejectedValueOnce(new Error("Not found"));
    expect(await uncheckResults(context, [result("run-9"), result("run-3")])).toBe(false);
    expect(notify.error).toHaveBeenCalledWith("Couldn't put back 1 result", { description: "Not found" });
  });
});
