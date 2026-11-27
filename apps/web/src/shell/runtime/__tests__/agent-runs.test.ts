import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_WORKING_MS, AgentActivityStore } from "../agent-activity";

const claude = { id: "claude-code", name: "Claude Code" };
const codex = { id: "codex", name: "Codex" };

describe("agent activity from runs", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("counts a run as working until it ends, runs waiting for someone first", () => {
    const store = new AgentActivityStore();
    store.setRuns("runs", [
      { runId: "r1", agent: claude, userId: "u_alex", userName: "Alex Morgan" },
      { runId: "r2", agent: codex, userId: "u_dana", userName: "Dana Brooks", waiting: true },
    ]);
    expect(store.getSnapshot().agents).toEqual([
      { agent: codex, userName: "Dana Brooks", userId: "u_dana", runId: "r2", waiting: true },
      { agent: claude, userName: "Alex Morgan", userId: "u_alex", runId: "r1" },
    ]);

    vi.advanceTimersByTime(10 * AGENT_WORKING_MS);
    expect(store.getSnapshot().agents).toHaveLength(2);

    store.setRuns("runs", []);
    expect(store.getSnapshot().agents).toEqual([]);
    store.dispose();
  });

  it("keeps a file a run writes marked while the run goes, and clears it when the run ends", () => {
    const store = new AgentActivityStore();
    store.setRuns("runs", [{ runId: "r1", agent: claude, userId: "u_alex", userName: "Alex Morgan" }]);
    store.report({ agent: claude, userName: "Alex Morgan", userId: "u_alex", nodeId: "plan" });
    expect(store.getSnapshot().nodes.has("plan")).toBe(true);
    // The write belongs to the run, so the agent is listed once.
    expect(store.getSnapshot().agents).toHaveLength(1);

    vi.advanceTimersByTime(AGENT_WORKING_MS * 3);
    expect(store.getSnapshot().nodes.has("plan")).toBe(true);

    store.setRuns("runs", []);
    expect(store.getSnapshot().nodes.size).toBe(0);
    expect(store.getSnapshot().agents).toEqual([]);
    store.dispose();
  });

  it("clears a run's marks at once when it ends, even inside the guess's window", () => {
    const store = new AgentActivityStore();
    store.setRuns("runs", [{ runId: "r1", agent: claude, userId: "u_alex", userName: "Alex Morgan" }]);
    store.report({ agent: claude, userName: "Alex Morgan", userId: "u_alex", nodeId: "plan" });
    vi.advanceTimersByTime(1_000);
    store.setRuns("runs", []);
    expect(store.getSnapshot().nodes.size).toBe(0);
    store.dispose();
  });

  it("still guesses for agents with no run, such as an MCP client with an API key", async () => {
    const store = new AgentActivityStore();
    store.setRuns("runs", [{ runId: "r1", agent: claude, userId: "u_alex", userName: "Alex Morgan" }]);
    store.report({ agent: codex, userName: "Sam Carter", userId: "u_sam", nodeId: "notes" });
    expect(store.getSnapshot().agents.map((entry) => entry.agent.id)).toEqual(["claude-code", "codex"]);
    await vi.advanceTimersByTimeAsync(AGENT_WORKING_MS + 20);
    expect(store.getSnapshot().nodes.has("notes")).toBe(false);
    expect(store.getSnapshot().agents.map((entry) => entry.agent.id)).toEqual(["claude-code"]);
    store.dispose();
  });

  it("merges sources and keeps the snapshot when nothing changed", () => {
    const store = new AgentActivityStore();
    const listener = vi.fn();
    store.subscribe(listener);
    const run = { runId: "r1", agent: claude, userId: "u_alex", userName: "Alex Morgan" };
    store.setRuns("chats", [run]);
    store.setRuns("tasks", [run]);
    expect(store.getSnapshot().agents).toHaveLength(1);
    const calls = listener.mock.calls.length;
    store.setRuns("chats", [{ ...run }]);
    expect(listener.mock.calls.length).toBe(calls);
    store.dispose();
  });
});
