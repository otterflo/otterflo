import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { summarize, type DiffFileSummary } from "@otterflo/diff";
import { applyRunEvent, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent } from "@/features/chats/run-types";
import { TurnBranchStrip } from "../../chat-branches";
import { CHAT_BRANCH, TURN_FILES, TURN_REPO, UNDO_CONFLICT, UNDO_DONE } from "../fixtures";
import { readGitChanges } from "../read";
import { CARD_ROWS, mergeTurnRepos, TurnChangesCard, type TurnChangesCardProps } from "../turn-changes-card";
import type { GitChangesEvent } from "../types";

const html = (element: ReactElement) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element)).replaceAll("<!-- -->", "");

const EVENT: GitChangesEvent = {
  turn: 1,
  mountId: TURN_REPO.mountId,
  repo: "acme/api",
  path: "/Engineering/api",
  branch: "otterflo/chat-rate-limit",
  baseBranch: "main",
  stats: { files: 3, additions: 48, deletions: 6 },
  files: TURN_FILES.map(summarize),
  moreFiles: { count: 0, additions: 0, deletions: 0 },
};

const card = (props: Partial<TurnChangesCardProps>) => html(createElement(TurnChangesCard, { repo: EVENT, runId: "run-1", turn: 1, onOpenFile: () => undefined, ...props }));

describe("the git.changes event", () => {
  it("reads the event, and leaves out one that isn't what the contract says", () => {
    const event = parseRunEvent("git.changes", { seq: 9, ...EVENT, files: [...EVENT.files, { nope: true }], extra: "dropped" });
    expect(event).toEqual({ type: "git.changes", seq: 9, changes: EVENT });
    expect(parseRunEvent("git.changes", { seq: 9, turn: 1 })).toBeNull();
    expect(readGitChanges({ turn: 2, mountId: "m", repo: "acme/api", branch: "b", files: [{ path: "a.ts", additions: 3, deletions: 1 }] })).toMatchObject({
      baseBranch: "main",
      stats: { files: 1, additions: 3, deletions: 1 },
      files: [{ path: "a.ts", status: "modified", binary: false, generated: false, oldPath: null }],
    });
  });

  it("keeps each turn's repo once in the run's state: a retried report replaces it", () => {
    let state = emptyRunState("run-1");
    state = applyRunEvent(state, { type: "git.changes", seq: 1, changes: EVENT });
    state = applyRunEvent(state, { type: "git.changes", seq: 2, changes: { ...EVENT, mountId: "m-web", repo: "acme/web" } });
    state = applyRunEvent(state, { type: "git.changes", seq: 3, changes: { ...EVENT, stats: { files: 3, additions: 50, deletions: 6 } } });
    expect(state.gitChanges?.map((each) => [each.repo, each.stats.additions])).toEqual([
      ["acme/api", 50],
      ["acme/web", 48],
    ]);
  });
});

describe("merging the events with the API's rows", () => {
  it("takes the API's row where it answered, the event's elsewhere, by turn", () => {
    const merged = mergeTurnRepos([EVENT, { ...EVENT, turn: 2 }], [{ turn: 1, repos: [{ ...TURN_REPO, undo: UNDO_DONE }] }]);
    expect(merged.map(({ turn, repo }) => [turn, repo.undo?.state ?? null])).toEqual([
      [1, "done"],
      [2, null],
    ]);
  });
});

describe("the card (G1)", () => {
  it("says the repo, the branch and the totals, and a row per file", () => {
    const markup = card({});
    expect(markup).toContain("acme/api");
    expect(markup).toContain("otterflo/chat-rate-limit");
    expect(markup).toContain("3 files");
    expect(markup).toContain(">+48<");
    expect(markup).toContain(">−6<");
    expect(markup).toContain('<span class="text-muted-foreground">src/middleware/</span>rate-limit.ts');
    // A side that is 0 stays, gray, so the columns line up.
    expect(markup).toContain(">−0<");
  });

  it("tints the row of the file its panel shows", () => {
    const markup = card({ selectedPath: "CHANGELOG.md" });
    expect(markup).toMatch(/aria-current="true"[^>]*class="[^"]*bg-tint/);
    expect(markup.split('aria-current="true"').length - 1).toBe(1);
  });

  it("lists at most 8 files, then and N more", () => {
    const many: DiffFileSummary[] = Array.from({ length: 12 }, (_, i) => ({ path: `src/f${i}.ts`, oldPath: null, status: "modified", additions: 1, deletions: 0, binary: false, generated: false }));
    const markup = card({ repo: { ...EVENT, files: many, moreFiles: { count: 3, additions: 3, deletions: 0 }, stats: { files: 15, additions: 15, deletions: 0 } } });
    expect(markup.split("<li>").length - 1).toBe(CARD_ROWS + 1);
    expect(markup).toContain("and 7 more");
  });

  it("says an undone turn is undone, with its commit", () => {
    const markup = card({ repo: { ...EVENT, undo: UNDO_DONE } });
    expect(markup).toContain("Undone · reverted in");
    expect(markup).toContain('href="https://github.com/acme/api/commit/9c1d2e4');
    expect(markup).toContain("opacity-50 grayscale");
  });

  it("offers Ask Otterflo to fix on a conflict, to the run's person only", () => {
    expect(card({ repo: { ...EVENT, undo: UNDO_CONFLICT }, canAct: true })).toContain("Ask Otterflo to fix");
    const other = card({ repo: { ...EVENT, undo: UNDO_CONFLICT }, canAct: false });
    expect(other).toContain("Couldn&#x27;t undo: later changes touched the same lines in src/middleware/rate-limit.ts.");
    expect(other).not.toContain("Ask Otterflo to fix");
  });
});

describe("the branch strip under it (G1)", () => {
  const strip = (branch = CHAT_BRANCH, canAct = true) => html(createElement(TurnBranchStrip, { branch, canAct, onOpen: () => undefined, onOpenPull: () => undefined }));

  it("says it is pushed, how far ahead, and that checks run", () => {
    const markup = strip();
    expect(markup).toContain("Pushed<span class=\"text-muted-foreground\"> · 2 commits ahead of main</span>");
    expect(markup).toContain("Checks running");
    expect(markup).toContain("Open pull request");
  });

  it("says a push waits for the person's OK", () => {
    const markup = strip({ ...CHAT_BRANCH, pushedAt: null, pushedSha: null, waitingPush: true, headChecks: null });
    expect(markup).toContain("Not pushed<span class=\"text-muted-foreground\"> · waiting for your OK</span>");
    expect(markup).not.toContain("Open pull request");
  });

  it("shows the pull request's number and state once there is one", () => {
    const markup = strip({ ...CHAT_BRANCH, pullRequest: { number: 318, url: "https://github.com/acme/api/pull/318", title: "Retry-After", state: "open", draft: false, checks: "failing" } });
    expect(markup).toContain("#318");
    expect(markup).toContain(">Open<");
    expect(markup).toContain("Checks failed");
    expect(markup).not.toContain("Open pull request");
  });

  it("keeps Open pull request from people who only read the chat", () => {
    expect(strip(CHAT_BRANCH, false)).not.toContain("Open pull request");
  });
});
