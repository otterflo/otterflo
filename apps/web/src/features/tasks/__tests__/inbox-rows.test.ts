import { QueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { answeredItems } from "@/features/inbox/answered";
import { ItemStateProvider } from "@/features/inbox/item-page";
import { emptyTree } from "@/lib/tree/tree-state";
import { taskLine, tasksToCheck, taskRowKey } from "../inbox-rows";
import { finishTask, TaskToCheckView, type FinishContext } from "../inbox-view";
import { activityQuery, taskQuery } from "../queries";
import type { Task, TaskSummary } from "../types";

/* The tasks that wait in somebody's Inbox for their look: which ones, how each reads, and Mark done there. */

vi.stubGlobal("localStorage", memoryStorage());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));

const task = (more: Partial<TaskSummary> = {}): TaskSummary =>
  ({ id: "CS-33", title: "Help article: exports", status: "in_review", teamId: "cs", path: "/Customer Success/Tasks/CS-33.md", rank: "a1", updatedAt: "2026-12-28T09:00:00.000Z", reviewer: { type: "user", id: ALEX, name: "Alex Morgan" }, assignee: null, running: null, error: null, lastRun: { status: "completed", changedFiles: 1, agent: { id: "otterflo", name: "Otterflo" } }, ...more }) as unknown as TaskSummary;
const keys = (tasks: TaskSummary[], spokenFor: string[] = []) => tasksToCheck(tasks, ALEX, new Set(spokenFor)).map((row) => row.key);

describe("which tasks wait for a look", () => {
  it("are those in review that name the person", () => {
    expect(keys([task(), task({ id: "CS-34", reviewer: { type: "user", id: "u-sam", name: "Sam Taylor" } }), task({ id: "CS-35", reviewer: null })])).toEqual(["task:CS-33"]);
  });

  it("one leaves when it leaves In review, and while an agent works on it", () => {
    for (const moved of [{ status: "done" }, { status: "in_progress" }, { running: { runId: "r1", agentName: "Otterflo", startedFor: "Alex Morgan" } }]) expect(keys([task(moved as Partial<TaskSummary>)])).toEqual([]);
  });

  it("one that a card or a result in the Inbox is about isn't said twice", () => {
    expect(keys([task(), task({ id: "CS-40" })], ["CS-33"])).toEqual(["task:CS-40"]);
  });

  it("say who did the work, and the task's code", () => {
    const line = (more: Partial<TaskSummary> = {}) => taskLine({ key: "k", at: "", task: task(more) }, { viewerId: ALEX, handled: false, teamOf: () => null });
    expect(line()).toMatchObject({ title: "Check Help article: exports", from: "Otterflo", note: "CS-33", teamId: "cs" });
    expect(line({ lastRun: null, assignee: { type: "user", id: "u-sam", name: "Sam Taylor" } })).toMatchObject({ from: "Sam Taylor", face: { person: { name: "Sam Taylor" } } });
    expect(line({ lastRun: null })).toMatchObject({ from: "Tasks", face: { icon: "tasks" } });
  });
});

describe("its page", () => {
  const drawn = async (more: Partial<TaskSummary> = {}) => {
    const app = await appAt("/w/acme/inbox");
    app.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
    const row = tasksToCheck([task(more)], ALEX, new Set())[0]!;
    app.queryClient.setQueryData(taskQuery(ACME, "CS-33").queryKey, { ...task(more), description: "Say what an export has in it." } as Task);
    app.queryClient.setQueryData(activityQuery(ACME, "CS-33").queryKey, [{ type: "comment", at: "2026-12-28T08:00:00.000Z", by: { userId: "u-sam", name: "Sam Taylor", agent: null }, comment: { id: "c1", taskId: "CS-33", content: "Short is fine.", author: { userId: "u-sam", name: "Sam Taylor", agent: null }, createdAt: "2026-12-28T08:00:00.000Z" } }]);
    const line = taskLine(row, { viewerId: ALEX, handled: false, teamOf: () => null });
    const open = { label: "Open the task", onOpen: () => undefined };
    const html = app.drawn(createElement(ItemStateProvider, { value: { end: null, offline: false, open } }, createElement(TaskToCheckView, { item: row, line, handled: false, onAnswered: () => undefined })));
    return html.replace(/<[^>]+>/g, "|").replace(/&#x27;/g, "'").replace(/(?:\|\s*)+/g, "|");
  };

  it("has what was asked, the newest comment, and Mark done", async () => {
    const words = await drawn();
    for (const each of ["|Say what an export has in it.|", "|Sam| wrote|", "|Short is fine.|", "|Mark done|", "|Open the task|"]) expect(words.replace("Sam wrote", "Sam| wrote")).toContain(each);
  });

  it("a design somebody asked for is approved on its task, not here", async () => {
    const words = await drawn({ design: "/Customer Success/Export page.design" });
    expect(words).toContain("|Open the task|");
    expect(words).not.toContain("Mark done");
  });
});

describe("Mark done", () => {
  beforeEach(() => vi.restoreAllMocks());
  const setting = (kind: "moved" | "conflict" = "moved") => {
    const send = vi.fn(async (moved: TaskSummary) => ({ kind, task: moved, current: null }));
    const notify = { success: vi.fn(), error: vi.fn() };
    return { send, notify, context: { workspaceId: ACME, queryClient: new QueryClient(), send, notify } as unknown as FinishContext };
  };

  it("says so, and Undo puts it back where it was and in the Inbox", async () => {
    const { context, send, notify } = setting();
    answeredItems.add(taskRowKey("CS-33"), 1);
    await finishTask(context, task());
    expect(send.mock.calls[0]).toMatchObject([{ id: "CS-33" }, { status: "done" }]);
    const [says, { action }] = notify.success.mock.calls[0] as [string, { action: { onClick: () => void } }];
    expect(says).toBe("CS-33 is done");
    action.onClick();
    await vi.waitFor(() => expect(answeredItems.keys().has("task:CS-33")).toBe(false));
    expect(send.mock.calls[1]).toMatchObject([{ id: "CS-33" }, { status: "in_review", rank: "a1" }]);
  });

  it("leaves it in the Inbox when somebody changed it a moment ago", async () => {
    const { context, notify } = setting("conflict");
    await expect(finishTask(context, task())).rejects.toThrow("Someone changed it a moment ago.");
    expect(notify.success).not.toHaveBeenCalled();
  });
});
