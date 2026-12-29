import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { createRoutinesApi, nextUtcMidnight, ownerLeftRefusal, runNowOutcome } from "../api";
import type { Firing } from "../types";

const firing = (patch: Partial<Firing> = {}): Firing => ({
  id: "f1",
  routineId: "r1",
  trigger: { id: null, kind: "manual" },
  scheduledFor: null,
  receivedAt: "2026-11-23T09:41:00.000Z",
  status: "started",
  reason: null,
  error: null,
  run: { id: "run1", status: "queued" },
  summary: "Run now by Alex Morgan",
  changes: null,
  total: null,
  payload: null,
  by: { userId: "u1", name: "Alex Morgan" },
  createdAt: "2026-11-23T09:41:00.000Z",
  ...patch,
});

const apiError = (status: number, code: string, details?: unknown) =>
  new ApiError("api", status, code, "message", { error: { code, message: "message", ...(details ? { details } : {}) } });

describe("the routines API", () => {
  it("calls the routines paths", async () => {
    const calls: Array<[string, string, unknown]> = [];
    const routines = createRoutinesApi(async <T>(method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      return undefined as T;
    });
    await routines.list("ws 1", { teamId: "t1" });
    await routines.create("ws", { name: "a", folder: { teamId: "t" }, instruction: "x", triggers: [{ kind: "webhook" }] });
    await routines.update("r1", { name: "b" });
    await routines.pause("r1");
    await routines.resume("r1");
    await routines.runNow("r1");
    await routines.takeOver("r1");
    await routines.rotateSecret("r1");
    await routines.remove("r1");
    await routines.firings("r1", { limit: 100, before: "f9" });
    await routines.notices("ws", { status: "open" });
    await routines.markNoticesDone("ws", { noticeIds: ["n1"] });
    await routines.versions("r1");
    await routines.runMessages("c1", "run 1");
    expect(calls.map(([method, path]) => `${method} ${path}`)).toEqual([
      "GET /v1/workspaces/ws%201/routines?teamId=t1",
      "POST /v1/workspaces/ws/routines",
      "PATCH /v1/routines/r1",
      "POST /v1/routines/r1/pause",
      "POST /v1/routines/r1/resume",
      "POST /v1/routines/r1/run",
      "POST /v1/routines/r1/take-over",
      "POST /v1/routines/r1/webhook-secret",
      "DELETE /v1/routines/r1",
      "GET /v1/routines/r1/firings?limit=100&before=f9",
      "GET /v1/workspaces/ws/inbox/routines?status=open",
      "POST /v1/workspaces/ws/inbox/routines/done",
      "GET /v1/routines/r1/versions?limit=200",
      "GET /v1/chats/c1/messages?run=run+1",
    ]);
  });
});

describe("run now", () => {
  const now = new Date("2026-11-23T21:30:00Z");

  it("started", () => {
    expect(runNowOutcome({ firing: firing() }, now)).toMatchObject({ kind: "started" });
    expect(runNowOutcome({ firing: firing({ status: "failed_to_start", error: "Codex is turned off" }) }, now)).toMatchObject({
      kind: "failed_to_start",
      message: "Codex is turned off",
    });
  });

  it("still running: 409 with the skipped firing", () => {
    const skipped = firing({ status: "skipped", reason: "still_running", run: null });
    const outcome = runNowOutcome({ error: apiError(409, "conflict", { reason: "still_running", firing: skipped }) }, now);
    expect(outcome).toMatchObject({ kind: "still_running", firing: { id: "f1" } });
    expect(outcome.kind !== "error" && outcome.kind !== "started" && outcome.message).toMatch(/still going/);
  });

  it("waits for its chat: the same answer, with until when it does", () => {
    const waits = firing({ status: "skipped", reason: "still_running", run: null, retryUntil: "2026-11-23T22:30:00.000Z" });
    const outcome = runNowOutcome({ error: apiError(409, "conflict", { reason: "still_running", firing: waits }) }, now);
    expect(outcome).toMatchObject({ kind: "waits", firing: { id: "f1" } });
    expect(outcome.kind === "waits" && outcome.message).toMatch(/starts by itself when the chat is free/);
  });

  it("today's runs used up: 429 until the next UTC midnight", () => {
    const outcome = runNowOutcome({ error: apiError(429, "rate_limited", { reason: "daily_limit", firing: firing({ status: "skipped", reason: "daily_limit" }) }) }, now);
    expect(outcome).toMatchObject({ kind: "daily_limit", firing: { reason: "daily_limit" } });
    expect(outcome.kind === "daily_limit" && outcome.message).toMatch(/again after \d{1,2}:\d\d [AP]M\.$/);
    expect(nextUtcMidnight(now).toISOString()).toBe("2026-11-24T00:00:00.000Z");
  });

  it("anything else is an error in the API's words", () => {
    expect(runNowOutcome({ error: apiError(403, "forbidden") }, now)).toEqual({ kind: "error", message: "message" });
    expect(runNowOutcome({ error: new Error("boom") }, now)).toEqual({ kind: "error", message: "boom" });
  });

  it("knows a resume refused because the owner left", () => {
    expect(ownerLeftRefusal(apiError(409, "conflict", { pausedReason: "owner_left" }))).toBe(true);
    expect(ownerLeftRefusal(apiError(409, "conflict"))).toBe(false);
  });
});
