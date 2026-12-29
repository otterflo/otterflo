import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunsStoreChange } from "@/features/chats/runs-store";
import { createTreeStore } from "@/lib/tree/tree-store";
import { event, fullTree } from "@/test/fixtures";
import { followChanges } from "../follow";

type Hears = (data: unknown) => void;
const repos = vi.hoisted(() => ({ hears: new Set<(data: unknown) => void>() }));
vi.mock("@/lib/live/me-events", () => ({
  subscribeMeEvent: (type: string, hears: Hears) => {
    if (type === "github.changes.updated") repos.hears.add(hears);
    return () => repos.hears.delete(hears);
  },
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  repos.hears.clear();
});

function started() {
  const runs = new Set<(change: RunsStoreChange) => void>();
  const tree = createTreeStore();
  const onChange = vi.fn();
  const stop = followChanges({ runs: { subscribeChanges: (hears) => (runs.add(hears), () => runs.delete(hears)) }, tree }, onChange);
  return { tree, onChange, stop, runs, tell: (change: RunsStoreChange) => runs.forEach((hears) => hears(change)) };
}

describe("following what changes", () => {
  it("asks two seconds after a file changed, once for many, and then every ten at most", () => {
    const { tree, onChange } = started();
    tree.load(fullTree());
    vi.advanceTimersByTime(60_000);
    // Its files being there isn't a change.
    expect(onChange).not.toHaveBeenCalled();
    tree.applyEvents([event({ seq: 11, nodeId: "brief", kind: "update" })]);
    tree.applyEvents([event({ seq: 12, nodeId: "brief", kind: "update" })]);
    vi.advanceTimersByTime(1_999);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    tree.applyEvents([event({ seq: 13, nodeId: "brief", kind: "update" })]);
    vi.advanceTimersByTime(9_999);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("asks after a run ended and after work in a repo, not after a card", () => {
    const { onChange, tell } = started();
    tell({ type: "approval_requested", runId: "run-1" } as unknown as RunsStoreChange);
    vi.advanceTimersByTime(20_000);
    expect(onChange).not.toHaveBeenCalled();
    tell({ type: "ended", runId: "run-1", chatId: null });
    vi.advanceTimersByTime(2_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    repos.hears.forEach((hears) => hears({}));
    vi.advanceTimersByTime(10_000);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("stops, also with a question on its way", () => {
    const { tree, onChange, stop, runs, tell } = started();
    tell({ type: "ended", runId: "run-1", chatId: null });
    stop();
    tree.load(fullTree());
    vi.advanceTimersByTime(60_000);
    expect(onChange).not.toHaveBeenCalled();
    expect(runs.size + repos.hears.size).toBe(0);
  });
});
