import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MoveOutcome } from "../move";
import type { Task, TaskSummary, UpdateTaskInput } from "../types";

/* "Mark done" for one task, for several, and for a lead's task with the parts its subagents did, and Undo. */

const said = vi.hoisted(() => ({
  toasts: [] as { kind: "success" | "error"; title: string; description?: string; undo?: () => void }[],
  sent: [] as { id: string; input: UpdateTaskInput }[],
  answer: (id: string, input: UpdateTaskInput): Promise<unknown> => Promise.resolve({ id, input }),
}));

vi.mock("@otterflo/ui/components/sonner", () => {
  const say = (kind: "success" | "error") => (title: string, options?: { description?: string; action?: { onClick: () => void } }) =>
    void said.toasts.push({ kind, title, ...(options?.description ? { description: options.description } : {}), ...(options?.action ? { undo: options.action.onClick } : {}) });
  return { toast: { success: say("success"), error: say("error") } };
});
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  tasksApi: { updateTask: (_workspace: string, id: string, input: UpdateTaskInput) => (said.sent.push({ id, input }), said.answer(id, input)) },
}));

const { canFinish, doneText, finishTasks, partsToFinish, putBack, ranksOnTop, useMarkDone } = await import("../mark-done");
const { taskKeys } = await import("../queries");

const WS = "ws-done";

function task(id: string, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    title: id,
    status: "in_review",
    priority: "none",
    assignee: null,
    labels: [],
    due: null,
    rank: "a0",
    teamId: "dev",
    projectId: null,
    path: `/Development/tasks/${id}.md`,
    updatedAt: "2026-12-04T09:00:00.000Z",
    error: null,
    running: null,
    lastRun: null,
    ...extra,
  };
}

