import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentActivityStore } from "../agent-activity";
import { SyncActivityStore } from "../sync-activity";

const claude = { id: "claude-code", name: "Claude Code" };
const codex = { id: "codex", name: "Codex" };

describe("agent activity", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("counts an agent as working until its time runs out", async () => {
    const store = new AgentActivityStore();
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().agents.length));

    store.report({ agent: claude, userName: "Alex Morgan", nodeId: "plan" }, 1_000);
    expect(store.getSnapshot().agents).toEqual([{ agent: claude, userName: "Alex Morgan" }]);
    expect(store.getSnapshot().nodes.has("plan")).toBe(true);

    await vi.advanceTimersByTimeAsync(1_100);
    expect(store.getSnapshot().agents).toEqual([]);
    expect(store.getSnapshot().nodes.size).toBe(0);
    expect(seen).toEqual([1, 0]);
    store.dispose();
  });

  it("lists each agent once, newest first, and keeps the snapshot stable between changes", () => {
    const store = new AgentActivityStore();
    store.report({ agent: claude, userName: "Alex Morgan", nodeId: "a" });
    vi.advanceTimersByTime(10);
    store.report({ agent: claude, userName: "Alex Morgan", nodeId: "b" });
    vi.advanceTimersByTime(10);
    store.report({ agent: codex, userName: "Dana Brooks" });
    const snapshot = store.getSnapshot();
    expect(snapshot.agents.map((item) => item.agent.id)).toEqual(["codex", "claude-code"]);
    expect([...snapshot.nodes].sort()).toEqual(["a", "b"]);
    expect(store.getSnapshot()).toBe(snapshot);
    store.dispose();
  });
});

describe("sync activity", () => {
  it("tracks writes while they run", async () => {
    const store = new SyncActivityStore();
    let finish!: () => void;
    const write = store.track({ kind: "upload", label: "plan.md", parentId: "m" }, () => new Promise<void>((resolve) => (finish = resolve)));
    expect(store.getSnapshot().running).toBe(1);
    expect(store.getSnapshot().tasks[0]?.parentId).toBe("m");
    finish();
    await write;
    expect(store.getSnapshot().running).toBe(0);
    expect(store.getSnapshot().tasks).toEqual([]);
  });

  it("keeps a failed write with a retry until it works", async () => {
    const store = new SyncActivityStore();
    const attempt = vi.fn().mockRejectedValueOnce(new Error("Can't reach file storage.")).mockResolvedValueOnce("ok");
    await expect(store.track({ kind: "save", label: "plan.md", nodeId: "plan" }, attempt)).rejects.toThrow("Can't reach");
    const failed = store.getSnapshot().failed;
    expect(failed).toHaveLength(1);
    expect(failed[0]?.error).toBe("Can't reach file storage.");

    failed[0]?.retry?.();
    await vi.waitFor(() => expect(store.getSnapshot().failed).toHaveLength(0));
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("marks the rows it is writing", () => {
    const store = new SyncActivityStore();
    void store.track({ kind: "save", label: "plan.md", nodeId: "plan" }, () => new Promise(() => {}));
    expect(store.getSnapshot().busyNodes.has("plan")).toBe(true);
  });
});
