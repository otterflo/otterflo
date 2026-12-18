import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ago,
  autoMergeText,
  blobShaFor,
  bodyByLine,
  canMergeNow,
  canSubmitReview,
  checksCountText,
  checkText,
  choiceBlocked,
  conflictFilesText,
  draftCountText,
  draftLineText,
  duration,
  madeByLine,
  mainMethod,
  mergeBoxView,
  methodChoices,
  personLabel,
  personText,
  rememberMethod,
  reviewAsText,
  showsAsText,
  stateChip,
  timelineText,
  viewedProgress,
} from "../format";
import { ALEX_VIA_OTTERFLO, CHECKS_G3, DANA, FILES, MERGE_STATES, NOW, OTTERFLO_FOR_ALEX, PAGE_G3, PAGE_G4, PULL_FILES, SAM, TIMELINE_G4, VIEWER_CONNECTED, VIEWER_THROUGH_APP, minutesAgo } from "../fixtures";

describe("people (contracts/pull-request-review.md, \"PullPerson\")", () => {
  it("names an agent for its person, a person through the app, and anyone else by name", () => {
    expect(personLabel(OTTERFLO_FOR_ALEX)).toEqual({ name: "Otterflo", suffix: "for Alex" });
    expect(personText(ALEX_VIA_OTTERFLO)).toBe("Alex Morgan via Otterflo");
    expect(personText(SAM)).toBe("Sam Taylor");
    expect(personText({ ...SAM, otterflo: null, name: null })).toBe("samtaylor");
    expect(personText({ ...SAM, kind: "bot", login: "dependabot[bot]", name: null, otterflo: null })).toBe("dependabot[bot]");
  });
});

describe("the header", () => {
  it("draws the state chip, who opened it and who a review goes out as", () => {
    expect(stateChip(PAGE_G4)).toEqual({ label: "Open", tone: "open" });
    expect(stateChip({ state: "open", draft: true }).label).toBe("Draft");
    expect(stateChip({ state: "merged", draft: false }).label).toBe("Merged");
    expect(stateChip({ state: "closed", draft: false }).label).toBe("Closed");
    expect(madeByLine(PAGE_G3, NOW)).toEqual({ strong: "Otterflo", rest: "for Alex Morgan · opened 20 min ago", agent: { id: "otterflo", name: "Otterflo" } });
    // Someone else's pull request: its author.
    expect(madeByLine({ ...PAGE_G4, madeBy: null, author: SAM, createdAt: minutesAgo(60) }, NOW)).toEqual({ strong: "Sam Taylor", rest: "· opened 1 hr ago", agent: null });
    expect(reviewAsText(VIEWER_CONNECTED)).toBe("as alexmorgan");
    expect(reviewAsText(VIEWER_THROUGH_APP)).toBe("as Alex Morgan via Otterflo");
  });

  it("says who a comment shows as, for each actor", () => {
    expect(showsAsText(VIEWER_CONNECTED, VIEWER_CONNECTED.can.line_comment)).toBe("Shows as you on GitHub");
    expect(showsAsText(VIEWER_THROUGH_APP, VIEWER_THROUGH_APP.can.line_comment)).toBe("Shows as Alex Morgan via Otterflo");
    expect(showsAsText(VIEWER_CONNECTED, { allowed: false, actsAs: "none", reason: null })).toBeNull();
  });

  it("counts time as G3 and G4 do", () => {
    expect(ago(minutesAgo(20), NOW)).toBe("20 min ago");
    expect(ago(minutesAgo(60), NOW)).toBe("1 hr ago");
    expect(ago(new Date(NOW.getTime() - 10_000).toISOString(), NOW)).toBe("just now");
    expect(duration(72)).toBe("1m 12s");
    expect(duration(48)).toBe("48s");
    expect(duration(3_780)).toBe("1h 3m");
  });
});

