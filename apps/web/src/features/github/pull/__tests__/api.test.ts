import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { appAllowed, applyPullUpdated, createPullApi, errorDetails, keysForParts, pullKeys } from "../api";

const where = { workspaceId: "ws_1", mountId: "m 1", number: 318 };
const anchor = { path: "src/app.ts", side: "RIGHT" as const, line: 42 };

describe("the pull request's routes (contracts/pull-request-review.md, \"REST\")", () => {
  it("reads every part under /v1/plugins/repos/:mountId/pull-requests/:number", async () => {
    const request = vi.fn(async () => ({}) as never);
    const pull = createPullApi(request);
    await pull.page("m 1", 318);
    await pull.files("m1", 318, "src/a b.ts");
    await pull.threads("m1", 318);
    await pull.timeline("m1", 318, "c2");
    await pull.checks("m1", 318);
    await pull.checkLog("m1", 318, "c_lint");
    await pull.commits("m1", 318);
    await pull.commit("m1", 318, "abc");
    await pull.candidates("m1", 318, "da");
    expect(request.mock.calls).toEqual([
      ["GET", "/v1/plugins/repos/m%201/pull-requests/318"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/files?path=src%2Fa%20b.ts"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/threads"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/timeline?cursor=c2"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/checks"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/checks/c_lint/log"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/commits"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/commits/abc"],
      ["GET", "/v1/plugins/repos/m1/pull-requests/318/reviewers/candidates?q=da"],
    ]);
  });

  it("writes comments, threads, drafts, reviews, viewed marks, reviewers and the description", async () => {
    const request = vi.fn(async () => ({}) as never);
    const pull = createPullApi(request);
    await pull.comment("m1", 318, { body: "Looks good" });
    await pull.comment("m1", 318, { body: "Round up?", anchor, commitId: "head" });
    await pull.reply("m1", 318, "PRRT_1", { body: "Fixed in 3f2a1c9.", prefer: "app" });
    await pull.resolve("m1", 318, "PRRT_1", { resolved: true });
    await pull.saveDraft("m1", 318, "d1", { anchor, commitId: "head", body: "Hm" });
    await pull.deleteDraft("m1", 318, "d1");
    await pull.review("m1", 318, { event: "APPROVE", body: "", commitId: "head" });
    await pull.viewed("m1", 318, { path: "src/app.ts", viewed: true, blobSha: "b2" });
    await pull.requestReviewers("m1", 318, { logins: ["danabrooks"] });
    await pull.removeReviewer("m1", 318, "danabrooks");
    await pull.update("m1", 318, { body: "New" });
    await pull.rewrite("m1", 318, { instruction: "Shorter" });
    expect(request.mock.calls).toEqual([
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/comments", { body: "Looks good" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/comments", { body: "Round up?", anchor, commitId: "head" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/threads/PRRT_1/replies", { body: "Fixed in 3f2a1c9.", prefer: "app" }],
      ["PUT", "/v1/plugins/repos/m1/pull-requests/318/threads/PRRT_1/resolved", { resolved: true }],
      ["PUT", "/v1/plugins/repos/m1/pull-requests/318/drafts/d1", { anchor, commitId: "head", body: "Hm" }],
      ["DELETE", "/v1/plugins/repos/m1/pull-requests/318/drafts/d1"],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/reviews", { event: "APPROVE", body: "", commitId: "head" }],
      ["PUT", "/v1/plugins/repos/m1/pull-requests/318/viewed", { path: "src/app.ts", viewed: true, blobSha: "b2" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/reviewers", { logins: ["danabrooks"] }],
      ["DELETE", "/v1/plugins/repos/m1/pull-requests/318/reviewers/danabrooks"],
      ["PATCH", "/v1/plugins/repos/m1/pull-requests/318", { body: "New" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/rewrite", { instruction: "Shorter" }],
    ]);
  });

  it("merges, turns auto-merge on and off, updates the branch, closes and asks Otterflo to fix", async () => {
    const request = vi.fn(async () => ({}) as never);
    const pull = createPullApi(request);
    await pull.merge("m1", 318, { method: "squash", sha: "head" });
    await pull.autoMergeOn("m1", 318, { method: "squash", sha: "head" });
    await pull.autoMergeOff("m1", 318);
    await pull.updateBranch("m1", 318, { sha: "head" });
    await pull.update("m1", 318, { state: "closed" });
    await pull.fix("m1", 318, { kind: "check", check: "lint" });
    await pull.fix("m1", 318, { kind: "conflicts" });
    expect(request.mock.calls).toEqual([
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/merge", { method: "squash", sha: "head" }],
      ["PUT", "/v1/plugins/repos/m1/pull-requests/318/auto-merge", { method: "squash", sha: "head" }],
      ["DELETE", "/v1/plugins/repos/m1/pull-requests/318/auto-merge", {}],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/update-branch", { sha: "head" }],
      ["PATCH", "/v1/plugins/repos/m1/pull-requests/318", { state: "closed" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/fix", { kind: "check", check: "lint" }],
      ["POST", "/v1/plugins/repos/m1/pull-requests/318/fix", { kind: "conflicts" }],
    ]);
  });
});

describe("live updates (\"Events and caching\")", () => {
  it("names the queries each part reads", () => {
    const keys = keysForParts(where, ["checks", "merge"]).map((key) => key.at(-1));
    expect(keys).toEqual(["checks", "page"]);
    expect(keysForParts(where, ["timeline"])).toEqual([pullKeys.timeline("ws_1", "m 1", 318)]);
    expect(keysForParts(where, ["threads"])).toEqual([pullKeys.threads("ws_1", "m 1", 318), pullKeys.page("ws_1", "m 1", 318)]);
  });

  it("reads the named parts again while visible, only marks them stale while hidden, and ignores other pull requests", () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const event = { workspaceId: "ws_1", mountId: "m 1", number: 318, parts: ["files" as const] };
    expect(applyPullUpdated(client, where, event, false)).toBe(true);
    expect(invalidate.mock.calls.map(([filters]) => [filters?.queryKey?.at(-1), filters?.refetchType])).toEqual([
      ["files", "active"],
      ["commits", "active"],
      ["page", "active"],
    ]);
    invalidate.mockClear();
    applyPullUpdated(client, where, { ...event, parts: ["timeline"] }, true);
    expect(invalidate.mock.calls.map(([filters]) => filters?.refetchType)).toEqual(["none"]);
    invalidate.mockClear();
    expect(applyPullUpdated(client, where, { ...event, number: 319 }, false)).toBe(false);
    expect(applyPullUpdated(client, where, { ...event, mountId: "m2" }, false)).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("keys the files by the head the page shows, under the repo's pull requests", () => {
    expect(pullKeys.files("ws_1", "m1", 318, "abc")).toEqual(["workspaces", "ws_1", "repos", "m1", "pulls", 318, "files", "abc"]);
    expect(pullKeys.files("ws_1", "m1", 318)).toEqual(["workspaces", "ws_1", "repos", "m1", "pulls", 318, "files"]);
  });
});

describe("refusals", () => {
  it("reads details.appAllowed so the page can offer Otterflo's app", () => {
    const refused = new ApiError("api", 409, "github_account_required", "Connect GitHub to merge as yourself.", { error: { code: "github_account_required", message: "…", details: { appAllowed: true } } });
    expect(appAllowed(refused)).toBe(true);
    expect(errorDetails(refused)).toEqual({ appAllowed: true });
    expect(appAllowed(new ApiError("api", 409, "head_moved", "New commits came in."))).toBe(false);
    expect(appAllowed(new Error("x"))).toBe(false);
  });
});
