import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import tools from "../../../../../../packages/agent-registry/tools.json";
import { applyRunEvents, emptyRunState, type RunState } from "../run-state";
import type { RunEvent } from "../run-types";
import { pageRefresh, SETTLE_MS, TOOL_REFRESH } from "../tool-refresh";
import { runsStore } from "../use-runs";

/** The page beside a chat after an agent's step: what is asked again, when, and how often. */

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const WS = "ws-1";
const tasks = ["workspaces", WS, "tasks"];
const history = ["workspaces", WS, "history"];
const place = { workspaceId: WS, chatId: "chat-1", taskId: null };

let seq = 0;
const started = (stepId: string, tool: string): RunEvent => ({ type: "step.started", seq: ++seq, stepId, tool: { name: tool, server: "otterflo" }, title: tool });
const finished = (stepId: string, at = NOW): RunEvent => ({ type: "step.finished", seq: ++seq, stepId, status: "ok", summary: "", at });

/** A run of the chat that took these steps. */
function ranWith(tools: string[], change: Partial<NonNullable<RunState["run"]>> = {}): RunState {
  const run = { id: "run-1", chatId: "chat-1", taskId: null, finishedAt: null, ...change } as NonNullable<RunState["run"]>;
  return applyRunEvents({ ...emptyRunState("run-1"), run }, tools.flatMap((tool, index) => [started(`s${index}`, tool), finished(`s${index}`)]));
}

function follow() {
  const queryClient = new QueryClient();
  const asked: unknown[] = [];
  vi.spyOn(queryClient, "invalidateQueries").mockImplementation(async (filters) => void asked.push(filters?.queryKey));
  return { page: pageRefresh(queryClient, WS), asked };
}

beforeEach(() => {
  seq = 0;
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => vi.useRealTimers());

describe("what a tool changes", () => {
  it("names tools agents have, and only ones that change something", () => {
    const known = tools.tools as Record<string, { readOnly?: boolean }>;
    for (const name of Object.keys(TOOL_REFRESH)) expect(known[name], name).toMatchObject({ readOnly: false });
  });

  it("asks again for tasks, routines and pull requests, by the start of their keys", () => {
    expect(TOOL_REFRESH.create_task!(place)).toEqual([tasks]);
    expect(TOOL_REFRESH.update_task!(place)).toEqual([tasks]);
    expect(TOOL_REFRESH.update_routine!(place)).toEqual([["routines", WS], history, ["workspaces", WS, "chats"]]);
    expect(TOOL_REFRESH.change_plugin_rules!(place)).toEqual([["workspaces", WS, "plugins"], ["plugin-accounts"]]);
    // The repos' lists and pages, Code's own list, and the branches of the chat the agent works in.
    expect(TOOL_REFRESH.open_pull_request!(place)).toEqual([["workspaces", WS, "repos"], ["workspaces", WS, "code-changes"], history, ["chats", "chat-1", "branches"]]);
    expect(TOOL_REFRESH.git_push!({ ...place, chatId: null, taskId: "MKT-12" })).toEqual([
      ["workspaces", WS, "repos"],
      ["workspaces", WS, "code-changes"],
      history,
      ["workspaces", WS, "tasks", "branches", "MKT-12"],
    ]);
  });
});

describe("the page beside a chat", () => {
  it("is asked again as a step ends, once for steps that end together", () => {
    const { page, asked } = follow();
    const run = ranWith(["read_file", "create_task", "update_task", "mcp__otterflo__update_routine"]);
    for (const step of ["s0", "s1", "s2", "s3"]) page.event(finished(step), run);
    expect(asked).toEqual([]);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(asked).toEqual([tasks, ["routines", WS], history, ["workspaces", WS, "chats"]]);
    // The next step asks again.
    page.event(finished("s1"), run);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(asked).toHaveLength(5);
  });

  it("is asked once more when the run ends", () => {
    const { page, asked } = follow();
    page.ended(ranWith(["create_task", "create_task", "read_file"]));
    vi.advanceTimersByTime(SETTLE_MS);
    expect(asked).toEqual([tasks]);
  });

  it("isn't asked for steps that only read, or a run read again long after", () => {
    const { page, asked } = follow();
    const run = ranWith(["read_file", "create_task"]);
    page.event(finished("s0"), run);
    page.event(finished("s1", NOW - 3_600_000), run);
    page.ended(ranWith(["create_task"], { finishedAt: "2026-12-26T08:00:00.000Z" }));
    vi.advanceTimersByTime(SETTLE_MS);
    expect(asked).toEqual([]);
  });

  it("follows every run the app reads", async () => {
    const sent = [
      { type: "step.started", seq: 1, stepId: "s1", tool: { name: "create_task", server: "otterflo" }, title: "Create a task" },
      { type: "step.finished", seq: 2, stepId: "s1", status: "ok", summary: "", at: new Date(NOW).toISOString() },
    ];
    const body = sent.map((event) => `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => (String(input).includes("/events") ? new Response(body, { status: 200 }) : new Response("{}", { status: 500 })));
    const queryClient = new QueryClient();
    queryClient.setQueryData([...tasks, "list", {}], []);
    const stop = runsStore(WS, queryClient).watch("run-9");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(queryClient.getQueryState([...tasks, "list", {}])?.isInvalidated).toBe(true);
    stop();
    vi.unstubAllGlobals();
  });
});
