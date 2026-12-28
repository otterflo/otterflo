import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { CodeTabScreen, type CodeTabScreenProps } from "../code-tab";
import { ALEX, BRANCH_SET, COMMITS, SAM, TASK_BRANCH, TURN_INFO, TURN_SET, UNDO_DONE } from "../fixtures";

const html = (element: ReactElement) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element)).replaceAll("<!-- -->", "").replaceAll("&#x27;", "'");

const loaded = <T,>(data: T | null) => ({ data, error: null, retry: () => undefined });

const screen = (props: Partial<CodeTabScreenProps>) =>
  html(
    createElement(CodeTabScreen, {
      branch: TASK_BRANCH,
      branches: [TASK_BRANCH],
      onPickRepo: () => undefined,
      scope: "branch",
      onScope: () => undefined,
      layout: "unified",
      onLayout: () => undefined,
      set: loaded(BRANCH_SET),
      commits: loaded({ commits: COMMITS, total: 3, pushed: true, source: "mirror" as const }),
      turns: null,
      turnsError: null,
      pickedTurn: null,
      onPickTurn: () => undefined,
      commitSha: null,
      onPickCommit: () => undefined,
      active: null,
      onActive: () => undefined,
      viewerId: ALEX.userId,
      onToggleViewed: () => undefined,
      onOpenPull: () => undefined,
      onFix: () => undefined,
      ...props,
    }),
  );

describe("the branch row (G2)", () => {
  it("shows the branch going into its base, the pull request and its checks, with Fix", () => {
    const markup = screen({});
    expect(markup).toContain("otterflo/ACME-142-retry-after");
    expect(markup).toContain(">main<");
    expect(markup).toContain("Pull request #318");
    expect(markup).toContain(">Open<");
    expect(markup).toContain("2 passed");
    expect(markup).toContain("1 failed");
    expect(markup).toContain(">Fix<");
  });

  it("has no Fix without a run to fix it with", () => {
    expect(screen({ onFix: undefined })).not.toContain(">Fix<");
  });
});

describe("Whole branch", () => {
  it("lists the files as a tree with New to you dots and its legend, and the commits under them", () => {
    const markup = screen({});
    expect(markup).toMatch(/role="tab" aria-selected="true"[^>]*>Whole branch</);
    expect(markup).toContain("vs main · 3 commits");
    expect(markup).toContain("New to you");
    expect(markup).toContain('role="tree"');
    expect(markup).toContain("src/middleware");
    expect(markup).toContain("Document Retry-After");
    expect(markup).toContain("e52b8aa");
    // The totals: files, additions, deletions.
    expect(markup).toContain(`${BRANCH_SET.stats.files} files`);
  });

  it("marks viewed files and gives each file a comment button into the pull request", () => {
    const markup = screen({});
    expect(markup).toContain('aria-checked="true" aria-label="Viewed src/middleware/__tests__/rate-limit.spec.ts"');
    // Viewed, then changed: unchecked, and said.
    expect(markup).toContain('aria-checked="false" aria-label="Viewed CHANGELOG.md"');
    expect(markup).toContain("Changed since you viewed it");
    expect(markup).toContain('aria-label="Comment on docs/rate-limits.md in #318"');
  });

  it("has no comment button before there is a pull request", () => {
    expect(screen({ branch: { ...TASK_BRANCH, pullRequest: null } })).not.toContain("Comment on docs/rate-limits.md");
  });

  it("says when the branch has changes GitHub doesn't have yet", () => {
    expect(screen({ set: loaded({ ...BRANCH_SET, pushed: false }) })).toContain("Includes changes not on GitHub yet");
  });
});

describe("By turn", () => {
  const turns = [
    { ...TURN_INFO, runId: "run-2", turn: 1, title: "Document the header", person: SAM, canUndo: { allowed: false, mode: null, reason: "Only Sam Taylor can undo their run's changes." } },
    { ...TURN_INFO, undo: UNDO_DONE },
  ];

  it("lists the turns with their agent, their person and their undo state", () => {
    const markup = screen({ scope: "turns", turns, set: loaded({ ...TURN_SET, turn: turns[0]! }), pickedTurn: { runId: "run-2", turn: 1 } });
    expect(markup).toContain("Document the header");
    expect(markup).toContain("Otterflo for Sam");
    expect(markup).toContain("Otterflo for you");
    expect(markup).toContain("Undone · reverted in 9c1d2e4");
  });

  it("opens a turn's diff with Undo, disabled with why for someone else's run", () => {
    const markup = screen({ scope: "turns", turns, set: loaded({ ...TURN_SET, turn: turns[0]! }), pickedTurn: { runId: "run-2", turn: 1 } });
    const button = /<button[^>]*>(?:(?!<\/button>)[^])*Undo this turn/.exec(markup)?.[0] ?? "";
    expect(button).toContain('disabled=""');
    const mine = screen({ scope: "turns", turns, set: loaded(TURN_SET), pickedTurn: { runId: "run-1", turn: 1 } });
    expect(/<button[^>]*>(?:(?!<\/button>)[^])*Undo this turn/.exec(mine)?.[0]).not.toContain('disabled=""');
  });

  it("calls a turn whose words are hidden from the reader the same in the list and above its diff", () => {
    const hidden = { ...TURN_INFO, runId: "run-3", turn: 1, title: "", person: SAM, canUndo: { allowed: false, mode: null, reason: "Only Sam Taylor can undo their run's changes." } };
    const markup = screen({ scope: "turns", turns: [hidden], set: loaded({ ...TURN_SET, turn: hidden }), pickedTurn: { runId: "run-3", turn: 1 } });
    // The row in the list, then the bar beside Undo.
    expect(markup.match(/>A turn</g)).toHaveLength(2);
  });

  it("says when no turn was kept", () => {
    expect(screen({ scope: "turns", turns: [], set: loaded(null) })).toContain("No turns kept for this branch");
  });
});

describe("Commits", () => {
  it("lists the commits, the picked one tinted, and its diff with its subject", () => {
    const markup = screen({ scope: "commits", commitSha: COMMITS[0]!.sha, set: loaded({ ...TURN_SET, scope: "commit", commit: { sha: COMMITS[0]!.sha, subject: "Document Retry-After", body: null, author: "Sam Taylor", date: null } }) });
    expect(markup).toMatch(/aria-current="true"[^>]*class="[^"]*bg-tint/);
    expect(markup).not.toContain('role="tree"');
    expect(markup).toContain('<span class="text-foreground">Document Retry-After</span>');
  });
});
