import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/api/types";
import { ApiError, networkError } from "@/lib/http/errors";
import { updateNewestMessages } from "../api";
import { sendOnce, sentAfterAll } from "../send-once";

const WORDS = "Please pay invoice 7";
let made = 0;
const message = (content: string, at: string, more: Partial<Message> = {}): Message => ({
  id: `m-${++made}`,
  chatId: "chat",
  role: "user",
  content,
  attachments: [],
  author: { userId: "u_alex", agent: null, name: "Alex Morgan" },
  runId: "run-1",
  createdAt: `2026-12-29T09:${at}.000Z`,
  ...more,
});

/** A chat on a server whose answers can get lost, before the message is taken or after. */
function setup({ loaded = [] as Message[] | null } = {}) {
  const chatId = `chat-${++made}`;
  const there = [...(loaded ?? [])];
  const queryClient = new QueryClient();
  if (loaded) updateNewestMessages(queryClient, chatId, () => [...loaded]);
  const lost: Array<"before" | "after"> = [];
  let isDown = false;
  let minute = 30;
  const listMessages = vi.fn(async () => {
    if (isDown) throw networkError("api", null);
    return [...there];
  });
  const post = vi.fn(async (content: string) => {
    const how = lost.shift();
    if (how === "before" || isDown) throw networkError("api", null);
    const sent = message(content, `${minute++}:00`);
    there.push(sent);
    if (how === "after") throw networkError("api", null);
    return sent;
  });
  const where = { api: { listMessages }, queryClient, me: { userId: "u_alex" }, chatId };
  const send = (content = WORDS) => sendOnce(where, content, () => post(content));
  return { there, lost, listMessages, post, send, afterAll: () => sentAfterAll(where), down: (on: boolean) => (isDown = on) };
}

describe("a message whose answer got lost", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 }));
  afterEach(() => vi.useRealTimers());

  it("counts as sent when it is in the chat", async () => {
    const chat = setup();
    chat.lost.push("after");
    expect(await chat.send()).toBe(chat.there[0]);
    expect(chat.post).toHaveBeenCalledTimes(1);
  });

  it("is found at the second look when the server was still busy with it", async () => {
    const chat = setup();
    chat.lost.push("before");
    chat.listMessages.mockImplementationOnce(async () => {
      chat.there.push(message(WORDS, "30:00"));
      return [];
    });
    expect((await chat.send()).content).toBe(WORDS);
  });

  it("is found when the page was loaded again before its answer came", async () => {
    const chat = setup();
    // The old page: its message arrives, and nobody is left to hear so.
    let arrived = () => {};
    chat.post.mockImplementationOnce(async (content: string) => {
      chat.there.push(message(content, "30:00"));
      return new Promise<Message>((resolve) => (arrived = () => resolve(chat.there[0]!)));
    });
    const old = chat.send();
    // It is still on its way for this page.
    expect(await chat.afterAll()).toBeNull();
    arrived();
    await old;
    expect(await chat.afterAll()).toBeNull();

    chat.lost.push("before");
    chat.down(true);
    await expect(chat.send("And another")).rejects.toThrow();
    chat.down(false);
    expect(await chat.afterAll()).toBeNull();
    chat.there.push(message("And another", "31:00"));
    expect(await chat.afterAll()).toMatchObject({ words: "And another", sent: { content: "And another" } });
    expect(await chat.afterAll()).toBeNull();
  });

  it("isn't sent again with the same words once the connection is back", async () => {
    const chat = setup();
    chat.lost.push("after");
    chat.post.mockImplementationOnce(async (content) => {
      chat.there.push(message(content, "30:00"));
      chat.down(true);
      throw networkError("api", null);
    });
    await expect(chat.send()).rejects.toMatchObject({ code: "network_error" });
    // Still away: nothing is sent while nobody can tell.
    await expect(chat.send()).rejects.toMatchObject({ code: "network_error" });
    expect(chat.post).toHaveBeenCalledTimes(1);
    chat.down(false);
    expect(await chat.send(`${WORDS} `)).toBe(chat.there[0]);
    expect(chat.there).toHaveLength(1);
  });

  it("goes out when it never arrived, at once or when it's sent again", async () => {
    const chat = setup();
    chat.lost.push("before");
    await expect(chat.send()).rejects.toMatchObject({ code: "network_error" });
    expect(await chat.send()).toBe(chat.there[0]);
    expect(chat.there).toHaveLength(1);
  });

  it("isn't mistaken for older words of theirs, or for someone else's", async () => {
    const chat = setup({ loaded: [message("Continue", "10:00")] });
    chat.there.push(message("Continue", "20:00", { author: { userId: "u_sam", agent: null, name: "Sam Taylor" } }));
    chat.lost.push("before");
    await expect(chat.send("Continue")).rejects.toMatchObject({ code: "network_error" });
  });

  it("isn't looked for in a chat whose messages haven't loaded, where older words can't be told apart", async () => {
    const chat = setup({ loaded: null });
    chat.lost.push("after");
    await expect(chat.send()).rejects.toMatchObject({ code: "network_error" });
    expect(chat.listMessages).not.toHaveBeenCalled();
  });

  it("can be said twice on purpose", async () => {
    const chat = setup();
    chat.lost.push("after");
    await chat.send("Continue");
    await chat.send("Continue");
    expect(chat.there).toHaveLength(2);
  });
});

it("a refusal in the server's own words is told at once", async () => {
  const chat = setup();
  chat.post.mockRejectedValueOnce(new ApiError("api", 503, "unavailable", "Otterflo is being updated."));
  await expect(chat.send()).rejects.toMatchObject({ code: "unavailable" });
  expect(chat.listMessages).not.toHaveBeenCalled();
});
