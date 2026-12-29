import { describe, expect, it } from "vitest";
import { ALEX, DANA, MERGE_STATES, OTTERFLO_FOR_ALEX, PAGE_FAILING, PAGE_READY, SAM, VIEWER_CONNECTED, VIEWER_THROUGH_APP } from "@/features/github/pull/fixtures";
import type { MergeBox, PullAction, PullCheck, PullPage, PullViewer } from "@/features/github/pull/types";
import { TURN_FILES } from "@/features/github/changes/fixtures";
import { askedToReview, byWords, changeView, checksLine, fileWords, firstWithCode, inReadingOrder, isOwn, mergeQuestion, plainStart, pullBy, reviewerLine, withoutSignature } from "../change-view";

const state = (id: string): PullPage => MERGE_STATES.find((one) => one.id === id)!.page;

/** A person who may do nothing here but read, without a GitHub account of their own. */
const READER: PullViewer = {
  ...VIEWER_THROUGH_APP,
  userId: "u_casey",
  name: "Casey Reed",
  can: Object.fromEntries((Object.keys(VIEWER_CONNECTED.can) as PullAction[]).map((action) => [action, { allowed: false, actsAs: null, reason: "Connect GitHub to do this as yourself." }])) as PullViewer["can"],
};
const reads = (page: PullPage, viewer: Partial<PullViewer> = {}): PullPage => ({ ...page, viewer: { ...READER, ...viewer } });
const may = (...actions: PullAction[]): PullViewer["can"] =>
  Object.fromEntries((Object.keys(READER.can) as PullAction[]).map((action) => [action, actions.includes(action) ? { allowed: true, actsAs: "app", reason: null } : READER.can[action]])) as PullViewer["can"];
const box = (page: PullPage, merge: Partial<MergeBox>): PullPage => ({ ...page, merge: { ...page.merge, ...merge } });
const check = (name: string, over: Partial<PullCheck> = {}): PullCheck => ({ ...PAGE_READY.checks.items[0]!, id: name, name, ...over });
const checks = (items: PullCheck[], over: Partial<PullPage["checks"]> = {}): PullPage["checks"] => ({
  total: items.length,
  passed: items.filter((one) => one.status === "completed" && ["success", "skipped", "neutral"].includes(one.conclusion ?? "")).length,
  failed: items.filter((one) => one.conclusion === "failure").length,
  running: items.filter((one) => one.status !== "completed").length,
  items,
  ...over,
});
/** The gallery's page has nobody left to ask. */
const QUIET: PullPage = { ...PAGE_READY, reviewers: [] };

describe("who a change is by", () => {
  it("says you for the reader's own, and the name for anyone else's", () => {
    const by = pullBy(PAGE_READY);
    expect(byWords(by, "u_alex")).toBe("Otterflo, for you");
    expect(byWords(by, "u_sam")).toBe("Otterflo, for Alex Morgan");
    expect(byWords({ agent: { name: "Otterflo" }, person: null }, "u_sam")).toBe("Otterflo");
    expect(byWords({ agent: null, person: { userId: "u_dana", name: "Dana Brooks" } }, "u_sam")).toBe("Dana Brooks");
    expect(byWords({ agent: null, person: { userId: "u_dana", name: "Dana Brooks" } }, "u_dana")).toBe("You");
  });

  it("goes by who opened it on GitHub when no conversation did", () => {
    expect(pullBy({ madeBy: null, author: DANA })).toEqual({ agent: null, person: { userId: "u_dana", name: "Dana Brooks" } });
    expect(pullBy({ madeBy: null, author: OTTERFLO_FOR_ALEX })?.agent?.name).toBe("Otterflo");
    expect(pullBy({ madeBy: { agent: null, person: null }, author: { ...DANA, otterflo: null, name: null } })).toEqual({ agent: null, person: { userId: null, name: "danabrooks" } });
    // A deleted GitHub account: nobody is named.
    expect(byWords(pullBy({ madeBy: null, author: null }), "u_sam")).toBeNull();
  });

  it("a person nobody knows in Otterflo is never you", () => {
    expect(byWords({ agent: null, person: { userId: null, name: "Drew Ellis" } }, "u_sam")).toBe("Drew Ellis");
  });
});

