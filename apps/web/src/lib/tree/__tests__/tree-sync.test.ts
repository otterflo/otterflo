import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeResponse } from "@/lib/storage/types";
import { event, fullTree, node } from "@/test/fixtures";
import { createTreeStore } from "../tree-store";
import { getNode, pathOf } from "../tree-state";
import { TreeSync, type TreeFeedHandlers } from "../tree-sync";

function setup() {
  const getTree = vi.fn<(since?: string | null) => Promise<TreeResponse>>();
  const store = createTreeStore();
  let handlers!: TreeFeedHandlers;
  const feed = { start: vi.fn(), stop: vi.fn(), reconnectNow: vi.fn() };
  const sync = new TreeSync({
    storage: { getTree },
    store,
    createFeed: (h) => {
      handlers = h;
      return feed;
    },
  });
  return { sync, store, getTree, feed, handlers: () => handlers };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("tree sync", () => {
  it("loads the full tree, then follows the feed from its cursor", async () => {
    const { sync, store, getTree, feed, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    const statuses: string[] = [];
    sync.subscribe(() => statuses.push(sync.snapshot.status));

    await sync.start();
    expect(getTree).toHaveBeenCalledWith();
    expect(store.getState().loaded).toBe(true);
    expect(feed.start).toHaveBeenCalledTimes(1);
    expect(handlers().getCursor()).toBe("10");
    expect(statuses).toEqual(["loading", "ready"]);

    handlers().onEvent(event({ seq: 11, nodeId: "m-launch", kind: "rename", nodeKind: "folder", name: "Q1 launch", version: null }));
    expect(pathOf(store.getState(), "plan")).toBe("/Marketing/Q1 launch/plan.md");
    expect(handlers().getCursor()).toBe("11");
    sync.stop();
  });

  it("fills in sizes after content changes with one fetch since the first change", async () => {
    const { sync, store, getTree, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();

    handlers().onEvent(event({ seq: 11, nodeId: "plan", kind: "update", parentId: "m-launch", name: "plan.md", version: 4 }));
    await vi.advanceTimersByTimeAsync(500);
    handlers().onEvent(event({ seq: 12, nodeId: "notes", kind: "create", name: "notes.md" }));
    expect(getNode(store.getState(), "plan")?.size).toBeNull();

    getTree.mockResolvedValueOnce({
      full: false,
      cursor: "12",
      nodes: [
        node({ id: "plan", name: "plan.md", parentId: "m-launch", rootId: "m", version: 4, size: 2048 }),
        node({ id: "notes", name: "notes.md", parentId: "m", rootId: "m", size: 64 }),
      ],
      removed: [],
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(getTree).toHaveBeenLastCalledWith("10");
    expect(getTree).toHaveBeenCalledTimes(2);
    expect(getNode(store.getState(), "plan")?.size).toBe(2048);
    expect(getNode(store.getState(), "notes")?.size).toBe(64);
    expect(store.getState().cursor).toBe("12");
    sync.stop();
  });

  it("doesn't fetch details for renames, moves or folders", async () => {
    const { sync, getTree, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(event({ seq: 11, nodeId: "brief", kind: "rename", name: "summary.md" }));
    handlers().onEvent(event({ seq: 12, nodeId: "f", kind: "create", nodeKind: "folder", name: "Drafts", version: null }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(getTree).toHaveBeenCalledTimes(1);
    sync.stop();
  });

  it("retries the first load with backoff and starts the feed only once loaded", async () => {
    const { sync, getTree, feed } = setup();
    getTree
      .mockRejectedValueOnce(new Error("storage down"))
      .mockRejectedValueOnce(new Error("storage down"))
      .mockResolvedValueOnce(fullTree());

    await sync.start();
    expect(sync.snapshot.status).toBe("error");
    expect(feed.start).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(getTree).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(getTree).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(getTree).toHaveBeenCalledTimes(3);
    expect(sync.snapshot.status).toBe("ready");
    expect(feed.start).toHaveBeenCalledTimes(1);
    sync.stop();
  });

  it("reports the feed's status", async () => {
    const { sync, getTree, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onStatusChange("live");
    expect(sync.snapshot.feed).toBe("live");
    sync.stop();
  });

  it("reloads the whole tree when the feed's cursor is too old, then follows the feed again", async () => {
    const { sync, store, getTree, feed, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    getTree.mockResolvedValueOnce(fullTree([node({ id: "g", name: "General", kind: "folder" })], "90"));
    handlers().onReloadRequired();
    await vi.advanceTimersByTimeAsync(0);
    expect(getTree).toHaveBeenLastCalledWith();
    expect(store.getState().cursor).toBe("90");
    expect([...store.getState().nodes.keys()]).toEqual(["g"]);
    expect(feed.start).toHaveBeenCalledTimes(2);
    sync.stop();
  });

  it("tells listeners about each new event, after applying it, and skips events it has seen", async () => {
    const { sync, store, getTree, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    const seen: Array<[number, boolean]> = [];
    const unsubscribe = sync.subscribeEvents((e) => seen.push([e.seq, store.getState().nodes.has(e.nodeId)]));
    handlers().onEvent(event({ seq: 11, nodeId: "notes", kind: "create", name: "notes.md" }));
    handlers().onEvent(event({ seq: 11, nodeId: "notes", kind: "create", name: "notes.md" }));
    unsubscribe();
    handlers().onEvent(event({ seq: 12, nodeId: "other", kind: "create", name: "other.md" }));
    expect(seen).toEqual([[11, true]]);
    sync.stop();
  });

  it("takes sizes and media types from events, so it doesn't fetch the tree again", async () => {
    const { sync, store, getTree, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(
      event({ seq: 11, nodeId: "plan", kind: "update", parentId: "m-launch", name: "plan.md", version: 4, size: 2048, mediaType: "text/markdown" }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(getTree).toHaveBeenCalledTimes(1);
    expect(getNode(store.getState(), "plan")).toMatchObject({ size: 2048, mediaType: "text/markdown", version: 4 });
    sync.stop();
  });

  it("stops the feed and ignores answers that arrive after stopping", async () => {
    const { sync, store, getTree, feed } = setup();
    let resolve!: (tree: TreeResponse) => void;
    getTree.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    void sync.start();
    sync.stop();
    resolve(fullTree());
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().loaded).toBe(false);
    expect(feed.stop).toHaveBeenCalledTimes(1);
    expect(feed.start).not.toHaveBeenCalled();
    expect(sync.snapshot.status).toBe("idle");
  });
});
