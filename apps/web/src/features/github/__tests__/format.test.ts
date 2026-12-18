import { describe, expect, it } from "vitest";
import {
  codeTabId,
  checkFailed,
  commitDate,
  disconnectedText,
  filesChip,
  fixClaim,
  folderNameProblem,
  isCodeTab,
  madeByText,
  mountAt,
  mountContaining,
  parseCodeTab,
  pullPlaceholder,
  pushedLine,
  pushQuestion,
  readGitPush,
  repoName,
  suggestedPath,
  summarizeChecks,
  taskIdFromBranch,
  updatedAgo,
} from "../format";
import type { Check, RepoMount } from "../types";

const mount = (path: string, repo: string): RepoMount => ({ id: repo, teamId: "t1", path, name: repoName(repo), repo });
const check = (name: string, conclusion: string | null, status = "completed"): Check => ({ name, status, conclusion, url: null });
const now = new Date("2026-11-27T12:00:00Z");

describe("where a repo lands (W113c)", () => {
  it("suggests the team folder plus the repo's name", () => {
    expect(suggestedPath("Development", "acme/mobile")).toBe("/Development/mobile");
    expect(repoName("acme/marketing-site")).toBe("marketing-site");
  });

  it("refuses the names the mount rules refuse", () => {
    expect(folderNameProblem("mobile")).toBeNull();
    expect(folderNameProblem("  ")).toBe("Name the folder.");
    expect(folderNameProblem("a/b")).toMatch(/slash/);
    expect(folderNameProblem("Tasks")).toMatch(/kept for Otterflo/);
    expect(folderNameProblem(".git")).toMatch(/kept for Otterflo/);
    expect(folderNameProblem("x".repeat(256))).toMatch(/too long/);
  });

  it("finds the repo folder a path is, or is inside", () => {
    const mounts = [mount("/Development/web", "acme/web"), mount("/Development/api", "acme/api")];
    expect(mountContaining(mounts, "/Development/web/src")?.repo).toBe("acme/web");
    expect(mountContaining(mounts, "/Development/web")?.repo).toBe("acme/web");
    expect(mountContaining(mounts, "/Development/website")).toBeNull();
    expect(mountContaining(mounts, "/Development")).toBeNull();
    expect(mountAt(mounts, "/Development/api")?.repo).toBe("acme/api");
    expect(mountAt(undefined, "/Development/api")).toBeNull();
  });
});

describe("checks", () => {
  it("says none, running, passed or how many failed", () => {
    expect(summarizeChecks(undefined).state).toBe("none");
    expect(summarizeChecks([check("tests", null, "in_progress")]).text).toBe("1 check running");
    expect(summarizeChecks([check("lint", "success"), check("build", "skipped")])).toMatchObject({ state: "passed", text: "Checks passed" });
    const failed = summarizeChecks([check("tests", "failure"), check("lint", "success"), check("build", "success"), check("types", "success")]);
    expect(failed).toMatchObject({ state: "failed", failed: 1, total: 4, text: "1 of 4 failed on GitHub", short: "1 check failed" });
    expect(summarizeChecks([check("a", "timed_out"), check("b", "failure")]).short).toBe("2 checks failed");
    // As the API counts them: a canceled run isn't a failure to fix.
    expect(summarizeChecks([check("a", "cancelled")]).state).toBe("passed"); // spelling: allow (GitHub's word)
  });

  it("counts a workflow that couldn't start as failed, as the API does", () => {
    expect(checkFailed(check("ci", "startup_failure"))).toBe(true);
    expect(checkFailed(check("ci", "timed_out"))).toBe(true);
    // A commit status that failed or errored comes from the API as a failed check.
    expect(checkFailed(check("ci/circleci", "failure"))).toBe(true);
    expect(checkFailed(check("ci", "startup_failure", "in_progress"))).toBe(false);
    for (const conclusion of ["success", "neutral", "skipped", "action_required", "stale", null]) expect(checkFailed(check("ci", conclusion))).toBe(false);
    expect(summarizeChecks([check("ci", "startup_failure"), check("lint", "success")]).text).toBe("1 of 2 failed on GitHub");
  });
});

describe("the Code card's pull request before there is one", () => {
  it("opens on the OK of a waiting push, at the end of a run that pushed it, or never for a helper's branch", () => {
    expect(pullPlaceholder({ baseBranch: "main" }, true)).toBe("Opens when you OK the push");
    expect(pullPlaceholder({ baseBranch: "main" }, false)).toBe("Opens when a run that pushed it ends");
    // A helper that combines on its lead's branch: its lead opens the pull request.
    expect(pullPlaceholder({ baseBranch: "otterflo/DEV-12-pricing-page" }, false)).toBe("Goes into otterflo/DEV-12-pricing-page: no pull request of its own");
    expect(pullPlaceholder({ baseBranch: "otterflo/DEV-12-pricing-page" }, true)).toBe("Opens when you OK the push");
  });
});

