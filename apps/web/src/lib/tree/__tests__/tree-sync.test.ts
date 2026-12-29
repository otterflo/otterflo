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

  it("loads what comes back with a deleted folder, since the cursor before it did", async () => {
    const launch = node({ id: "m-launch", name: "Launch", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Launch" });
    const plan = node({ id: "plan", name: "plan.md", parentId: "m-launch", rootId: "m", path: "/Marketing/Launch/plan.md", version: 3 });
    const gone = event({ seq: 11, nodeId: "m-launch", kind: "delete", nodeKind: "folder", name: "Launch", path: "/Marketing/Launch", version: null });
    // One event, for the folder itself, whatever came back in it.
    const back = event({ ...gone, seq: 12, kind: "restore" });
    // Both in one frame too: taken back at once, or a tab that was hidden.
    for (const together of [false, true]) {
      const { sync, store, getTree, frame, handlers } = setup();
      getTree.mockResolvedValueOnce(fullTree());
      await sync.start();
      handlers().onEvent(gone);
      if (!together) {
        frame();
        expect(getNode(store.getState(), "plan")).toBeUndefined();
      }
      handlers().onEvent(back);
      getTree.mockResolvedValueOnce({ full: false, cursor: "12", nodes: [launch, plan], removed: [] });
      frame();
      await vi.advanceTimersByTimeAsync(0);
      expect(getTree).toHaveBeenCalledTimes(2);
      expect(getTree).toHaveBeenLastCalledWith("11");
      expect(pathOf(store.getState(), "plan")).toBe("/Marketing/Launch/plan.md");
      expect(getNode(store.getState(), "plan")?.version).toBe(3);
      sync.stop();
    }
  });

  it("asks once for the details of deleted files that come back, and not after a rewind", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
    const about = { rootId: "m", mediaType: "text/markdown", size: 10 };
    // Sam rewinds one file, and brings back two: one deleted earlier, one just now.
    handlers().onEvent(event({ ...about, seq: 11, nodeId: "plan", kind: "restore", parentId: "m-launch", name: "plan.md", version: 4, by: sam }));
    frame();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(getTree).toHaveBeenCalledTimes(1);
    handlers().onEvent(event({ ...about, seq: 12, nodeId: "old", kind: "restore", name: "old.md", version: 7, by: sam }));
    frame();
    await vi.advanceTimersByTimeAsync(500);
    handlers().onEvent(event({ ...about, seq: 13, nodeId: "brief", kind: "delete", name: "brief.md", version: 1, by: sam }));
    handlers().onEvent(event({ ...about, seq: 14, nodeId: "brief", kind: "restore", name: "brief.md", version: 1, by: sam }));
    frame();
    expect(getNode(store.getState(), "old")?.updatedBy).toEqual(sam);

    // They are as they were: who wrote them last, and when.
    const old = node({ id: "old", name: "old.md", parentId: "m", rootId: "m", version: 7 });
    const brief = node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m" });
    getTree.mockResolvedValueOnce({ full: false, cursor: "14", nodes: [old, brief], removed: [] });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(getTree).toHaveBeenCalledTimes(2);
    expect(getTree).toHaveBeenLastCalledWith("11");
    expect(getNode(store.getState(), "old")).toEqual(old);
    expect(getNode(store.getState(), "brief")).toEqual(brief);
    sync.stop();
  });

  it("asks for them too when the file was saved, deleted and brought back since the tab last looked", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
    const about = { rootId: "m", mediaType: "text/markdown", size: 10, nodeId: "brief", name: "brief.md", version: 2 };
    // A computer that wakes up gets all it missed at once.
    handlers().onEvent(event({ ...about, seq: 11, kind: "update" }));
    handlers().onEvent(event({ ...about, seq: 12, kind: "delete", by: sam }));
    handlers().onEvent(event({ ...about, seq: 13, kind: "restore", by: sam }));
    frame();
    const brief = node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m", version: 2 });
    getTree.mockResolvedValueOnce({ full: false, cursor: "13", nodes: [brief], removed: [] });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(getTree).toHaveBeenLastCalledWith("12");
    expect(getNode(store.getState(), "brief")).toEqual(brief);
    sync.stop();
  });

  it("isn't set back by an answer that came too late: it asks what changed since that one", async () => {
    const launch = node({ id: "m-launch", name: "Launch", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Launch" });
    const plan = node({ id: "plan", name: "plan.md", parentId: "m-launch", rootId: "m", path: "/Marketing/Launch/plan.md", version: 3 });
    const folder = { nodeId: "m-launch", nodeKind: "folder", name: "Launch", path: "/Marketing/Launch", version: null } as const;
    // What came back is asked for with a cursor; the whole tree when the person's shares change.
    for (const full of [false, true]) {
      const { sync, store, getTree, frame, handlers } = setup();
      getTree.mockResolvedValueOnce(fullTree());
      await sync.start();
      handlers().onEvent(event({ ...folder, seq: 11, kind: "delete" }));
      frame();
      let answer!: (response: TreeResponse) => void;
      getTree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      if (full) void sync.refresh(null);
      handlers().onEvent(event({ ...folder, seq: 12, kind: "restore" }));
      if (full) getTree.mockResolvedValueOnce({ full: false, cursor: "12", nodes: [launch, plan], removed: [] });
      frame();
      // Deleted once more, before the answer is here.
      await vi.advanceTimersByTimeAsync(0);
      handlers().onEvent(event({ ...folder, seq: 13, kind: "delete" }));
      frame();
      expect(getNode(store.getState(), "plan")).toBeUndefined();

      const asked = getTree.mock.calls.length;
      getTree.mockResolvedValueOnce({ full: false, cursor: "13", nodes: [], removed: ["m-launch", "plan"] });
      answer({ full, cursor: "12", nodes: full ? fullTree().nodes : [launch, plan], removed: [] });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(getNode(store.getState(), "m-launch")).toBeUndefined();
      expect(getNode(store.getState(), "plan")).toBeUndefined();
      expect(store.getState().cursor).toBe("13");
      // Asked once: the second answer knows all the tree does.
      expect(getTree).toHaveBeenCalledTimes(asked + 1);
      expect(getTree).toHaveBeenLastCalledWith("12");
      sync.stop();
    }
  });

  it("asks once for all that waits, from the earliest change on", async () => {
    const { sync, store, getTree, frame, handlers } = setup();
    getTree.mockResolvedValueOnce(fullTree());
    await sync.start();
    let answer!: (response: TreeResponse) => void;
    getTree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    void sync.refresh();
    handlers().onEvent(event({ seq: 11, nodeId: "brief", kind: "rename", name: "summary.md" }));
    // This one's details are asked for in a moment, with the cursor before it.
    handlers().onEvent(event({ seq: 12, nodeId: "old", kind: "restore", name: "old.md", version: 7, mediaType: "text/markdown", size: 10 }));
    frame();
    answer({ full: false, cursor: "10", nodes: [node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m" })], removed: [] });

    const old = node({ id: "old", name: "old.md", parentId: "m", rootId: "m", version: 7 });
    const brief = node({ id: "brief", name: "summary.md", parentId: "m", rootId: "m" });
    getTree.mockResolvedValueOnce({ full: false, cursor: "12", nodes: [old, brief], removed: [] });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(getTree).toHaveBeenCalledTimes(3);
    expect(getTree).toHaveBeenLastCalledWith("10");
    expect(getNode(store.getState(), "brief")).toEqual(brief);
    expect(getNode(store.getState(), "old")).toEqual(old);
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

  it("does nothing once canceled", () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const flush = vi.fn();
    nextFrame(flush)();
    vi.advanceTimersByTime(FRAME_FALLBACK_MS * 2);
    expect(flush).not.toHaveBeenCalled();
  });
});
