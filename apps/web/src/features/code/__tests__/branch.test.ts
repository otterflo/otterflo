import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatBranch, TaskBranch } from "@/features/github/types";
import { TURN_FILES } from "@/features/github/changes/fixtures";
import type { BranchDocumentProps } from "../branch-page";

vi.mock("@/lib/api", () => ({ api: {} }));
const { BranchDocument } = await import("../branch-page");
const { branchView, chatBranchFacts, leadsTo, taskBranchFacts, taskChangeLine, taskWatch } = await import("../branch-view");

const NOW = new Date("2026-12-27T15:00:00Z");
const CHAT: ChatBranch = {
  mountId: "app",
  repo: "acme/acme-app",
  path: "/Development/acme-app",
  branch: "otterflo/chat-4f0e2a77-slow-customer-list",
  baseBranch: "main",
  ahead: 2,
  behind: 0,
  pushedSha: null,
  pushedAt: null,
  pullRequest: null,
  watch: { on: false, stoppedReason: null, wakes: 0 },
};
const PUSHED = { ...CHAT, pushedAt: "2026-12-27T14:48:00Z" };
const TASK: TaskBranch = { mountId: "app", repo: "acme/acme-app", path: "/Development/acme-app", branch: "otterflo/ACME-142-slow-customer-list", baseBranch: "main", pushedSha: "3f2a1c9", pushedAt: PUSHED.pushedAt, pullRequest: null };
const check = (name: string, conclusion: string | null, status = "completed") => ({ name, status, conclusion, url: `https://github.com/acme/acme-app/runs/${name}`, completedAt: conclusion ? "2026-12-27T14:52:00Z" : null });

describe("what is known of a branch", () => {
  it("has a chat's checks in one word, and says nothing without one", () => {
    expect(chatBranchFacts({ ...PUSHED, headChecks: "passing" }).checks?.line).toEqual({ mark: "ok", text: "Checks passed", at: null });
    expect(chatBranchFacts({ ...PUSHED, headChecks: "pending" }).checks?.line.mark).toBe("running");
    expect(chatBranchFacts({ ...PUSHED, headChecks: null }).checks).toBeNull();
    // A server from before it knew.
    expect(chatBranchFacts(PUSHED).checks).toBeNull();
  });

  it("has a task's checks one by one, and nothing when none came or none could be read", () => {
    const facts = taskBranchFacts({ ...TASK, checks: [check("build", "success"), check("test", "failure"), check("lint", "success")] });
    expect(facts.checks?.line).toMatchObject({ mark: "fail", text: "1 of 3 checks failed: test" });
    expect(facts.checks?.items.map(({ name }) => name)).toEqual(["build", "test", "lint"]);
    expect(taskBranchFacts({ ...TASK, checks: [check("build", null, "in_progress"), check("test", null, "queued")] }).checks?.line.text).toBe("2 of 2 checks are still running");
    expect(taskBranchFacts({ ...TASK, checks: [] }).checks).toBeNull();
    expect(taskBranchFacts({ ...TASK, checks: null }).checks).toBeNull();
  });
});

describe("what to do with it", () => {
  const chat = { ofTask: false, working: null, mayOpen: true };
  const task = { ofTask: true, working: null, mayOpen: true };

  it("opens a pull request once it is on GitHub, for whoever may", () => {
    expect(branchView(chatBranchFacts(PUSHED), chat)).toEqual({ opens: true, note: null });
    expect(branchView(chatBranchFacts(CHAT), chat)).toEqual({ opens: false, note: "Not on GitHub yet" });
    expect(branchView(chatBranchFacts(PUSHED), { ...chat, mayOpen: false, person: "Sam Taylor" })).toEqual({ opens: false, note: "Sam Taylor, an owner or an admin can open a pull request." });
    expect(branchView(chatBranchFacts(PUSHED), { ...chat, mayOpen: false })).toEqual({ opens: false, note: "An owner or an admin can open a pull request." });
  });

  it("leaves a task's to its agent, and doesn't promise one when nobody works on it", () => {
    expect(branchView(taskBranchFacts(TASK), { ...task, working: "Otterflo" })).toEqual({ opens: false, note: "It opens a pull request when Otterflo is done." });
    expect(branchView(taskBranchFacts(TASK), task).note).toBe("On GitHub, without a pull request");
    expect(branchView(taskBranchFacts({ ...TASK, pushedAt: null }), task).note).toBe("Not on GitHub yet");
    expect(branchView(taskBranchFacts({ ...TASK, baseBranch: "otterflo/ACME-140-customers" }), { ...task, working: "Otterflo" }).note).toBe("It goes into otterflo/ACME-140-customers, and has no pull request of its own.");
  });

  it("leads on to the pull request, and stays for work done after a merge", () => {
    expect(leadsTo(null, false)).toBeNull();
    expect(leadsTo({ number: 214, state: "open" }, true)).toBe(214);
    expect(leadsTo({ number: 214, state: "merged" }, false)).toBe(214);
    expect(leadsTo({ number: 214, state: "merged" }, true)).toBeNull();
    expect(leadsTo({ number: 214, state: "closed" }, false)).toBe(214);
  });
});

