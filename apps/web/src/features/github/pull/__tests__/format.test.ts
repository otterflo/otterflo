import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blobShaFor,
  canSubmitReview,
  checkText,
  choiceBlocked,
  conflictFilesText,
  draftLineText,
  duration,
  mainMethod,
  methodHint,
  methodLabel,
  personLabel,
  personText,
  rememberMethod,
  showsAsText,
  timelineText,
} from "../format";
import { ALEX_VIA_OTTERFLO, CHECKS_FAILING, DANA, NOW, OTTERFLO_FOR_ALEX, SAM, TIMELINE_READY, VIEWER_CONNECTED, VIEWER_THROUGH_APP } from "../fixtures";

describe("people (contracts/pull-request-review.md, \"PullPerson\")", () => {
  it("names an agent for its person, a person through the app, and anyone else by name", () => {
    expect(personLabel(OTTERFLO_FOR_ALEX)).toEqual({ name: "Otterflo", suffix: "for Alex" });
    expect(personText(ALEX_VIA_OTTERFLO)).toBe("Alex Morgan via Otterflo");
    expect(personText(SAM)).toBe("Sam Taylor");
    expect(personText({ ...SAM, otterflo: null, name: null })).toBe("samtaylor");
    expect(personText({ ...SAM, kind: "bot", login: "dependabot[bot]", name: null, otterflo: null })).toBe("dependabot[bot]");
  });

  it("says who a comment shows as, for each actor", () => {
    expect(showsAsText(VIEWER_CONNECTED, VIEWER_CONNECTED.can.line_comment)).toBe("Shows as you on GitHub");
    expect(showsAsText(VIEWER_THROUGH_APP, VIEWER_THROUGH_APP.can.line_comment)).toBe("Shows as Alex Morgan via Otterflo");
    expect(showsAsText(VIEWER_CONNECTED, { allowed: false, actsAs: "none", reason: null })).toBeNull();
  });
});

describe("checks", () => {
  it("words each check, with how long it took", () => {
    expect(CHECKS_FAILING.map(checkText)).toEqual(["Passed · 1m 12s", "Passed · 2m 40s", "Failed · 2 errors"]);
    expect(checkText({ ...CHECKS_FAILING[0]!, status: "in_progress", conclusion: null })).toBe("Running");
    expect(checkText({ ...CHECKS_FAILING[0]!, status: "queued", conclusion: null })).toBe("Queued");
    expect(checkText({ ...CHECKS_FAILING[0]!, conclusion: "cancelled" })).toBe("Canceled");
    expect([72, 48, 3_780].map(duration)).toEqual(["1m 12s", "48s", "1h 3m"]);
  });
});

describe("files", () => {
  it("a viewed mark is for the blob it was read as", () => {
    expect(blobShaFor({ status: "modified", oldSha: "old", newSha: "new" })).toBe("new");
    expect(blobShaFor({ status: "deleted", oldSha: "old", newSha: null })).toBe("old");
  });

  it("says which lines a draft is on", () => {
    expect(draftLineText({ line: 42 })).toBe("Add a comment on line 42");
    expect(draftLineText({ line: 42, startLine: 40 })).toBe("Add a comment on lines 40 to 42");
  });
});

describe("a review", () => {
  it("disables Approve and Request changes without an account, and Approve on one's own pull request", () => {
    expect(choiceBlocked(VIEWER_THROUGH_APP, "approve")).toBe("Connect GitHub to approve as yourself");
    expect(choiceBlocked(VIEWER_THROUGH_APP, "request_changes")).toBe("Connect GitHub to request changes as yourself");
    expect(choiceBlocked(VIEWER_THROUGH_APP, "comment")).toBeNull();
    expect(choiceBlocked({ ...VIEWER_CONNECTED, isAuthor: true }, "approve")).toBe("You can't approve your own pull request.");
    expect(choiceBlocked(VIEWER_CONNECTED, "approve")).toBeNull();
  });

  it("needs words or a draft for Comment and Request changes, nothing for Approve", () => {
    expect(canSubmitReview(VIEWER_CONNECTED, "approve", "", 0)).toBe(true);
    expect(canSubmitReview(VIEWER_CONNECTED, "comment", "  ", 0)).toBe(false);
    expect(canSubmitReview(VIEWER_CONNECTED, "comment", "", 1)).toBe(true);
    expect(canSubmitReview(VIEWER_CONNECTED, "request_changes", "Round it", 0)).toBe(true);
    expect(canSubmitReview(VIEWER_THROUGH_APP, "approve", "", 0)).toBe(false);
  });
});

describe("merging", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("names each way with what it does, and remembers the last one per repo", () => {
    expect((["squash", "merge", "rebase"] as const).map((method) => [methodLabel(method), methodHint(method, 2, "main")])).toEqual([
      ["Squash and merge", "2 commits become one"],
      ["Create a merge commit", "Keeps every commit"],
      ["Rebase and merge", "Replays commits onto main"],
    ]);
    expect(mainMethod("m1", ["squash", "merge", "rebase"])).toBe("squash");
    rememberMethod("m1", "rebase");
    expect(globalThis.localStorage.getItem("otterflo.merge-method.m1")).toBe('"rebase"');
    expect(mainMethod("m1", ["squash", "merge", "rebase"])).toBe("rebase");
    // Another repo keeps its own; a method the repo stopped allowing falls back to the first.
    expect(mainMethod("m2", ["merge", "rebase"])).toBe("merge");
    expect(mainMethod("m1", ["squash", "merge"])).toBe("squash");
  });

  it("names the files in conflict", () => {
    expect(conflictFilesText({ files: ["src/middleware/rate-limit.ts"], more: 0 })).toBe("src/middleware/rate-limit.ts");
    expect(conflictFilesText({ files: ["a.ts", "b.ts"], more: 2 })).toBe("a.ts, b.ts and 2 more");
  });
});

describe("the timeline", () => {
  it("says what each item is", () => {
    expect(TIMELINE_READY.map(timelineText)).toEqual([
      { who: "Otterflo for Alex", what: "pushed 2 commits", detail: null },
      { who: "Sam Taylor", what: "commented", detail: "“Rounding looks right now. Thanks!”" },
      { who: null, what: "Checks passed", detail: "build, test, lint" },
      { who: "Dana Brooks", what: "approved", detail: null },
    ]);
    expect(timelineText({ kind: "merged", at: NOW.toISOString(), by: DANA, detail: { method: "squash" } }).what).toBe("merged this · Squash and merge");
    expect(timelineText({ kind: "review_requested", at: NOW.toISOString(), by: SAM, detail: { reviewer: DANA } }).what).toBe("asked Dana Brooks for a review");
  });
});
