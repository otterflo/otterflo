import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { Task, TaskSummary, UpdateTaskInput } from "../types";

/* What someone sees while a card is on its way: it stands at its new place at once, and never flickers. */

const server = vi.hoisted(() => ({
  update: (_id: string, _input: UpdateTaskInput): Promise<unknown> => Promise.reject(new Error("not set")),
  list: (): Promise<unknown> => Promise.resolve([]),
}));

vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  tasksApi: { updateTask: (_workspace: string, id: string, input: UpdateTaskInput) => server.update(id, input), allTasks: () => server.list() },
}));

const { taskKeys, tasksQuery, useSendMove } = await import("../queries");

const WS = "ws-moves";

const CARD: TaskSummary = {
  id: "MKT-12",
  title: "Write the launch FAQ",
  status: "in_review",
  priority: "urgent",
  assignee: { type: "user", id: "u-alex", name: "Alex Morgan" },
  startedBy: { id: "u-alex", name: "Alex Morgan" },
  reviewer: { type: "user", id: "u-drew", name: "Drew Ellis" },
  labels: ["launch"],
  due: "2026-12-30",
  rank: "a1",
  teamId: "mkt",
  projectId: null,
  path: "/Marketing/tasks/MKT-12 Write the launch FAQ.md",
  nodeId: "node-12",
  icon: "icon:of-rocket:red",
  design: "/Marketing/Designs/FAQ",
  designs: ["design-1"],
  updatedAt: "2026-12-27T09:00:00.000Z",
  error: null,
  running: null,
  lastRun: { status: "finished", changedFiles: 2, agent: { id: "otterflo", name: "Otterflo" } },
} as TaskSummary;
const OTHER: TaskSummary = { ...CARD, id: "MKT-13", nodeId: "node-13", title: "Another", rank: "a2" };

/** What the API answers to a change: the task without what only the list knows. */
function answered(change: Partial<TaskSummary>, version = 5): Task {
  const { designs: _designs, ...rest } = { ...CARD, ...change };
  return { ...rest, description: "Six questions.", version, createdAt: "2026-12-20T09:00:00.000Z", createdBy: null, updatedBy: null } as unknown as Task;
}

function later<T>() {
  let give!: (value: T) => void;
  const answer = new Promise<T>((resolve) => (give = resolve));
  return { answer, give };
}

let client: QueryClient;
let send: ReturnType<typeof useSendMove>;
const card = () => client.getQueryData<TaskSummary[]>(taskKeys.list(WS, {}))?.find(({ id }) => id === "MKT-12");

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(taskKeys.list(WS, {}), [CARD, OTHER]);
  const Hook = () => {
    send = useSendMove(WS);
    return null;
  };
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Hook)));
});

describe("a card on its way", () => {
  it("is at its new place at once, and keeps its icon, its agent, its reviewer and its pictures after the save", async () => {
    const { answer, give } = later<Task>();
    server.update = () => answer;
    const done = send(CARD, { status: "done", rank: "Zz" });
    expect(card()).toEqual({ ...CARD, status: "done", rank: "Zz" });
    give(answered({ status: "done", rank: "Zz" }));
    expect((await done).kind).toBe("moved");
    expect(card()).toMatchObject({ ...CARD, status: "done", rank: "Zz" });
  });

  it("isn't put back by a list that was on its way before it, nor by one that comes before its answer", async () => {
    const old = later<TaskSummary[]>();
    server.list = () => old.answer;
    const reading = client.refetchQueries({ queryKey: taskKeys.list(WS, {}) });
    const { answer, give } = later<Task>();
    server.update = () => answer;
    const done = send(CARD, { status: "in_progress", rank: "a5" });
    old.give([CARD, OTHER]);
    await reading;
    expect(card()).toMatchObject({ status: "in_progress", rank: "a5" });

    server.list = () => Promise.resolve([CARD, { ...OTHER, title: "Renamed by someone else" }]);
    const list = await client.fetchQuery(tasksQuery(WS, {}));
    expect(list.map(({ title }) => title)).toContain("Renamed by someone else");
    expect(card()).toMatchObject({ status: "in_progress", rank: "a5" });

    give(answered({ status: "in_progress", rank: "a5" }));
    await done;
    expect(card()).toMatchObject({ status: "in_progress", rank: "a5" });
  });

  it("stays where the second drag put it when the first one's answer comes, and the second is based on the first", async () => {
    const answers = [later<Task>(), later<Task>()];
    const sent: UpdateTaskInput[] = [];
    server.update = (_id, input) => {
      sent.push(input);
      return answers[sent.length - 1]!.answer;
    };
    const first = send(CARD, { status: "in_progress", rank: "a5" });
    const second = send(card()!, { status: "todo", rank: "a7" });
    answers[0]!.give(answered({ status: "in_progress", rank: "a5" }, 6));
    await first;
    expect(card()).toMatchObject({ status: "todo", rank: "a7" });
    answers[1]!.give(answered({ status: "todo", rank: "a7" }, 7));
    await second;
    expect(card()).toMatchObject({ status: "todo", rank: "a7" });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ status: "todo", rank: "a7" });
    // Its version came with the first answer, or the second would lose to it.
    expect(sent[1]!.baseVersion).toBe(6);
  });

  it("takes what the other person made of it when they were first", async () => {
    const current = answered({ status: "done", rank: "Zz", title: "Write the launch FAQ, short" }, 9);
    server.update = () => Promise.reject(new ApiError("api", 409, "conflict", "The task changed.", { error: { code: "conflict", message: "Changed", current } }));
    expect((await send(CARD, { status: "todo", rank: "a0" })).kind).toBe("conflict");
    expect(card()).toMatchObject({ status: "done", rank: "Zz", title: "Write the launch FAQ, short", designs: ["design-1"] });
  });

  it("goes back when it couldn't be saved, and keeps what changed in it meanwhile", async () => {
    const { answer, give } = later<never>();
    server.update = () => answer;
    const done = send(CARD, { status: "done", rank: "Zz" });
    client.setQueryData<TaskSummary[]>(taskKeys.list(WS, {}), (list) => list!.map((each) => (each.id === "MKT-12" ? { ...each, title: "A better title" } : each)));
    give(Promise.reject(new Error("No connection")) as never);
    expect((await done).kind).toBe("failed");
    expect(card()).toMatchObject({ status: "in_review", rank: "a1", title: "A better title" });
  });
});