describe("the one button", () => {
  it("ready: merges, and a quiet change asks nothing", () => {
    expect(changeView(QUIET)).toEqual({ tag: null, main: { act: "merge", label: "Merge" }, second: null, note: null, merges: null });
  });

  it("ready, for someone who may not merge: connect GitHub, or who can", () => {
    expect(changeView(reads(QUIET))).toMatchObject({ main: { act: "connect", label: "Connect GitHub", quiet: true }, note: "Connect GitHub to merge this as yourself." });
    const none = { available: false, connected: false, login: null, needsReconnect: false };
    // The server's own words ask for an account this server can't connect.
    expect(changeView(reads(QUIET, { github: none }))).toMatchObject({ main: null, note: "Alex Morgan, an owner or an admin can merge this." });
    expect(changeView(reads({ ...QUIET, madeBy: null, author: null }, { github: none }))).toMatchObject({ main: null, note: "An owner or an admin can merge this." });
    const connected = { available: true, connected: true, login: "caseyreed", needsReconnect: false };
    const can = { ...READER.can, merge: { allowed: false, actsAs: null, reason: "Your GitHub account caseyreed can't merge in acme/api." } };
    expect(changeView(reads(QUIET, { github: connected, can }))).toMatchObject({ main: null, note: "Your GitHub account caseyreed can't merge in acme/api." });
    expect(changeView(reads(QUIET, { github: { ...connected, needsReconnect: true } }))).toMatchObject({ main: { act: "connect", label: "Connect GitHub again" } });
  });

  it("ready, but something isn't settled: it asks once, with what somebody has to know", () => {
    const asks = (page: Partial<PullPage>, working: string | null = null) => changeView({ ...QUIET, ...page }, { working }).main?.asks;
    expect(asks({}, "Otterflo")).toEqual({ title: "Otterflo is still working on this", text: "What it does from now on isn't in the merge." });
    expect(asks({ checks: checks([check("build"), check("e2e", { status: "in_progress", conclusion: null }), check("lint", { status: "queued", conclusion: null })]) })).toEqual({
      title: "2 checks are still running",
      text: "The repository doesn't require them.",
    });
    expect(asks({ checks: checks([check("build"), check("lint", { conclusion: "failure" })]) })).toEqual({ title: 'The check "lint" failed', text: "The repository doesn't require it." });
    expect(asks({ checks: checks([], { problem: { message: "Otterflo may not read the checks of acme/api.", url: null } }) })).toEqual({ title: "The checks couldn't be read", text: "Nobody knows whether they passed." });
    expect(asks({ checks: checks([]) })).toBeUndefined();
    expect(mergeQuestion({ checks: checks([check("build")]) }, null)).toBeNull();
  });

  it("required checks run: merge by itself when GitHub can, else wait", () => {
    const page = { ...state("checks-pending"), reviewers: [] };
    expect(changeView(page).main).toEqual({ act: "auto_merge", label: "Merge when checks pass" });
    expect(changeView(box(page, { autoMerge: { allowed: false, shown: false, enabled: null } })).main).toEqual({ act: "merge", label: "Merge", waits: "Waiting for checks" });
    expect(changeView(reads(page))).toMatchObject({ main: { act: "connect" } });
  });

  it("set to merge by itself: no button, how and by whom, and Cancel for who may", () => {
    const page = { ...state("auto-merge-on"), reviewers: [] };
    expect(changeView(page)).toMatchObject({ main: null, merges: { text: "Merges when checks pass · Squash and merge · set by you", cancel: true } });
    expect(changeView(reads(page))).toMatchObject({ main: null, merges: { text: "Merges when checks pass · Squash and merge · set by Alex Morgan", cancel: false } });
    // The checks passed and a review is all that is left.
    expect(changeView(box({ ...page, reviewDecision: "review_required" }, { state: "review_required" })).merges?.text).toMatch(/^Merges when it is approved/);
  });

  it("a required check failed: fix it, for who may ask", () => {
    const page = { ...PAGE_FAILING, reviewers: [] };
    expect(changeView(page)).toMatchObject({ tag: { tone: "red", text: "Check failed" }, main: { act: "fix_check", label: "Fix with Otterflo", check: "lint" } });
    expect(changeView(reads(page))).toMatchObject({ tag: { tone: "red", text: "Check failed" }, main: null });
  });

  it("conflicts: names the files, fixes them, or leads to GitHub", () => {
    const page = { ...state("conflicts"), reviewers: [] };
    expect(changeView(page)).toMatchObject({ tag: { tone: "red", text: "Conflicts" }, main: { act: "fix_conflicts", label: "Fix with Otterflo" }, note: "This and main change the same lines in rate-limit.ts." });
    expect(changeView(reads(page)).main).toEqual({ act: "open_github", label: "Open on GitHub", quiet: true });
    expect(changeView(box(page, { conflicts: null })).note).toBe("This and main change the same lines.");
  });

  it("behind: brings the branch up to date, or says who can", () => {
    const page = { ...state("behind"), reviewers: [] };
    const view = changeView(box(page, { behindBy: 3 }));
    expect(view).toMatchObject({ main: { act: "update_branch", label: "Update branch" }, note: "main has 3 newer commits. Checks run again after the update." });
    expect(changeView(box(page, { behindBy: null })).note).toMatch(/^main has newer commits\./);
    expect(changeView(reads(box(page, { behindBy: 1 })))).toMatchObject({ main: { act: "connect" }, note: "main has 1 newer commit. Connect GitHub to merge this as yourself." });
  });

  it("needs an approval: its own person asks, somebody else looks", () => {
    const page = box({ ...PAGE_READY, reviewDecision: "review_required", reviewers: [] }, { state: "review_required" });
    expect(changeView(page)).toMatchObject({ tag: { tone: "gray", text: "Needs a review" }, main: { act: "ask_review", label: "Ask for a review" } });
    expect(changeView(page).main?.quiet).toBeUndefined();
    // Somebody was asked already: asking once more isn't what the page is for.
    expect(changeView({ ...page, reviewers: [{ person: DANA, team: null, state: "waiting", at: null }] }).main).toEqual({ act: "ask_review", label: "Ask for a review", quiet: true });
    const other = reads(page, { userId: "u_sam", can: may("approve", "review_comment", "request_reviewers") });
    expect(changeView(other).main).toEqual({ act: "review", label: "Review" });
    expect(changeView(reads(page, { can: may("request_reviewers") })).main).toMatchObject({ act: "ask_review" });
    expect(changeView(reads(page)).main).toBeNull();
  });

  it("changes were asked for: says by whom", () => {
    const page = box({ ...PAGE_READY, reviewDecision: "changes_requested", reviewers: [{ person: SAM, team: null, state: "changes_requested", at: null }] }, { state: "review_required" });
    expect(changeView(page)).toMatchObject({ tag: { tone: "gray", text: "Changes requested" }, note: "Sam Taylor asked for changes.", main: { act: "ask_review", quiet: true } });
  });

  it("this person was asked to look at it: that comes first, and Merge is beside it when it is possible", () => {
    const asked = { person: ALEX, team: null, state: "waiting" as const, at: null };
    const page = { ...PAGE_READY, reviewers: [asked] };
    expect(askedToReview(page)).toBe(true);
    expect(changeView(page)).toMatchObject({ main: { act: "review", label: "Review" }, second: { act: "merge", label: "Merge", quiet: true } });
    expect(changeView({ ...PAGE_FAILING, reviewers: [asked] })).toMatchObject({ tag: { text: "Check failed" }, main: { act: "review" }, second: null });
    // By their GitHub name when Otterflo doesn't know who that is.
    expect(askedToReview({ ...page, reviewers: [{ ...asked, person: { ...ALEX, otterflo: null } }] })).toBe(true);
    expect(askedToReview({ ...page, reviewers: [{ ...asked, state: "approved" }] })).toBe(false);
    // A team was asked, not this person.
    expect(askedToReview({ ...page, reviewers: [{ ...asked, team: { slug: "platform", name: "Platform" } }] })).toBe(false);
    expect(changeView({ ...state("merged"), reviewers: [asked] }).main).toBeNull();
  });

  it("blocked by a rule, and a draft: GitHub's own page", () => {
    expect(changeView({ ...state("blocked"), reviewers: [] })).toMatchObject({ tag: null, main: { act: "open_github", quiet: true }, note: "GitHub blocks merging: one of acme/api's rules isn't met yet." });
    expect(changeView({ ...state("draft"), reviewers: [] })).toMatchObject({ tag: { tone: "gray", text: "Draft" }, main: { act: "open_github", quiet: true } });
  });

  it("GitHub hasn't answered yet: says nothing it doesn't know", () => {
    const page = { ...state("unknown"), reviewers: [] };
    expect(changeView(page)).toMatchObject({ tag: null, main: { act: "merge", label: "Merge", waits: "GitHub is checking whether it can merge" }, note: null });
  });

  it("merged and closed: what it is, and Reopen for who may", () => {
    expect(changeView(state("merged"))).toEqual({ tag: { tone: "green", text: "Merged" }, main: null, second: null, note: null, merges: null });
    expect(changeView(state("closed"))).toMatchObject({ tag: { tone: "gray", text: "Closed" }, main: { act: "reopen", label: "Reopen", quiet: true } });
    expect(changeView(reads(state("closed"))).main).toBeNull();
    // Read as open while GitHub was closing it.
    expect(changeView(box(QUIET, { state: "merged" })).main).toBeNull();
  });

  it("never has two filled buttons, in any state, for anyone", () => {
    for (const { id, page } of MERGE_STATES) {
      for (const viewer of [VIEWER_CONNECTED, VIEWER_THROUGH_APP, READER]) {
        const view = changeView({ ...page, viewer }, { working: "Otterflo" });
        expect([view.main, view.second].filter((button) => button && !button.quiet).length, id).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("whose change it is", () => {
  it("the person an agent made it for, or who opened it", () => {
    expect(isOwn(PAGE_READY)).toBe(true);
    expect(isOwn(reads(PAGE_READY))).toBe(false);
    expect(isOwn({ ...reads(PAGE_READY), viewer: { ...READER, isAuthor: true } })).toBe(true);
  });
});

describe("the checks in one line", () => {
  it("says nothing without any: whether none ran or none came yet, nobody knows", () => {
    expect(checksLine(checks([]))).toBeNull();
  });

  it("all passed, with the time of the last one", () => {
    const early = check("build", { completedAt: "2026-12-27T14:10:00Z" });
    const late = check("test", { completedAt: "2026-12-27T14:19:00Z" });
    expect(checksLine(checks([late, early, check("lint", { completedAt: "2026-12-27T14:12:00Z" })]))).toEqual({ mark: "ok", text: "All 3 checks passed", at: "2026-12-27T14:19:00Z" });
    expect(checksLine(checks([early, late]))?.text).toBe("Both checks passed");
    expect(checksLine(checks([early]))?.text).toBe("The check passed");
  });

  it("some run, some failed", () => {
    const running = check("e2e", { status: "in_progress", conclusion: null, completedAt: null });
    expect(checksLine(checks([check("build"), running]))).toEqual({ mark: "running", text: "1 of 2 checks is still running", at: null });
    expect(checksLine(checks([running]))?.text).toBe("1 check is still running");
    const failed = check("build", { conclusion: "failure", completedAt: "2026-12-27T14:10:00Z" });
    expect(checksLine(checks([failed, running]))).toEqual({ mark: "fail", text: "1 of 2 checks failed: build", at: null });
    expect(checksLine(checks([failed]))).toEqual({ mark: "fail", text: "1 check failed: build", at: "2026-12-27T14:10:00Z" });
    const three = ["a", "b", "c"].map((name) => check(name, { conclusion: "failure" }));
    expect(checksLine(checks([...three, check("d")]))?.text).toBe("3 of 4 checks failed");
  });

  it("doesn't call a skipped or a canceled one passed", () => {
    const skipped = check("deploy", { conclusion: "skipped" });
    const canceled = check("e2e", { conclusion: "cancelled" });
    expect(checksLine(checks([check("build"), check("test"), skipped]))).toMatchObject({ mark: "ok", text: "2 checks passed, 1 skipped" });
    expect(checksLine(checks([check("build"), canceled]))).toMatchObject({ mark: "quiet", text: "1 check passed, 1 canceled" });
    expect(checksLine(checks([skipped]))).toMatchObject({ mark: "quiet", text: "1 skipped" });
  });

  it("couldn't be read: the server's words, never that there are none", () => {
    expect(checksLine(checks([], { problem: { message: "Checks aren't shown: Otterflo may not read them yet.", url: "https://github.com" } }))).toEqual({
      mark: "quiet",
      text: "Checks aren't shown: Otterflo may not read them yet.",
      at: null,
    });
  });
});

describe("who looks at it", () => {
  const line = (over: Partial<PullPage["reviewers"][number]>, viewer: PullViewer = VIEWER_CONNECTED) => reviewerLine({ person: DANA, team: null, state: "waiting", at: null, ...over }, viewer);
  it("says each person's state in words", () => {
    expect(line({})).toEqual({ mark: "quiet", text: "Dana Brooks was asked to look at it", at: null });
    expect(line({ state: "approved", at: "2026-12-27T14:10:00Z" })).toEqual({ mark: "ok", text: "Dana Brooks approved", at: "2026-12-27T14:10:00Z" });
    expect(line({ state: "changes_requested" }).text).toBe("Dana Brooks asked for changes");
    expect(line({ state: "commented" }).text).toBe("Dana Brooks commented");
    expect(line({ state: "dismissed" }).text).toBe("Dana Brooks' review doesn't count anymore");
    expect(line({ person: SAM, state: "dismissed" }).text).toBe("Sam Taylor's review doesn't count anymore");
  });

  it("says you for the reader, and a team's name for a team", () => {
    expect(line({ person: ALEX }).text).toBe("You were asked to look at it");
    expect(line({ person: ALEX, state: "approved" }).text).toBe("You approved");
    expect(line({ team: { slug: "platform", name: "Platform" } }).text).toBe("Platform was asked to look at it");
    // Otterflo reviewed it for the reader: that isn't the reader.
    expect(line({ person: OTTERFLO_FOR_ALEX, state: "commented" }).text).toBe("Otterflo for Alex commented");
  });
});

describe("plain words from a description", () => {
  it("takes the first paragraph of prose, without its signs", () => {
    expect(plainStart("The list loads **50 customers** at a time.\nThe rest come as you [scroll](https://x.example).\n\n**Changes**\n\n- one")).toBe("The list loads 50 customers at a time. The rest come as you scroll.");
    expect(plainStart("Uses `limit` and _keeps_ snake_case_names and 2 * 3 * 4.")).toBe("Uses limit and keeps snake_case_names and 2 * 3 * 4.");
  });

  it("skips headings, lists, code, pictures, tables, quotes and hidden notes", () => {
    const body = ["<!-- template: say why -->", "## Why", "**Summary**", "- a list", "> a quote", "```ts", "const a = 1;", "```", "![shot](https://x.example/a.png)", "| a | b |", "", "It was slow."].join("\n");
    expect(plainStart(body)).toBe("It was slow.");
  });

  it("is null when there is nothing to say", () => {
    for (const body of ["", "   \n", "## Changes\n- one\n- two", "- [ ] tested", "<!-- nothing -->", "---"]) expect(plainStart(body), body).toBeNull();
  });

  it("leaves out what the app signs with", () => {
    expect(plainStart("---\n[From a chat in Otterflo](https://acme.example). Opened by Otterflo for Sam Taylor.")).toBeNull();
    expect(plainStart("It is faster now.\r\n\r\n---\r\n[From a chat in Otterflo](https://acme.example).")).toBe("It is faster now.");
    // A rule of the writer's own, with more after it, isn't the end.
    expect(plainStart("---\n\nFirst part.\n\n---\n\nLast part.")).toBe("First part.");
  });
});

describe("a description without the app's own last line", () => {
  it("drops what the app signs with, and nothing somebody wrote", () => {
    expect(withoutSignature("It is faster now.\r\n\r\n---\r\n[From a chat in Otterflo](https://acme.example). Opened by Otterflo for Sam Taylor.")).toBe("It is faster now.");
    expect(withoutSignature("---\nOtterflo task ACME-142. Opened by Otterflo for Sam Taylor.\n")).toBe("");
    expect(withoutSignature("One.\n\n---\n\nTwo, after a rule of the writer's own.")).toBe("One.\n\n---\n\nTwo, after a rule of the writer's own.");
    expect(withoutSignature("Opened by Otterflo, says this line, which stands on its own.")).toBe("Opened by Otterflo, says this line, which stands on its own.");
  });
});

describe("a file's row", () => {
  const file = { path: "src/customers/customer-list.tsx", oldPath: null, status: "modified" as const };
  it("is the file's name with its folder, or what changed with the file", () => {
    expect(fileWords(file)).toEqual({ title: "customer-list.tsx", note: ["src/customers"] });
    expect(fileWords(file, { [file.path]: "Loads 50 customers at a time" })).toEqual({ title: "Loads 50 customers at a time", note: ["customer-list.tsx"] });
    expect(fileWords(file, { "other.ts": "Something else" }).title).toBe("customer-list.tsx");
    expect(fileWords({ ...file, path: "README.md" })).toEqual({ title: "README.md", note: [] });
  });

  it("says what happened to the file itself", () => {
    expect(fileWords({ ...file, status: "added" }).note).toEqual(["src/customers", "New"]);
    expect(fileWords({ ...file, status: "deleted" }).note).toEqual(["src/customers", "Deleted"]);
    expect(fileWords({ ...file, status: "renamed", oldPath: "src/customers/list.tsx" }).note).toEqual(["src/customers", "Renamed from list.tsx"]);
    expect(fileWords({ ...file, status: "renamed", oldPath: "src/old/customer-list.tsx" }).note).toEqual(["src/customers", "Moved from src/old"]);
    expect(fileWords({ ...file, status: "renamed", oldPath: "customer-list.tsx" }).note).toEqual(["src/customers", "Moved from the top folder"]);
  });

  it("comes in the order a change is read: the work, then what checks it, then what a tool made", () => {
    const files = ["package-lock.json", "src/__tests__/list.ts", "src/list.test.tsx", "src/list.tsx", "src/latest.ts", "e2e/list.spec.ts", "lib/list_test.go", "docs/testing.md"].map((path) => ({ path, generated: path.endsWith("lock.json") }));
    expect(inReadingOrder(files).map((one) => one.path)).toEqual([
      "src/list.tsx",
      "src/latest.ts",
      "docs/testing.md",
      "src/__tests__/list.ts",
      "src/list.test.tsx",
      "e2e/list.spec.ts",
      "lib/list_test.go",
      "package-lock.json",
    ]);
  });

  it("opens first what somebody can read", () => {
    const [one] = TURN_FILES;
    const lock = { ...one!, path: "pnpm-lock.yaml", hunks: [], omitted: "lock" as const };
    const made = { ...one!, path: "dist/app.js", generated: true };
    const picture = { ...one!, path: "logo.png", binary: true, hunks: [] };
    expect(firstWithCode([lock, made, picture, one!])).toBe(one);
    expect(firstWithCode([lock, made, picture])).toBeNull();
    expect(firstWithCode([])).toBeNull();
  });
});