describe("a repo folder that can't be read", () => {
  it("says why: taken off the app's repositories, suspended, or not connected", () => {
    expect(disconnectedText({ repo: "acme/web", statusReason: "removed_from_app" })).toBe(
      "The GitHub App can't see acme/web any more: it was removed from the app's repositories on GitHub. An owner or admin can share it with the app again on GitHub.",
    );
    expect(disconnectedText({ repo: "acme/web", statusReason: "suspended" })).toContain("unsuspend it on GitHub");
    const before = "GitHub isn't connected right now, so this repo can't be read. An owner or admin can install the app again in Plugins.";
    expect(disconnectedText({ repo: "acme/web", statusReason: "not_connected" })).toBe(before);
    // An older server says no reason.
    expect(disconnectedText({ repo: "acme/web" })).toBe(before);
  });
});

describe("the git_push card (W115a)", () => {
  const input = {
    repo: "acme/web",
    branch: "otterflo/ENG-12-csv-export",
    commits: [
      { sha: "a".repeat(40), subject: "Add orders to CSV, with safe quoting" },
      { sha: "b".repeat(40), subject: "Add the Export button to Orders" },
      { sha: "c".repeat(40), subject: "Test names with commas" },
    ],
    commitCount: 3,
    files: ["src/export/csv.ts", "src/orders.ts", "tests/csv.test.ts"],
    fileCount: 3,
    forced: false,
  };

  it("reads the runner's input, and the fields it may add", () => {
    expect(readGitPush(input)).toMatchObject({ repo: "acme/web", commitCount: 3, fileCount: 3, forced: false });
    expect(readGitPush({ ...input, baseBranch: "main", additions: 142, deletions: 8 })).toMatchObject({ baseBranch: "main", additions: 142, deletions: 8 });
  });

  it("refuses an input that isn't a push, or was cut short", () => {
    expect(readGitPush(null)).toBeNull();
    expect(readGitPush({ command: "ls" })).toBeNull();
    expect(readGitPush({ ...input, inputTruncated: true })).toBeNull();
  });

  it("counts from the lists when the counts are missing", () => {
    const { commitCount: _c, fileCount: _f, ...rest } = input;
    expect(readGitPush(rest)).toMatchObject({ commitCount: 3, fileCount: 3 });
  });

  it("asks to open a pull request, or to push to the one there", () => {
    expect(pushQuestion({ commitCount: 3 }, null)).toBe("Push 3 commits and open a pull request?");
    expect(pushQuestion({ commitCount: 1 }, { number: 482 })).toBe("Push 1 commit to #482?");
  });

  it("writes the files chip, with lines when the input has them", () => {
    expect(filesChip({ fileCount: 3, additions: 142, deletions: 8 })).toEqual({ files: "3 files", additions: "+142", deletions: "−8" });
    expect(filesChip({ fileCount: 1 })).toEqual({ files: "1 file", additions: null, deletions: null });
  });
});

describe("after the push (W115b)", () => {
  const pullRequest = { number: 482, url: "https://github.com/acme/web/pull/482", title: "ENG-12 Add CSV export to orders", state: "open" as const, draft: false, headSha: null, mergedAt: null };

  it("says what was pushed and opened", () => {
    expect(pushedLine({ commitsAhead: 3, pullRequest })).toBe("Pushed 3 commits, opened #482");
    expect(pushedLine({ commitsAhead: null, pullRequest: null })).toBe("Pushed the branch");
  });

  it("claims the check on the task's pull request, for the API to check on GitHub", () => {
    expect(fixClaim(check("tests", "failure"), { pullRequest })).toEqual({ pullRequest: 482, check: "tests" });
    expect(fixClaim(check("tests", "failure"), { pullRequest: null })).toBeNull();
  });
});

describe("names and dates", () => {
  it("reads a task's ID from its branch", () => {
    expect(taskIdFromBranch("otterflo/ENG-12-csv-export")).toBe("ENG-12");
    expect(taskIdFromBranch("otterflo/DEV-7")).toBe("DEV-7");
    expect(taskIdFromBranch("sam/cart-rounding")).toBeNull();
  });

  it("names an agent for its person, or the person", () => {
    expect(madeByText({ name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } })).toBe("Claude Code for Alex");
    expect(madeByText({ name: "Sam Taylor", agent: null })).toBe("Sam Taylor");
  });

  it("dates commits as the file list does", () => {
    expect(commitDate("2026-11-27T10:00:00Z", now)).toBe("2 hours ago");
    expect(commitDate("2026-11-26T09:00:00Z", now)).toBe("Yesterday");
    expect(commitDate("2026-10-30T09:00:00Z", now)).toBe("Oct 30");
    expect(updatedAgo("2026-11-24T09:00:00Z", now)).toBe("updated 3 days ago");
    expect(updatedAgo(null, now)).toBeNull();
  });
});

describe("code tabs (W114b)", () => {
  it("round-trips a repo's file at a branch", () => {
    const id = codeTabId("m1", "otterflo/ENG-12-csv-export", "src/export/csv.ts");
    expect(isCodeTab(id)).toBe(true);
    expect(parseCodeTab(id)).toEqual({ mountId: "m1", ref: "otterflo/ENG-12-csv-export", path: "src/export/csv.ts" });
    expect(parseCodeTab("map:workspace")).toBeNull();
    expect(parseCodeTab("repo:m1:main:")).toBeNull();
  });
});
