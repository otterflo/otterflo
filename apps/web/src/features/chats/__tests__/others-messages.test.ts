import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message } from "@/lib/api/types";
import { setMeEventSourceForTests } from "@/lib/live/me-events";
import { chatHistory, chatKeys, MESSAGE_PAGE } from "../api";
import { followOthersMessages, hasOthers, overNewestPage } from "../others-messages";

const message = (id: string) => ({ id, chatId: "c1", content: id }) as unknown as Message;
const chat = (id: string, change: Partial<Chat> = {}) => ({ id, workspaceId: "w1", access: "owner", memberCount: 2, ...change }) as Chat;
const ids = (messages: readonly Message[] | null) => messages?.map((each) => each.id);

/** A full page, m<from> first. */
const page = (from: number) => Array.from({ length: MESSAGE_PAGE }, (_, index) => message(`m${from + index}`));

describe("the newest page, read again", () => {
  const over = (shown: Message[], read: Message[], before = shown) => overNewestPage(shown, new Set(before.map((each) => each.id)), read);

  it("takes what is new, and lets go of what was taken back", () => {
    expect(ids(over([message("a"), message("b")], [message("a"), message("c")]))).toEqual(["a", "c"]);
  });

  it("keeps what the person sent while it was being read", () => {
    const shown = [message("a"), message("mine")];
    expect(ids(over(shown, [message("a"), message("b")], [message("a")]))).toEqual(["a", "b", "mine"]);
  });

  it("keeps older messages that no longer fit in a page", () => {
    const next = over(page(0), page(3))!;
    expect(next).toHaveLength(MESSAGE_PAGE + 3);
    expect(next[0]!.id).toBe("m0");
    expect(next.at(-1)!.id).toBe(`m${MESSAGE_PAGE + 2}`);
  });

  it("says when more came than a page holds", () => {
    expect(over(page(0), page(MESSAGE_PAGE + 5))).toBeNull();
  });
});

describe("whether a chat has other people", () => {
  it("counts the ones it is shared with, and somebody else's chat", () => {
    expect(hasOthers(chat("c1", { memberCount: 0 }))).toBe(false);
    expect(hasOthers(chat("c1", { memberCount: 1 }))).toBe(true);
    expect(hasOthers(chat("c1", { memberCount: 0, access: "view" }))).toBe(true);
    // A server without sharing says neither.
    expect(hasOthers({} as Chat)).toBe(false);
  });
});

