import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeResponse } from "@/lib/storage/types";
import { event, fullTree, node } from "@/test/fixtures";
import { createTreeStore } from "../tree-store";
import { getNode, pathOf } from "../tree-state";
import { FRAME_FALLBACK_MS, nextFrame, TreeSync, type TreeFeedHandlers } from "../tree-sync";

function setup(options: { maxPending?: number } = {}) {
  const getTree = vi.fn<(since?: string | null) => Promise<TreeResponse>>();
  const store = createTreeStore();
  let handlers!: TreeFeedHandlers;
  const feed = { start: vi.fn(), stop: vi.fn(), reconnectNow: vi.fn() };
  const frames: Array<() => void> = [];
  const sync = new TreeSync({
    storage: { getTree },
    store,
    createFeed: (h) => {
      handlers = h;
      return feed;
    },
    scheduleFlush: (flush) => {
      frames.push(flush);
      return () => {
        const index = frames.indexOf(flush);
        if (index !== -1) frames.splice(index, 1);
      };
    },
    maxPending: options.maxPending,
  });
  /** Runs the frame the sync waits for, as the browser does before it paints. */
  const frame = () => {
    for (const flush of frames.splice(0)) flush();
  };
  return { sync, store, getTree, feed, frames, frame, handlers: () => handlers };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("tree sync", () => {
  it("loads the full tree, then follows the feed from its cursor", async () => {
    const { sync, store, getTree, feed, frame, handlers } = setup();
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
    // Waiting for the frame, the event already counts for where the feed resumes.
    expect(handlers().getCursor()).toBe("11");
    frame();
    expect(pathOf(store.getState(), "plan")).toBe("/Marketing/Q1 launch/plan.md");
    expect(handlers().getCursor()).toBe("11");
    sync.stop();
  });

  it("fills in sizes after content changes with one fetch since the first change", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();

    handlers().onEvent(event({ seq: 11, nodeId: "plan", kind: "update", parentId: "m-launch", name: "plan.md", version: 4 }));
    frame();
    await vi.advanceTimersByTimeAsync(500);
    handlers().onEvent(event({ seq: 12, nodeId: "notes", kind: "create", name: "notes.md" }));
    frame();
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
    const { sync, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(event({ seq: 11, nodeId: "brief", kind: "rename", name: "summary.md" }));
    handlers().onEvent(event({ seq: 12, nodeId: "f", kind: "create", nodeKind: "folder", name: "Drafts", version: null }));
    frame();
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
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    const seen: Array<[number, boolean]> = [];
    const unsubscribe = sync.subscribeEvents((e) => seen.push([e.seq, store.getState().nodes.has(e.nodeId)]));
    handlers().onEvent(event({ seq: 11, nodeId: "notes", kind: "create", name: "notes.md" }));
    frame();
    handlers().onEvent(event({ seq: 11, nodeId: "notes", kind: "create", name: "notes.md" }));
    frame();
    unsubscribe();
    handlers().onEvent(event({ seq: 12, nodeId: "other", kind: "create", name: "other.md" }));
    frame();
    expect(seen).toEqual([[11, true]]);
    sync.stop();
  });

  it("takes sizes and media types from events, so it doesn't fetch the tree again", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(
      event({ seq: 11, nodeId: "plan", kind: "update", parentId: "m-launch", name: "plan.md", version: 4, size: 2048, mediaType: "text/markdown" }),
    );
    frame();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(getTree).toHaveBeenCalledTimes(1);
    expect(getNode(store.getState(), "plan")).toMatchObject({ size: 2048, mediaType: "text/markdown", version: 4 });
    sync.stop();
  });

  it("applies a burst of events in one change to the tree, at the next frame", async () => {
    const { sync, store, getTree, frames, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    let changes = 0;
    store.subscribe(() => changes++);
    for (let seq = 11; seq <= 60; seq++) {
      handlers().onEvent(event({ seq, nodeId: `n${seq}`, kind: "create", name: `n${seq}.md`, size: 1, mediaType: "text/markdown" }));
    }
    expect(frames).toHaveLength(1);
    expect(changes).toBe(0);
    frame();
    expect(changes).toBe(1);
    expect(store.getState().cursor).toBe("60");
    expect(getNode(store.getState(), "n60")?.name).toBe("n60.md");
    sync.stop();
  });

  it("drops events still waiting for a frame when the whole tree reloads, or the sync stops", async () => {
    const { sync, store, getTree, frames, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(event({ seq: 11, nodeId: "notes", kind: "create", name: "notes.md" }));
    getTree.mockResolvedValueOnce(fullTree(undefined, "40"));
    handlers().onReloadRequired();
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toHaveLength(0);
    expect(handlers().getCursor()).toBe("40");
    handlers().onEvent(event({ seq: 41, nodeId: "later", kind: "create", name: "later.md" }));
    sync.stop();
    frame();
    expect(getNode(store.getState(), "later")).toBeUndefined();
  });

  it("loads what a move into view brings, since the cursor before the move", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    handlers().onEvent(event({ seq: 11, nodeId: "brief", kind: "rename", name: "summary.md" }));
    // A folder from a team this person can't see moves into Marketing, with a file inside.
    handlers().onEvent(
      event({ seq: 12, nodeId: "research", kind: "move", nodeKind: "folder", name: "Research", path: "/Marketing/Research", version: null, fromRootId: "hidden" }),
    );
    getTree.mockResolvedValueOnce({
      full: false,
      cursor: "12",
      nodes: [node({ id: "survey", name: "survey.csv", parentId: "research", rootId: "m", path: "/Marketing/Research/survey.csv" })],
      removed: [],
    });
    frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(getTree).toHaveBeenLastCalledWith("11");
    expect(pathOf(store.getState(), "survey")).toBe("/Marketing/Research/survey.csv");
    sync.stop();
  });

  it("removes what moves out of view, and tells listeners where it was", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    const told: Array<[string, string, string]> = [];
    sync.subscribeEvents((e) => told.push([e.nodeId, e.name, e.path]));
    // Sent to a token that can list Marketing but not where Launch went.
    handlers().onEvent(
      event({ seq: 11, nodeId: "m-launch", kind: "move", nodeKind: "folder", rootId: "hidden", fromRootId: "m", parentId: null, name: null, path: null, version: null }),
    );
    frame();
    expect(getNode(store.getState(), "m-launch")).toBeUndefined();
    expect(getNode(store.getState(), "plan")).toBeUndefined();
    expect(told).toEqual([["m-launch", "Launch", "/Marketing/Launch"]]);
    expect(getTree).toHaveBeenCalledTimes(1);
    sync.stop();
  });

  it("drops events that pile up past the limit, and loads what changed since its cursor instead", async () => {
    const { sync, store, getTree, frames, handlers } = setup({ maxPending: 3 });
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    getTree.mockResolvedValueOnce({
      full: false,
      cursor: "14",
      nodes: [node({ id: "n14", name: "n14.md", parentId: "m", rootId: "m", path: "/Marketing/n14.md" })],
      removed: [],
    });
    // A hidden tab: the frame never comes, and events keep arriving.
    for (let seq = 11; seq <= 14; seq++) handlers().onEvent(event({ seq, nodeId: `n${seq}`, kind: "create", name: `n${seq}.md` }));
    expect(frames).toHaveLength(0);
    expect(getTree).toHaveBeenLastCalledWith("10");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().cursor).toBe("14");
    expect(getNode(store.getState(), "n14")?.name).toBe("n14.md");
    expect(handlers().getCursor()).toBe("14");
    sync.stop();
  });

  it("reloads the whole tree when catching up fails", async () => {
    const { sync, store, getTree, handlers } = setup({ maxPending: 1 });
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    getTree.mockRejectedValueOnce(new Error("storage down")).mockResolvedValueOnce(fullTree(undefined, "30"));
    handlers().onEvent(event({ seq: 11, nodeId: "a", kind: "create", name: "a.md" }));
    handlers().onEvent(event({ seq: 12, nodeId: "b", kind: "create", name: "b.md" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(getTree).toHaveBeenLastCalledWith();
    expect(store.getState().cursor).toBe("30");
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


describe("nextFrame", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("still runs when the tab hides while a frame is pending, which then never comes", () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const flush = vi.fn();
    nextFrame(flush);
    vi.advanceTimersByTime(FRAME_FALLBACK_MS - 1);
    expect(flush).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(1);
    // A frame that turns up late doesn't run it again.
    for (const frame of frames) frame();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("runs at the frame when one comes, and only once", () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const flush = vi.fn();
    nextFrame(flush);
    for (const frame of frames) frame();
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FRAME_FALLBACK_MS * 2);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("does nothing once cancelled", () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const flush = vi.fn();
    nextFrame(flush)();
    vi.advanceTimersByTime(FRAME_FALLBACK_MS * 2);
    expect(flush).not.toHaveBeenCalled();
  });
});