describe("a task's card of it", () => {
  const PULL = { number: 214, url: "https://github.com/acme/acme-app/pull/214", title: "The customer list opens faster", state: "open" as const, draft: false, headSha: null, mergedAt: null };
  const waits = { commitCount: 3, mine: true, person: "Alex" };
  const line = (branch: TaskBranch, over: Partial<Parameters<typeof taskChangeLine>[1]> = {}) => taskChangeLine(branch, { waiting: null, working: null, ...over });

  it("says what a push that waits is waiting for, and for whom", () => {
    expect(line(TASK, { waiting: waits })).toBe("3 commits, not pushed yet. A pull request opens when you OK the push.");
    expect(line(TASK, { waiting: { ...waits, commitCount: 1, mine: false } })).toBe("1 commit, not pushed yet. A pull request opens when Alex OKs the push.");
    // More work for the one that is there.
    expect(line({ ...TASK, pullRequest: PULL }, { waiting: waits })).toBe("3 commits, not pushed yet");
  });

  it("says how it gets a pull request, and nothing once it has one", () => {
    expect(line(TASK, { working: "Otterflo" })).toBe("It opens a pull request when Otterflo is done.");
    expect(line(TASK)).toBe("On GitHub, without a pull request");
    expect(line({ ...TASK, baseBranch: "otterflo/ACME-140-customers" })).toBe("It goes into otterflo/ACME-140-customers, and has no pull request of its own.");
    expect(line({ ...TASK, pullRequest: PULL }, { working: "Otterflo" })).toBeNull();
  });

  it("says why nobody watches it anymore only where that ended by itself", () => {
    const watched = (stoppedReason: "no_progress" | "turned_off" | "merged") => ({ ...TASK, pullRequest: { ...PULL, state: stoppedReason === "merged" ? ("merged" as const) : PULL.state }, watch: { on: false, stoppedReason, wakes: 10 } });
    expect(line(watched("no_progress"))).toBe("Not watching · Stopped after 10 tries without new commits");
    expect(line(watched("turned_off"))).toBeNull();
    expect(line(watched("merged"))).toBeNull();
  });

  it("offers to watch an open one, for reading only to who can't change it", () => {
    const onChange = () => undefined;
    const watch = { on: true, stoppedReason: null, wakes: 0 };
    expect(taskWatch({ pullRequest: PULL, watch }, onChange)).toEqual({ on: true, stopped: null, onChange });
    expect(taskWatch({ pullRequest: PULL, watch: { on: false, stoppedReason: "turned_off", wakes: 0 } })).toEqual({ on: false, stopped: "Turned off", onChange: undefined });
    expect(taskWatch({ pullRequest: null, watch }, onChange)).toBeNull();
    expect(taskWatch({ pullRequest: PULL, watch: undefined }, onChange)).toBeNull();
    expect(taskWatch({ pullRequest: { ...PULL, state: "merged" }, watch }, onChange)).toBeNull();
  });
});

const draw = (over: Partial<BranchDocumentProps> = {}) =>
  renderToStaticMarkup(
    createElement(BranchDocument, {
      id: "branch-1",
      title: "The customer list opens faster",
      repo: "acme/acme-app",
      name: "acme-app",
      by: "Otterflo, for you",
      at: PUSHED.pushedAt,
      now: NOW,
      facts: chatBranchFacts({ ...PUSHED, headChecks: "passing" }),
      view: { opens: true, note: null },
      onOpenPull: () => undefined,
      opening: false,
      atWork: null,
      detailed: false,
      files: { data: { files: TURN_FILES, moreFiles: { count: 0, additions: 0, deletions: 0 } }, error: null, retry: () => undefined },
      ...over,
    }),
  ).replaceAll("<!-- -->", "");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

describe("its page", () => {
  it("says whose it is, what changed and how its checks went, with one button", () => {
    const html = draw();
    expect(words(html)).toMatch(/^The customer list opens faster Open pull request/);
    for (const text of ["acme-app", "Otterflo, for you", "What changed", "rate-limit.ts", "Checks passed"]) expect(words(html)).toContain(text);
    // A word for all of them has nothing behind it to open.
    expect(html).not.toMatch(/aria-expanded="false"[^>]*>[^<]*Checks passed/);
  });

  it("says why there is no button, and shows the branch's name with More detail only", () => {
    const html = draw({ view: { opens: false, note: "Not on GitHub yet" } });
    expect(html).not.toContain("Open pull request");
    expect(words(html)).toContain("Not on GitHub yet");
    expect(html).not.toContain(CHAT.branch);
    expect(draw({ detailed: true })).toContain(CHAT.branch);
  });

  it("keeps the rest of the page when what changed can't be read", () => {
    const html = words(draw({ files: { error: "GitHub didn't answer in time.", retry: () => undefined } }));
    expect(html).toContain("GitHub didn't answer in time. Try again");
    expect(html).toContain("Checks passed");
  });
});
