import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { routineKeys } from "../api";
import { checkResult, type CheckContext } from "../use-check-result";
import { taskKeys } from "@/features/tasks/queries";
import type { Task, TaskSummary } from "@/features/tasks/types";

const WS = "ws";
const ROUTINE = { id: "routine", name: "Monday client report" };
const RESULT = { run: { id: "run", status: "finished" }, taskId: "DEV-12" };

const task = (part: Partial<TaskSummary> = {}) => ({ id: "DEV-12", title: "Client report", status: "in_review", teamId: "dev", rank: null, running: null, problems: [], parent: null, ...part }) as unknown as Task;

function setUp(part: { task?: Partial<TaskSummary>; marks?: string[]; fails?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const answer = task(part.task);
  vi.spyOn(queryClient, "fetchQuery").mockImplementation((async () => answer) as never);
  const refreshed = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  const send = vi.fn(async (moved: TaskSummary, plan: { status: string }) => ({ kind: "moved" as const, task: { ...moved, ...plan } as unknown as Task }));
  const api = {
    checkResults: vi.fn(async () => {
      if (part.fails) throw new Error("No connection.");
      return { runIds: part.marks ?? ["run"] };
    }),
    uncheckResult: vi.fn(async () => undefined),
  };
  const notify = { success: vi.fn(), error: vi.fn() };
  const context = { workspaceId: WS, queryClient, send, api, notify } as unknown as CheckContext;
  return { context, send, api, notify, refreshed };
}

/** What its toast offers. */
const pressUndo = async ({ notify, api }: ReturnType<typeof setUp>) => {
  notify.success.mock.calls[0]![1].action.onClick();
  await vi.waitFor(() => expect(api.uncheckResult).toHaveBeenCalled());
};

describe("Looks good", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("checks the run, says so, and finishes the task it made", async () => {
    const now = setUp();
    await checkResult(now.context, ROUTINE, RESULT);
    expect(now.api.checkResults).toHaveBeenCalledWith(WS, ["run"]);
    expect(now.send).toHaveBeenCalledWith(expect.objectContaining({ id: "DEV-12" }), expect.objectContaining({ status: "done" }));
    expect(now.notify.success).toHaveBeenCalledWith("You checked Monday client report", expect.anything());
    expect(now.refreshed).toHaveBeenCalledWith({ queryKey: routineKeys.firings(WS, "routine") });
    // The Inbox's results are read with the tasks.
    expect(now.refreshed).toHaveBeenCalledWith({ queryKey: taskKeys.all(WS) });
  });

  it("leaves a task alone that isn't in review, or that somebody else has to finish", async () => {
    for (const part of [{ status: "todo" }, { status: "done" }, { running: { runId: "other" } }] as Array<Partial<TaskSummary>>) {
      const now = setUp({ task: part });
      await checkResult(now.context, ROUTINE, RESULT);
      expect(now.send).not.toHaveBeenCalled();
      expect(now.notify.success).toHaveBeenCalled();
    }
  });

  it("takes both back", async () => {
    const now = setUp();
    await checkResult(now.context, ROUTINE, RESULT);
    await pressUndo(now);
    expect(now.api.uncheckResult).toHaveBeenCalledWith(WS, "run");
    await vi.waitFor(() => expect(now.send).toHaveBeenLastCalledWith(expect.objectContaining({ id: "DEV-12" }), { status: "in_review" }));
  });

  it("says nothing of its own when it wasn't theirs any more: the page shows who has it", async () => {
    const now = setUp({ marks: [] });
    await checkResult(now.context, ROUTINE, RESULT);
    expect(now.notify.success).not.toHaveBeenCalled();
    expect(now.send).not.toHaveBeenCalled();
    expect(now.refreshed).toHaveBeenCalledWith({ queryKey: routineKeys.firings(WS, "routine") });
  });

  it("says when it couldn't, and moves nothing", async () => {
    const now = setUp({ fails: true });
    await checkResult(now.context, ROUTINE, RESULT);
    expect(now.notify.error).toHaveBeenCalledWith("Couldn't mark it checked", { description: "No connection." });
    expect(now.send).not.toHaveBeenCalled();
  });
});