describe("following what other people write", () => {
  let client: QueryClient;
  let stops: Array<() => void>;
  let source: { readyState: number; onopen: ((event: Event) => void) | null; onerror: ((event: Event) => void) | null; hears: Map<string, (event: MessageEvent) => void> };
  let made: number;
  let answer: (messages: Message[]) => void;
  const listMessages = vi.fn((_chatId: string) => new Promise<Message[]>((resolve) => void (answer = resolve)));
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const says = (data: unknown) => source.hears.get("chat.messages.updated")!(new MessageEvent("chat.messages.updated", { data: JSON.stringify(data) }));
  const shown = (chatId = "c1") => ids(chatHistory(client.getQueryData(chatKeys.messagePages(chatId))));
  const listStale = () => client.getQueryState(queryKeys.chats("w1"))!.isInvalidated;

  /** The chat on screen, with one message. */
  const onScreen = (chatId = "c1") => {
    client.setQueryData(chatKeys.messagePages(chatId), { pages: [[message("a")]], pageParams: [null] });
    const observer = new InfiniteQueryObserver<Message[]>(client, {
      queryKey: chatKeys.messagePages(chatId),
      queryFn: () => new Promise<Message[]>(() => {}),
      initialPageParam: null,
      getNextPageParam: () => undefined,
      staleTime: Infinity,
    });
    stops.push(observer.subscribe(() => {}));
  };
  const follow = () => {
    const stop = followOthersMessages({ workspaceId: "w1", queryClient: client, listMessages });
    stops.push(stop);
    return stop;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    client = new QueryClient();
    client.setQueryData(queryKeys.chats("w1"), []);
    stops = [];
    made = 0;
    listMessages.mockClear();
    setMeEventSourceForTests(() => {
      made++;
      const hears = new Map<string, (event: MessageEvent) => void>();
      const next = { readyState: 1, onopen: null, onerror: null, hears, addEventListener: (type: string, hear: (event: MessageEvent) => void) => void hears.set(type, hear), close: () => undefined };
      source = next;
      return next;
    });
  });
  afterEach(() => {
    for (const stop of stops) stop();
    setMeEventSourceForTests(null);
    client.clear();
    vi.useRealTimers();
  });

  it("reads the chat on screen, and the list, when someone wrote", async () => {
    onScreen();
    follow();
    says({ workspaceId: "w1", chatId: "c1" });
    await settle();
    answer([message("a"), message("theirs")]);
    await settle();
    expect(shown()).toEqual(["a", "theirs"]);
    expect(listStale()).toBe(true);
  });

  it("leaves the chat on screen alone when someone wrote in another one, which is read when it opens", async () => {
    onScreen();
    client.setQueryData(chatKeys.messagePages("c2"), { pages: [[message("x")]], pageParams: [null] });
    follow();
    says({ workspaceId: "w1", chatId: "c2" });
    says({ workspaceId: "w1", chatId: "never-opened" });
    await settle();
    expect(listMessages).not.toHaveBeenCalled();
    expect(client.getQueryState(chatKeys.messagePages("c2"))!.isInvalidated).toBe(true);
    expect(client.getQueryState(chatKeys.messagePages("c1"))!.isInvalidated).toBe(false);
  });

  it("ignores another workspace, and what it can't read", async () => {
    onScreen();
    follow();
    says({ workspaceId: "w2", chatId: "c1" });
    says({ workspaceId: "w1" });
    says(null);
    await settle();
    expect(listMessages).not.toHaveBeenCalled();
    expect(listStale()).toBe(false);
  });

  it("reads one at a time, and once more when others came meanwhile", async () => {
    onScreen();
    follow();
    for (let each = 0; each < 4; each++) says({ workspaceId: "w1", chatId: "c1" });
    await settle();
    expect(listMessages).toHaveBeenCalledTimes(1);
    answer([message("a"), message("b")]);
    await settle();
    expect(listMessages).toHaveBeenCalledTimes(2);
    answer([message("a"), message("b"), message("c")]);
    await settle();
    expect(shown()).toEqual(["a", "b", "c"]);
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("reads the list at most every five seconds", async () => {
    const reads = vi.spyOn(client, "invalidateQueries");
    follow();
    for (let second = 0; second < 5; second++) {
      says({ workspaceId: "w1", chatId: "c9" });
      await vi.advanceTimersByTimeAsync(900);
    }
    expect(reads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("reads both once more when the stream is back", async () => {
    client.setQueryData(queryKeys.chats("w1"), [chat("c1"), chat("alone", { memberCount: 0 })]);
    onScreen();
    onScreen("alone");
    follow();
    source.onopen!(new Event("open"));
    await settle();
    expect(listMessages.mock.calls).toEqual([["c1"]]);
    answer([message("a"), message("missed")]);
    await settle();
    expect(shown()).toEqual(["a", "missed"]);
    source.onerror!(new Event("error"));
    source.onopen!(new Event("open"));
    await settle();
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("keeps what is on screen when reading fails, and reads nothing once it stopped", async () => {
    onScreen();
    const stop = follow();
    listMessages.mockRejectedValueOnce(new Error("offline"));
    says({ workspaceId: "w1", chatId: "c1" });
    await settle();
    expect(shown()).toEqual(["a"]);
    says({ workspaceId: "w1", chatId: "c1" });
    await settle();
    stop();
    answer([message("a"), message("late")]);
    await settle();
    expect(shown()).toEqual(["a"]);
    expect(made).toBe(1);
  });
});
