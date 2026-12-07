import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { sessionKeys, sessionsApi } from "../api";
import { clockLabel, markerOf, pausedTooltip, pollInterval, startFreshCopy, startFreshFailure } from "../session-state";
import { session } from "./session-fixture";

/* W118 as data: the marker, "Paused since", how often to ask, the copy, and a refused Start fresh. */

describe("the session marker (W118)", () => {
  it("shows Ready, Paused or Resuming, and nothing without a live session", () => {
    expect(markerOf(session({ state: "ready" }))).toBe("ready");
    expect(markerOf(session({ state: "paused" }))).toBe("paused");
    expect(markerOf(session({ state: "resuming" }))).toBe("resuming");
    expect(markerOf(session({ state: "gone" }))).toBeNull();
    expect(markerOf(session({ endedAt: "2026-11-27T17:00:00.000Z" }))).toBeNull();
    expect(markerOf(null)).toBeNull();
    expect(markerOf(undefined)).toBeNull();
  });

  it("never says Ready while a run works there: only Resuming shows then", () => {
    expect(markerOf(session({ state: "ready" }), true)).toBeNull();
    expect(markerOf(session({ state: "paused" }), true)).toBeNull();
    expect(markerOf(session({ state: "resuming" }), true)).toBe("resuming");
    expect(markerOf(session({ state: "ready" }), false)).toBe("ready");
  });

  it("asks again quickly while it wakes, now and then while it waits, and not at all without one", () => {
    expect(pollInterval(session({ state: "resuming" }))).toBe(2_000);
    expect(pollInterval(session({ state: "ready" }))).toBe(15_000);
    expect(pollInterval(session({ state: "paused" }))).toBe(60_000);
    expect(pollInterval(null)).toBe(false);
  });

  it("says since when it is paused, and that the next message picks up there", () => {
    const now = new Date("2026-11-27T18:00:00");
    const paused = session({ state: "paused", stateSince: new Date("2026-11-27T16:12:00").toISOString() });
    expect(pausedTooltip(paused, now)).toEqual({ title: "Paused since 4:12 PM", note: "Your next message picks up right here" });
    expect(clockLabel(new Date("2026-11-26T16:12:00").toISOString(), now)).toBe("Nov 26, 4:12 PM");
    // A server from before stateSince: just "Paused".
    expect(pausedTooltip(session({ state: "paused", stateSince: undefined }), now).title).toBe("Paused");
  });
});

describe("Start fresh (W118)", () => {
  it("keeps the chat, saved files and branch, and clears tools, scratch work and programs", () => {
    const chat = startFreshCopy("chat");
    expect(chat.item).toBe("Start fresh");
    expect(chat.itemNote).toBe("Keeps the chat, clears the agent’s desk");
    expect(chat.title).toBe("Start fresh?");
    expect(chat.description).toBe("The next message starts from a clean slate. It takes a little longer.");
    expect(chat.stays).toEqual(["This chat", "Saved files", "Branch and commits"]);
    expect(chat.cleared).toEqual(["Installed tools", "Unsaved scratch work", "Open programs"]);
    expect([chat.cancel, chat.confirm]).toEqual(["Cancel", "Start fresh"]);
    const task = startFreshCopy("task");
    expect(task.stays[0]).toBe("This task");
    expect(task.itemNote).toBe("Keeps the task, clears the agent’s desk");
  });

  it("says a run still going in the API's own words, and never passes on a word the screens don't use", () => {
    const busy = new ApiError(
      "api",
      409,
      "conflict",
      "A run is still working in this session. Wait for it to finish, or stop it, then start fresh.",
    );
    expect(startFreshFailure(busy)).toEqual({
      title: "The agent is still working",
      description: "A run is still working in this session. Wait for it to finish, or stop it, then start fresh.",
    });
    const odd = new ApiError("api", 500, "server_error", "The sandbox could not be removed.");
    expect(startFreshFailure(odd)).toEqual({ title: "Couldn't start fresh", description: "Something went wrong. Try again." });
    expect(startFreshFailure(new Error("offline")).title).toBe("Couldn't start fresh");
  });
});

describe("the session endpoints", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the caller's own session in a chat or on a task, and starts fresh with DELETE", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ session: session() }), { status: 200 }));
    expect((await sessionsApi.get({ kind: "chat", chatId: "c-1" }))?.state).toBe("ready");
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ session: null }), { status: 200 }));
    expect(await sessionsApi.get({ kind: "task", workspaceId: "w 1", taskId: "MKT-12" })).toBeNull();
    fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await sessionsApi.startFresh({ kind: "chat", chatId: "c-1" });
    const calls = fetch.mock.calls.map(([url, init]) => `${init?.method} ${String(url).replace(/^https?:\/\/[^/]+/, "")}`);
    expect(calls).toEqual(["GET /v1/chats/c-1/session", "GET /v1/tasks/MKT-12/session?workspaceId=w%201", "DELETE /v1/chats/c-1/session"]);
  });

  it("refuses Start fresh while a run is going, with the API's 409", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "conflict", message: "A run is still working in this session." } }), { status: 409 }),
    );
    const refused = await sessionsApi.startFresh({ kind: "chat", chatId: "c-1" }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect(startFreshFailure(refused).title).toBe("The agent is still working");
  });

  it("keeps a task's session under the task's keys, so refreshing the task refreshes it", () => {
    expect(sessionKeys.of({ kind: "task", workspaceId: "w-1", taskId: "MKT-12" }).slice(0, 3)).toEqual(["workspaces", "w-1", "tasks"]);
    expect(sessionKeys.of({ kind: "chat", chatId: "c-1" })).toEqual(["chats", "c-1", "session"]);
  });
});
