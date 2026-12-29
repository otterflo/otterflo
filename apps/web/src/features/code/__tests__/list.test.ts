import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunningRow } from "@/features/runs/running";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ api: { request } }));

const { codeKeys } = await import("../api");
const { changesQuery, listedChange, openCount, openIn, panelRows, rowsOf, rowState } = await import("../list");
const { readChangesNow, readChangesSoon } = await import("../use-changes");
type CodeChange = import("../list").CodeChange;
type CodeChanges = import("../list").CodeChanges;

const change = (id: string, over: Partial<CodeChange> = {}): CodeChange => ({
  id,
  mountId: "app",
  repo: "acme/acme-app",
  name: "acme-app",
  teamId: "development",
  nodeId: "node-app",
  number: 214,
  url: "https://github.com/acme/acme-app/pull/214",
  title: "The customer list opens faster",
  state: "open",
  draft: false,
  branch: "fix/customer-list",
  ready: null,
  by: { agent: { id: "otterflo", name: "Otterflo" }, person: { userId: "u_alex", name: "Alex Morgan" } },
  chatId: null,
  taskId: null,
  changes: null,
  at: "2026-12-27T08:12:00Z",
  ...over,
});
const counts = (over: Partial<CodeChanges["counts"]> = {}): CodeChanges["counts"] => ({ open: 4, openCapped: false, merged: 1, byMount: { app: 4, website: 0 }, ...over });
const answer = (items: CodeChange[], over: Partial<CodeChanges> = {}): CodeChanges => ({ items, counts: counts(), nextCursor: null, unread: [], ...over });

const run = (over: Partial<RunningRow> = {}) =>
  ({ id: "run-1", target: { chatId: "chat-1" }, status: "running", waiting: null, agentName: "Otterflo", startedBy: { userId: "u_alex", name: "Alex Morgan" }, agents: null, ...over }) as RunningRow;

describe("reading the list", () => {
  it("asks for fifty at a time, for every repository or for one, and goes on from where it was", async () => {
    request.mockResolvedValueOnce(answer([change("app:214")], { nextCursor: "WyJvcGVu Il0=" })).mockResolvedValueOnce(answer([change("app:213")]));
    const client = new QueryClient();
    await client.fetchInfiniteQuery({ ...changesQuery("ws 1", "open", "app"), pages: 2 });
    expect(request.mock.calls).toEqual([
      ["GET", "/v1/workspaces/ws%201/code-changes?state=open&limit=50&mountId=app"],
      ["GET", "/v1/workspaces/ws%201/code-changes?state=open&limit=50&mountId=app&cursor=WyJvcGVu+Il0%3D"],
    ]);
    expect(changesQuery("ws", "merged").queryKey).not.toEqual(changesQuery("ws", "open").queryKey);
  });

  it("shows a change once that moved up while somebody paged", () => {
    const data = { pages: [answer([change("app:216"), change("app:214")]), answer([change("app:214"), change("app:213")])] };
    expect(rowsOf(data).map(({ id }) => id)).toEqual(["app:216", "app:214", "app:213"]);
    expect(rowsOf(undefined)).toEqual([]);
  });

  it("finds what a list has for the page of a change that isn't read yet", () => {
    const client = new QueryClient();
    client.setQueryData(codeKeys.list("ws", "merged", null), { pages: [answer([change("app:213", { number: 213, title: "Fewer steps to invite" })])], pageParams: [null] });
    expect(listedChange(client, "ws", ({ number }) => number === 213)?.title).toBe("Fewer steps to invite");
    expect(listedChange(client, "other", ({ number }) => number === 213)).toBeNull();
  });
});

describe("reading it again", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("makes one read of many events, a moment after the last", () => {
    const client = new QueryClient();
    const again = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    for (let event = 0; event < 20; event++) {
      readChangesSoon(client, "ws");
      vi.advanceTimersByTime(100);
    }
    expect(again).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(again.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([codeKeys.changes("ws")]);
  });

  it("doesn't wait forever while they keep coming", () => {
    const client = new QueryClient();
    const again = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    for (let event = 0; event < 24; event++) {
      readChangesSoon(client, "ws");
      vi.advanceTimersByTime(500);
    }
    expect(again).toHaveBeenCalledTimes(2);
  });

  it("reads at once after somebody merged, and not a second time for the event of it", () => {
    const client = new QueryClient();
    const again = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    readChangesSoon(client, "ws");
    readChangesNow(client, "ws");
    vi.advanceTimersByTime(10_000);
    expect(again).toHaveBeenCalledTimes(1);
  });
});

describe("how many are open", () => {
  it("says so, with a plus when a repository has more than the list, and nothing for none", () => {
    expect(openCount(counts())).toBe("4");
    expect(openCount(counts({ open: 103, openCapped: true }))).toBe("103+");
    expect(openCount(counts({ open: 0 }))).toBeNull();
    expect(openCount(undefined)).toBeNull();
  });

  it("adds up a team folder's repositories, and says nothing when one of them isn't known", () => {
    const some = counts({ openCapped: true, byMount: { app: 100, website: 3, api: null } });
    expect(openIn(some, ["website"])).toBe("3");
    expect(openIn(some, ["app"])).toBe("100+");
    expect(openIn(some, ["app", "website"])).toBe("103+");
    expect(openIn(some, ["website", "api"])).toBeNull();
    expect(openIn(some, ["gone"])).toBeNull();
    expect(openIn(counts(), ["website"])).toBeNull();
  });
});

describe("what a row says", () => {
  const mine = change("app:214", { chatId: "chat-1", ready: true });

  it("is ready only when it is known, open, and nobody is at work on it", () => {
    expect(rowState(mine, [])).toBe("ready");
    expect(rowState({ ...mine, ready: null }, [])).toBeNull();
    expect(rowState({ ...mine, ready: false }, [])).toBeNull();
    expect(rowState({ ...mine, state: "merged" }, [])).toBeNull();
    expect(rowState(mine, [run()])).toBe("working");
    expect(rowState(mine, [run({ target: { chatId: "chat-2" } })])).toBe("ready");
  });

  it("is waiting for the reader only when it is their answer that is missing", () => {
    expect(rowState(mine, [run({ status: "waiting_approval", waiting: { kind: "approval", label: "Push 2 commits" } })])).toBe("asks");
    // Somebody else's question, or an agent that hasn't had its turn: not at work, and not ready either.
    expect(rowState(mine, [run({ status: "waiting_approval" })])).toBeNull();
    expect(rowState(mine, [run({ status: "queued", waiting: { kind: "place", label: "Waiting for Alex's Mac" } })])).toBeNull();
  });

  it("doesn't mark the change of a conversation the reader can't open", () => {
    expect(rowState({ ...mine, chatId: null }, [run()])).toBe("ready");
  });

  it("chooses a repository's five by need, and moves none for a tag", () => {
    const rows = ["a", "b", "c", "d", "e", "f", "g"].map((id) => change(id));
    const say = { f: "ready", g: "asks", e: "working" } as Record<string, ReturnType<typeof rowState>>;
    expect(panelRows(rows, ({ id }) => say[id] ?? null, 5).map(({ id }) => id)).toEqual(["g", "a", "b", "e", "f"]);
    expect(panelRows(rows, () => null, 5).map(({ id }) => id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(panelRows(rows.slice(0, 3), ({ id }) => (id === "c" ? "ready" : null), 5).map(({ id }) => id)).toEqual(["a", "b", "c"]);
  });
});