describe("the description's line (G4)", () => {
  const at = minutesAgo(60);
  it("says how each description was written", () => {
    expect(bodyByLine({ source: "opened", name: "Alex Morgan", agent: null, at }, NOW)).toEqual({ strong: "Otterflo", rest: "wrote this from the run and the diff · 1 hr ago", mark: "otterflo" });
    expect(bodyByLine({ source: "summary", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" }, at }, NOW)?.rest).toBe("From Claude Code's summary of the run · 1 hr ago");
    expect(bodyByLine({ source: "agent", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" }, at }, NOW)).toMatchObject({ strong: "Claude Code", rest: "wrote this · 1 hr ago" });
    expect(bodyByLine({ source: "ai", name: "Alex Morgan", agent: null, at }, NOW)?.rest).toBe("Rewritten with AI by Alex Morgan · 1 hr ago");
    expect(bodyByLine({ source: "person", name: "Alex Morgan", agent: null, at }, NOW)?.rest).toBe("Edited by Alex Morgan · 1 hr ago");
    expect(bodyByLine({ source: "github", name: "Sam Taylor", agent: null, at }, NOW)).toMatchObject({ strong: "Sam Taylor", rest: "wrote this on GitHub · 1 hr ago" });
    expect(bodyByLine(null)).toBeNull();
  });
});

describe("checks", () => {
  it("words each check and the rail's count", () => {
    expect(CHECKS_G3.map(checkText)).toEqual(["Passed · 1m 12s", "Passed · 2m 40s", "Failed · 2 errors"]);
    expect(checkText({ ...CHECKS_G3[0]!, status: "in_progress", conclusion: null })).toBe("Running");
    expect(checkText({ ...CHECKS_G3[0]!, status: "queued", conclusion: null })).toBe("Queued");
    expect(checkText({ ...CHECKS_G3[0]!, conclusion: "cancelled" })).toBe("Canceled");
    expect(checksCountText(PAGE_G3.checks)).toBe("2 of 3 passed");
    expect(checksCountText(PAGE_G4.checks)).toBe("All passed");
    expect(checksCountText({ total: 0, passed: 0 })).toBe("No checks");
  });
});

describe("files", () => {
  it("counts viewed files and marks the right blob", () => {
    expect(viewedProgress(FILES, PULL_FILES.viewed)).toMatchObject({ viewed: 1, total: 3, text: "1 of 3 viewed" });
    // A file that changed since it was viewed isn't viewed.
    expect(viewedProgress(FILES, { "docs/errors.md": { viewed: true, stale: true } }).viewed).toBe(0);
    expect(blobShaFor({ status: "modified", oldSha: "old", newSha: "new" })).toBe("new");
    expect(blobShaFor({ status: "deleted", oldSha: "old", newSha: null })).toBe("old");
  });

  it("says which lines a draft is on", () => {
    expect(draftLineText({ line: 42 })).toBe("Add a comment on line 42");
    expect(draftLineText({ line: 42, startLine: 40 })).toBe("Add a comment on lines 40 to 42");
  });
});

describe("Review changes (side frame G3)", () => {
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
    expect(draftCountText(1)).toBe("Adds 1 draft comment");
    expect(draftCountText(3)).toBe("Adds 3 draft comments");
    expect(draftCountText(0)).toBeNull();
  });
});

describe("the merge box", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("titles every state", () => {
    const titles = Object.fromEntries(MERGE_STATES.map((one) => [one.id, mergeBoxView(one.page).title]));
    expect(titles).toMatchObject({
      ready: "Ready to merge",
      "checks-pending": "Checks running",
      "checks-failed": "A required check failed: lint",
      "review-required": "Waiting for an approval",
      "changes-requested": "Changes requested by Dana Brooks",
      blocked: "Can't merge yet",
      behind: "This branch is 4 commits behind main",
      conflicts: "Conflicts with main",
      draft: "This pull request is a draft.",
      unknown: "Checking whether it can merge…",
      merged: "Merged by Dana Brooks · Squash and merge",
      closed: "Closed",
    });
    const pending = MERGE_STATES.find((one) => one.id === "checks-pending")!.page;
    expect(mergeBoxView(pending).message).toBe("Waiting for checks");
    expect(mergeBoxView(MERGE_STATES.find((one) => one.id === "ready-unstable")!.page).message).toBe("1 check failed that isn't required");
    expect(mergeBoxView(MERGE_STATES.find((one) => one.id === "blocked")!.page).message).toBe("GitHub blocks merging: one of acme/api's rules isn't met yet.");
    expect(canMergeNow(PAGE_G4)).toBe(true);
    expect(canMergeNow(pending)).toBe(false);
  });

  it("lists only the repo's methods, with their hints, and remembers the last one per repo", () => {
    expect(methodChoices(["squash", "merge", "rebase"], "squash", 2, "main")).toEqual([
      { method: "squash", label: "Squash and merge", hint: "2 commits become one", selected: true },
      { method: "merge", label: "Create a merge commit", hint: "Keeps every commit", selected: false },
      { method: "rebase", label: "Rebase and merge", hint: "Replays commits onto main", selected: false },
    ]);
    expect(methodChoices(["merge"], "merge", 2, "main").map((one) => one.method)).toEqual(["merge"]);
    expect(mainMethod("m1", ["squash", "merge", "rebase"])).toBe("squash");
    rememberMethod("m1", "rebase");
    expect(globalThis.localStorage.getItem("otterflo.merge-method.m1")).toBe('"rebase"');
    expect(mainMethod("m1", ["squash", "merge", "rebase"])).toBe("rebase");
    // Another repo keeps its own; a method the repo stopped allowing falls back to the first.
    expect(mainMethod("m2", ["merge", "rebase"])).toBe("merge");
    expect(mainMethod("m1", ["squash", "merge"])).toBe("squash");
  });

  it("words conflicts and auto-merge", () => {
    expect(conflictFilesText({ files: ["src/middleware/rate-limit.ts"], more: 0 })).toBe("src/middleware/rate-limit.ts");
    expect(conflictFilesText({ files: ["a.ts", "b.ts"], more: 2 })).toBe("a.ts, b.ts and 2 more");
    expect(autoMergeText(MERGE_STATES.find((one) => one.id === "auto-merge-on")!.page.merge.autoMerge)).toBe("Merges when checks pass · Squash and merge · set by Alex Morgan");
    expect(autoMergeText({ allowed: true, shown: true, enabled: null })).toBeNull();
  });
});

describe("the timeline (G4)", () => {
  it("words each item as G4 draws it", () => {
    expect(TIMELINE_G4.map(timelineText)).toEqual([
      { who: "Otterflo for Alex", what: "pushed 2 commits", detail: null },
      { who: "Sam Taylor", what: "commented", detail: "“Rounding looks right now. Thanks!”" },
      { who: null, what: "Checks passed", detail: "build, test, lint" },
      { who: "Dana Brooks", what: "approved", detail: null },
    ]);
    expect(timelineText({ kind: "merged", at: NOW.toISOString(), by: DANA, detail: { method: "squash" } }).what).toBe("merged this · Squash and merge");
    expect(timelineText({ kind: "review_requested", at: NOW.toISOString(), by: SAM, detail: { reviewer: DANA } }).what).toBe("asked Dana Brooks for a review");
  });
});
