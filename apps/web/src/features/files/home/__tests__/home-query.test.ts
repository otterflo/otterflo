import { focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunsStoreChange } from "@/features/chats/runs-store";
import { checkResults } from "@/features/inbox/check-results";
import type { InboxReview } from "@/features/inbox/api";
import { api } from "@/lib/api";
import type { FeedEvent, StorageNode } from "@/lib/storage/types";
import { createTreeStore } from "@/lib/tree/tree-store";
import { followHome, HOME_APART_MS, HOME_SETTLE_MS, homeKey, homeQuery, type HomeWithRepos } from "../home-query";

const WS = "ws_1";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const stale = (queryClient: QueryClient, key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;

afterEach(() => {
  vi.restoreAllMocks();
  focusManager.setFocused(undefined);
});

describe("homeQuery", () => {
  const run = { id: "run-1", status: "finished", state: "open" as const, agent: { id: "claude-code", name: "Claude Code" }, person: { userId: "u_alex", name: "Alex Morgan" }, chatId: "chat-1", taskId: null, finishedAt: "2026-12-26T09:00:00.000Z" };
  const today = { since: null, suggestions: [], changes: [], runs: [run], comments: [], more: false };

  it("asks for the person's own changes, the repos, the lines and the routines", async () => {
    const lines = [{ nodeId: "node-1", added: 12, removed: 3 }];
    const answer = { ...today, runs: [{ ...run, lines }], repoChanges: [{ id: "branch-1" }] };
    const request = vi.spyOn(api, "request").mockResolvedValue(answer as never);
    expect(await client().fetchQuery(homeQuery(WS))).toEqual(answer);
    expect(request).toHaveBeenCalledWith("GET", "/v1/workspaces/ws_1/files-home?include=own,repos,lines,routines");
  });

  it("has every part on a server that doesn't know them yet", async () => {
    vi.spyOn(api, "request").mockResolvedValue(today as never);
    expect(await client().fetchQuery(homeQuery(WS))).toEqual({ ...today, runs: [{ ...run, lines: [] }], repoChanges: [] });
  });

  it("is read again once a result is checked", async () => {
    const queryClient = client();
    const seed = () => {
      queryClient.setQueryData(homeQuery(WS).queryKey, {} as HomeWithRepos);
      expect(stale(queryClient, homeKey(WS))).toBe(false);
    };
    seed();
    await checkResults({ workspaceId: WS, queryClient, send: vi.fn(), api: { markDone: async () => ["run-1"], undoDone: vi.fn() }, notify: { success: vi.fn(), error: vi.fn() } }, [{ runId: "run-1", taskId: null } as InboxReview]);
    expect(stale(queryClient, homeKey(WS))).toBe(true);
  });
});

describe("followHome", () => {
  const node = (id: string, version: number) => ({ id, parentId: "root-1", rootId: "root-1", kind: "file", name: `${id}.md`, path: `/General/${id}.md`, version }) as StorageNode;
  const update = (seq: number): FeedEvent =>
    ({ seq, workspaceId: WS, nodeId: "notes", rootId: "root-1", parentId: "root-1", kind: "update", nodeKind: "file", name: "notes.md", path: "/General/notes.md", version: seq, by: { userId: "u_sam", name: "Sam Taylor", agent: null }, at: "2026-12-26T09:00:00.000Z" }) as FeedEvent;

  /** Home on screen: how often it was read, and what it follows. */
  function onScreen() {
    const queryClient = client();
    const read = vi.fn(async () => ({}) as HomeWithRepos);
    const off = new QueryObserver(queryClient, { queryKey: homeKey(WS), queryFn: read, staleTime: 30_000 }).subscribe(() => undefined);
    const listeners = new Set<(change: RunsStoreChange) => void>();
    const runs = {
      subscribeChanges: (listener: (change: RunsStoreChange) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const tree = createTreeStore();
    const stop = followHome({ workspaceId: WS, queryClient, runs: runs as never, tree });
    const change = (each: RunsStoreChange) => listeners.forEach((listener) => listener(each));
    return { read, tree, change, listeners, queryClient, stop: () => (stop(), off()) };
  }
  const ended: RunsStoreChange = { type: "ended", runId: "run-1", chatId: "chat-1" };
  const loaded = (cursor: string) => ({ full: true, cursor, nodes: [node("notes", 1)] }) as never;

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("reads Home again a moment after a run ends", async () => {
    const home = onScreen();
    await vi.advanceTimersByTimeAsync(0);
    expect(home.read).toHaveBeenCalledTimes(1);
    home.change({ type: "approvals", runId: "run-1" });
    await vi.advanceTimersByTimeAsync(HOME_SETTLE_MS);
    expect(home.read).toHaveBeenCalledTimes(1);
    home.change(ended);
    await vi.advanceTimersByTimeAsync(HOME_SETTLE_MS - 1);
    expect(home.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(home.read).toHaveBeenCalledTimes(2);
    home.stop();
  });

  it("reads it again when a file changes, not when the files first load", async () => {
    const home = onScreen();
    home.tree.load(loaded("7"));
    await vi.advanceTimersByTimeAsync(HOME_APART_MS);
    expect(home.read).toHaveBeenCalledTimes(1);
    home.tree.applyEvent(update(8));
    await vi.advanceTimersByTimeAsync(HOME_SETTLE_MS);
    expect(home.read).toHaveBeenCalledTimes(2);
    home.stop();
  });

  it("reads it once for many changes, and at most every ten seconds while they keep coming", async () => {
    const home = onScreen();
    home.tree.load(loaded("7"));
    // A change every second for a minute.
    for (let seq = 8; seq < 68; seq++) {
      home.tree.applyEvent(update(seq));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    // The first read, one after two seconds, then every ten: at 2, 12, 22, 32, 42 and 52.
    expect(home.read).toHaveBeenCalledTimes(7);
    // The last change is read too, then nothing more.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(home.read).toHaveBeenCalledTimes(8);
    home.stop();
  });

  it("only marks it old in a tab in the background", async () => {
    const home = onScreen();
    await vi.advanceTimersByTimeAsync(0);
    focusManager.setFocused(false);
    home.change(ended);
    await vi.advanceTimersByTimeAsync(HOME_SETTLE_MS);
    expect(home.read).toHaveBeenCalledTimes(1);
    expect(stale(home.queryClient, homeKey(WS))).toBe(true);
    home.stop();
  });

  it("stops with the screen", async () => {
    const home = onScreen();
    home.tree.load(loaded("7"));
    await vi.advanceTimersByTimeAsync(0);
    home.change(ended);
    home.stop();
    home.tree.applyEvent(update(8));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(home.read).toHaveBeenCalledTimes(1);
    expect(home.listeners.size).toBe(0);
  });
});
