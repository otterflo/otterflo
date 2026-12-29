import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { EVERYTHING, whoOf, type HistoryFilter } from "../address";
import { hasPrivateQuery, historyKey, historyQuery, knownOf, readOlder } from "../api";
import { page } from "./answers";

const WS = "ws-1";
const PATH = "/v1/workspaces/ws-1/history?limit=60";
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** A server that has these pages, by where they begin. It says what it was asked. */
function server(pages: Record<string, HistoryAnswer | Error>) {
  const asked: string[] = [];
  vi.spyOn(api, "request").mockImplementation((async (_method: string, path: string) => {
    asked.push(path);
    const answer = pages[new URL(path, "http://api").searchParams.get("before") ?? "newest"];
    if (!answer) throw new Error(`Nobody has ${path}`);
    if (answer instanceof Error) throw answer;
    return answer;
  }) as never);
  return asked;
}

const read = async (queryClient: QueryClient, filter: HistoryFilter = EVERYTHING) => {
  await queryClient.fetchQuery({ ...historyQuery(queryClient, WS, filter), staleTime: 0 });
  return ids(queryClient, filter);
};
const ids = (queryClient: QueryClient, filter: HistoryFilter = EVERYTHING) => knownOf(queryClient, WS, filter)?.changes.map(({ id }) => Number(id));

afterEach(() => void vi.restoreAllMocks());

describe("what is asked", () => {
  it("is one page of everything, or of what the address says", async () => {
    const asked = server({ newest: page([1]) });
    await read(client());
    await read(client(), { who: "agents", team: null });
    await read(client(), { who: "people", team: "team-m" });
    await read(client(), { who: "everyone", team: "private" });
    expect(asked).toEqual([PATH, `${PATH}&who=agents`, `${PATH}&who=people&teamId=team-m`, `${PATH}&teamId=private`]);
  });

  it("takes any other word in the address for everyone", () => {
    expect(["people", "agents", "robots", undefined, ["people"]].map(whoOf)).toEqual(["people", "agents", "everyone", "everyone", "everyone"]);
  });

  it("asks for one change to know whether there is something in Private", async () => {
    const asked = server({ newest: page([]) });
    expect(await client().fetchQuery(hasPrivateQuery(WS))).toBe(false);
    expect(asked).toEqual(["/v1/workspaces/ws-1/history?limit=1&teamId=private"]);
    server({ newest: page([], "after-3") });
    expect(await client().fetchQuery(hasPrivateQuery(WS))).toBe(true);
  });
});

describe("older pages", () => {
  it("come at the end, one after the other, and stay when the newest is read again", async () => {
    const queryClient = client();
    const asked = server({ newest: page([9, 8], "a"), a: page([7, 6], "b"), b: page([5]) });
    await read(queryClient);
    await readOlder(queryClient, WS, EVERYTHING);
    expect(ids(queryClient)).toEqual([9, 8, 7, 6]);
    await readOlder(queryClient, WS, EVERYTHING);
    expect(ids(queryClient)).toEqual([9, 8, 7, 6, 5]);
    // There is nothing before that.
    await readOlder(queryClient, WS, EVERYTHING);
    expect(asked).toHaveLength(3);

    server({ newest: page([10, 9], "after-9") });
    expect(await read(queryClient)).toEqual([10, 9, 8, 7, 6, 5]);
  });

  it("don't make what is known look newer than it is", async () => {
    const queryClient = client();
    server({ newest: page([9], "a"), a: page([8]) });
    await read(queryClient);
    const key = historyQuery(queryClient, WS, EVERYTHING).queryKey;
    queryClient.setQueryData(key, (now) => now, { updatedAt: 1_000 });
    await readOlder(queryClient, WS, EVERYTHING);
    expect(queryClient.getQueryState(key)?.dataUpdatedAt).toBe(1_000);
  });

  it("aren't lost when they come while the newest is read", async () => {
    const queryClient = client();
    server({ newest: page([9, 8], "a") });
    await read(queryClient);
    let answer = (_: HistoryAnswer) => {};
    vi.spyOn(api, "request").mockImplementation(((_method: string, path: string) =>
      path.includes("before=") ? Promise.resolve(page([7], "b")) : new Promise((resolve) => (answer = resolve))) as never);
    const newest = read(queryClient);
    await readOlder(queryClient, WS, EVERYTHING);
    answer(page([10, 9], "after-9"));
    expect(await newest).toEqual([10, 9, 8, 7]);
  });

  it("leave no hole when the list started anew meanwhile", async () => {
    const queryClient = client();
    server({ newest: page([9, 8], "a") });
    await read(queryClient);
    let answer = (_: HistoryAnswer) => {};
    vi.spyOn(api, "request").mockImplementation(((_method: string, path: string) => (path.includes("before=a") ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(page([90, 89], "far")))) as never);
    const older = readOlder(queryClient, WS, EVERYTHING);
    queryClient.setQueryData(historyQuery(queryClient, WS, EVERYTHING).queryKey, page([90, 89], "far"));
    answer(page([7, 6]));
    await older;
    expect(ids(queryClient)).toEqual([90, 89]);
  });

  it("start the list anew when the server doesn't know the place, and say so when they can't be read", async () => {
    const queryClient = client();
    server({ newest: page([9, 8], "a"), a: new ApiError("api", 400, "invalid", "`before` is not where a page of this history ended.") });
    await read(queryClient);
    await readOlder(queryClient, WS, EVERYTHING);
    expect(ids(queryClient)).toEqual([9, 8]);
    server({ a: new Error("offline") });
    await expect(readOlder(queryClient, WS, EVERYTHING)).rejects.toThrow("offline");
    expect(ids(queryClient)).toEqual([9, 8]);
  });
});

describe("the newest read again", () => {
  it("reads on until it comes to what is known", async () => {
    const queryClient = client();
    server({ newest: page([3, 2], "a") });
    await read(queryClient);
    const asked = server({ newest: page([9, 8], "x"), x: page([7, 6], "y"), y: page([5, 4, 3], "z") });
    expect(await read(queryClient)).toEqual([9, 8, 7, 6, 5, 4, 3, 2]);
    expect(asked).toEqual([PATH, `${PATH}&before=x`, `${PATH}&before=y`]);
    // Where the older pages go on is where they did.
    expect(knownOf(queryClient, WS, EVERYTHING)?.nextCursor).toBe("a");
  });

  it("starts anew when that would take too long", async () => {
    const queryClient = client();
    server({ newest: page([1], "a") });
    await read(queryClient);
    const pages = Object.fromEntries(["newest", "2", "3", "4", "5", "6"].map((name, index) => [name, page([99 - index], String(index + 2))]));
    const asked = server(pages);
    expect(await read(queryClient)).toEqual([99, 98, 97, 96, 95]);
    expect(asked).toHaveLength(5);
    expect(knownOf(queryClient, WS, EVERYTHING)?.nextCursor).toBe("6");
  });

  it("reads one page when there was nothing before", async () => {
    const queryClient = client();
    server({ newest: page([]) });
    expect(await read(queryClient)).toEqual([]);
    const asked = server({ newest: page([5], "a") });
    expect(await read(queryClient)).toEqual([5]);
    expect(asked).toHaveLength(1);
  });

  it("is asked of every filter at once", async () => {
    const queryClient = client();
    server({ newest: page([1]) });
    await read(queryClient);
    await read(queryClient, { who: "agents", team: "team-m" });
    await queryClient.invalidateQueries({ queryKey: historyKey(WS) });
    expect(queryClient.getQueryCache().getAll().map(({ state }) => state.isInvalidated)).toEqual([true, true]);
  });
});