const RUNNING = { runId: "run-1", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-04T09:00:00.000Z" };
const PARENT = { id: "DEV-12", title: "Tables in pages" };
const whole = (summary: TaskSummary): Task => ({ ...summary, nodeId: summary.nodeId ?? null, description: "", version: 2, startedBy: null, createdAt: "", createdBy: null, updatedBy: null }) as Task;
const moved = (summary: TaskSummary): MoveOutcome => ({ kind: "moved", task: whole(summary) });

describe("what Mark done can finish", () => {
  it("is an open task that nobody works on, and whose file reads", () => {
    expect(canFinish(task("DEV-1"))).toBe(true);
    expect(canFinish(task("DEV-1", { status: "backlog" }))).toBe(true);
    for (const extra of [{ status: "done" }, { status: "canceled" }, { status: null }, { id: null }, { error: "No title" }, { running: RUNNING }] as Partial<TaskSummary>[]) {
      expect(canFinish(task("DEV-1", extra)), JSON.stringify(extra)).toBe(false);
    }
  });

  it("is of a lead's subagents only what waits to be looked at", () => {
    const tasks = [
      task("DEV-12", { helpers: { total: 5, done: 3 } } as Partial<TaskSummary>),
      task("DEV-13", { parent: PARENT }),
      task("DEV-14", { parent: PARENT, status: "in_progress", running: RUNNING }),
      task("DEV-15", { parent: PARENT, status: "in_review", running: RUNNING }),
      task("DEV-16", { parent: PARENT, status: "todo" }),
      task("DEV-17", { parent: { id: "DEV-99", title: "Another" } }),
      task("DEV-18", { parent: PARENT }),
    ];
    expect(partsToFinish(tasks, "DEV-12").map(({ id }) => id)).toEqual(["DEV-13", "DEV-18"]);
  });
});

describe("where finished tasks go", () => {
  it("is above everything their team has in Done, in the order they come", () => {
    const all = [task("DEV-1", { status: "done", rank: "a0" }), task("DEV-2", { status: "done", rank: "a5" }), task("MKT-1", { teamId: "mkt", status: "done", rank: "Zz" })];
    const [one, two, three] = [task("DEV-7", { rank: "a9" }), task("DEV-8"), task("MKT-9", { teamId: "mkt" })];
    const ranks = ranksOnTop([one!, two!, three!], all);
    const [first, second, other] = ["DEV-7", "DEV-8", "MKT-9"].map((id) => ranks.get(id)!);
    expect(first! < second!).toBe(true);
    expect(second! < "a0").toBe(true);
    // Another team's Done has places of its own.
    expect(other! < "Zz").toBe(true);
  });

  it("is a place of its own when Done is empty, or holds only places nobody can read", () => {
    expect([...ranksOnTop([task("DEV-7")], []).values()]).toEqual(["a0"]);
    expect([...ranksOnTop([task("DEV-7")], [task("DEV-1", { status: "done", rank: "no place" })]).values()]).toEqual(["a0"]);
  });
});

describe("finishing several", () => {
  it("sends each its status and place, four at a time, and says which couldn't go and why", async () => {
    let under = 0;
    let most = 0;
    const tasks = Array.from({ length: 9 }, (_, index) => task(`DEV-${index + 1}`));
    const finished = await finishTasks(tasks, tasks, async (each, plan) => {
      most = Math.max(most, ++under);
      await new Promise((resolve) => setTimeout(resolve, 1));
      under -= 1;
      expect(plan.status).toBe("done");
      if (each.id === "DEV-3") return { kind: "failed", error: new Error("The disk is full.") };
      if (each.id === "DEV-4") return { kind: "conflict", current: whole(each) };
      return moved({ ...each, ...plan });
    });
    expect(most).toBe(4);
    // As they were, so Undo knows where each one stood.
    expect(finished.done).toEqual(tasks.filter(({ id }) => id !== "DEV-3" && id !== "DEV-4"));
    expect(finished.left.map(({ task: { id }, why }) => [id, why])).toEqual([
      ["DEV-3", "The disk is full."],
      ["DEV-4", "Someone changed it a moment ago."],
    ]);
  });

  it("puts each back in the status and the place it had", async () => {
    const plans: unknown[] = [];
    const left = await putBack([task("DEV-1", { rank: "a3" }), task("DEV-2", { status: "todo", rank: null })], async (each, plan) => {
      plans.push([each.id, plan]);
      return each.id === "DEV-2" ? { kind: "failed", error: new Error("No connection") } : moved(each);
    });
    expect(plans).toEqual([
      ["DEV-1", { status: "in_review", rank: "a3" }],
      // It had no place: the server gives it one, at the end.
      ["DEV-2", { status: "todo" }],
    ]);
    expect(left.map(({ task: { id } }) => id)).toEqual(["DEV-2"]);
  });

  it("says what is done in one line", () => {
    const [lead, a, b] = [task("DEV-12"), task("DEV-13"), task("DEV-14")];
    expect(doneText({ done: [lead!] })).toBe("DEV-12 is done");
    expect(doneText({ done: [lead!, a!, b!] })).toBe("3 tasks are done");
    expect(doneText({ done: [lead!] }, "DEV-12")).toBe("DEV-12 is done");
    expect(doneText({ done: [lead!, a!] }, "DEV-12")).toBe("DEV-12 is done, and a task its subagent did");
    expect(doneText({ done: [lead!, a!, b!] }, "DEV-12")).toBe("DEV-12 is done, and 2 tasks its subagents did");
    // The lead's own couldn't go: nobody reads that it did.
    expect(doneText({ done: [a!, b!] }, "DEV-12")).toBe("2 tasks are done");
  });
});

describe("Mark done and Undo", () => {
  beforeEach(() => {
    said.toasts.length = 0;
    said.sent.length = 0;
  });

  function markDone(tasks: TaskSummary[]) {
    const client = new QueryClient();
    client.setQueryData(taskKeys.list(WS, {}), tasks);
    let run!: ReturnType<typeof useMarkDone>;
    const Hook = () => {
      run = useMarkDone(WS);
      return null;
    };
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Hook)));
    const list = () => Object.fromEntries(client.getQueryData<TaskSummary[]>(taskKeys.list(WS, {}))!.map((each) => [each.id, `${each.status} ${each.rank}`]));
    said.answer = (id, input) => Promise.resolve(whole({ ...client.getQueryData<TaskSummary[]>(taskKeys.list(WS, {}))!.find((each) => each.id === id)!, ...(input as Partial<TaskSummary>) }));
    return { run, list };
  }

  it("moves a lead's task and its subagents' parts at once, says so once, and puts all of them back", async () => {
    const lead = task("DEV-12", { rank: "a2" });
    const tasks = [task("DEV-1", { status: "done", rank: "a0" }), lead, task("DEV-13", { rank: "a3", parent: PARENT }), task("DEV-14", { rank: "a4", parent: PARENT, status: "in_progress", running: RUNNING })];
    const { run, list } = markDone(tasks);
    const done = run([lead, ...partsToFinish(tasks, "DEV-12")], "DEV-12");
    // The lists show it before the API has answered, on top of Done.
    expect(list()).toMatchObject({ "DEV-12": expect.stringMatching(/^done [A-Z]/), "DEV-13": expect.stringMatching(/^done [A-Z]/), "DEV-14": "in_progress a4" });
    await done;
    expect(said.toasts).toHaveLength(1);
    expect(said.toasts[0]).toMatchObject({ kind: "success", title: "DEV-12 is done, and a task its subagent did" });

    said.toasts[0]!.undo!();
    await vi.waitFor(() => expect(said.sent).toHaveLength(4));
    await vi.waitFor(() => expect(list()).toEqual({ "DEV-1": "done a0", "DEV-12": "in_review a2", "DEV-13": "in_review a3", "DEV-14": "in_progress a4" }));
    expect(said.toasts).toHaveLength(1);
  });

  it("finishes the task of an open page first, by the page's own save, and its parts only after that", async () => {
    const lead = task("DEV-12", { rank: "a2" });
    const part = task("DEV-13", { rank: "a3", parent: PARENT });
    const { run } = markDone([lead, part]);
    const change = vi.fn(() => Promise.resolve(false));
    await run([lead, part], "DEV-12", { change });
    // The page said why it didn't go. Nothing else is done with it.
    expect(said.sent).toEqual([]);
    expect(said.toasts).toEqual([]);

    change.mockResolvedValue(true);
    await run([lead, part], "DEV-12", { change });
    expect(change).toHaveBeenLastCalledWith({ status: "done", rank: expect.any(String) });
    expect(said.sent.map(({ id }) => id)).toEqual(["DEV-13"]);
    expect(said.toasts[0]!.title).toBe("DEV-12 is done, and a task its subagent did");
    said.toasts[0]!.undo!();
    await vi.waitFor(() => expect(said.sent.slice(1).map(({ id, input }) => [id, input.status, input.rank])).toEqual([["DEV-12", "in_review", "a2"], ["DEV-13", "in_review", "a3"]]));
  });

  it("says in the page's own words what became of one task", async () => {
    const one = task("DEV-1");
    const { run } = markDone([one]);
    await run([one], "DEV-1", { change: () => Promise.resolve(true), says: "DEV-1 is approved" });
    expect(said.toasts[0]!.title).toBe("DEV-1 is approved");
  });

  it("puts a card back and says why when it can't be saved", async () => {
    const one = task("DEV-1");
    const { run, list } = markDone([one]);
    said.answer = () => Promise.reject(new Error("You can't change this folder."));
    await run([one]);
    expect(list()).toEqual({ "DEV-1": "in_review a0" });
    expect(said.toasts).toEqual([{ kind: "error", title: "Couldn't finish DEV-1", description: "You can't change this folder." }]);
  });

  it("says when something couldn't be put back", async () => {
    const one = task("DEV-1");
    const { run } = markDone([one]);
    await run([one]);
    said.answer = () => Promise.reject(new Error("No connection"));
    said.toasts[0]!.undo!();
    await vi.waitFor(() => expect(said.toasts).toHaveLength(2));
    expect(said.toasts[1]).toEqual({ kind: "error", title: "Couldn't put back DEV-1", description: "DEV-1: No connection" });
  });
});
