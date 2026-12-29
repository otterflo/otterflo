import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { applyChangesUpdated, changesKeys, changesPath, undoRefusal } from "../api";

describe("the routes", () => {
  it("asks the chat's or the task's route for each scope", () => {
    expect(changesPath({ kind: "chat", chatId: "c1" }, "m1", { scope: "turn", runId: "r1", turn: 2 })).toBe("/v1/chats/c1/branches/m1/changes?scope=turn&runId=r1&turn=2");
    expect(changesPath({ kind: "task", taskId: "ACME-142", workspaceId: "w1" }, "m1", { scope: "branch", path: "a b.ts" })).toBe(
      "/v1/tasks/ACME-142/branches/m1/changes?workspaceId=w1&scope=branch&path=a+b.ts",
    );
    expect(changesPath({ kind: "chat", chatId: "c1" }, "m1", { scope: "commits", sha: "abc" })).toBe("/v1/chats/c1/branches/m1/changes?scope=commits&sha=abc");
    expect(changesPath({ kind: "chat", chatId: "c1" }, "m1", { scope: "turns" })).toBe("/v1/chats/c1/branches/m1/changes?scope=turns");
  });

  it("reads the run and the branch again when the stream says they moved", () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    applyChangesUpdated(client, { workspaceId: "w1", mountId: "m1", chatId: "c1", branch: "b", runId: "r1", turn: 1, what: "push" });
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: unknown }).queryKey);
    expect(keys).toEqual([changesKeys.run("r1"), changesKeys.branch({ kind: "chat", chatId: "c1" }, "m1"), ["chats", "c1", "branches"]]);
  });

  it("turns the API's refusals into words", () => {
    const error = (code: string, details?: Record<string, unknown>) => new ApiError("api", 409, code, "x", { error: { code, message: "x", details } });
    expect(undoRefusal(error("run_active"))).toBe("Wait for the run to finish, or stop it, then undo.");
    expect(undoRefusal(error("already_undone"))).toBe("This turn was undone already.");
    expect(undoRefusal(error("nothing_to_undo"))).toBe("This turn changed nothing to undo.");
    expect(undoRefusal(error("undo_unavailable", { reason: "no_runner" }))).toBe("Otterflo couldn't undo this now. Try again in a minute.");
  });
});
