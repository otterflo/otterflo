import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { summarize } from "@otterflo/diff";
import { applyRunEvent, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent } from "@/features/chats/run-types";
import type { CardLink } from "@/features/code/change-item";
import { TURN_FILES, TURN_REPO, UNDO_CONFLICT, UNDO_DONE } from "../fixtures";
import { readGitChanges } from "../read";
import { mergeTurnRepos, TurnChangesCard, type TurnChangesCardProps } from "../turn-changes-card";
import type { GitChangesEvent } from "../types";
import { UndoTurnDialog } from "../undo";

vi.mock("../undo", async (importActual) => ({ ...(await importActual<typeof import("../undo")>()), UndoTurnDialog: vi.fn(() => createElement("i")) }));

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

const link = (href: string): CardLink => ({ href, onOpen: () => undefined, address: href });
const links = { change: link("/the-change"), lines: link("/its-lines") };
const card = (props: Partial<TurnChangesCardProps>) => html(createElement(TurnChangesCard, { repo: EVENT, runId: "run-1", turn: 1, links, ...props }));
const opens = (markup: string) => /<a href="([^"]*)"[^>]*data-slot="thing-card"/.exec(markup)?.[1] ?? null;
const MAY_UNDO = { allowed: true, mode: "revert" as const, reason: null };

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

describe("the card", () => {
  it("says how many files and lines changed, and opens the change they are part of", () => {
    const markup = card({});
    expect(markup).toContain(">3 files changed<");
    expect(markup).toContain("+48");
    expect(markup).toContain("\u22126");
    expect(markup).toMatch(/<a href="\/the-change" title="acme\/api, otterflo\/chat-rate-limit"[^>]*data-slot="thing-card"/);
    expect(card({ repo: { ...EVENT, stats: { files: 1, additions: 1, deletions: 0 } } })).toContain(">1 file changed<");
    // Pictures and other files without lines.
    expect(card({ repo: { ...EVENT, stats: { files: 1, additions: 0, deletions: 0 } } })).toContain("Changed");
  });

  it("names the repo when an answer changed more than one", () => {
    expect(card({})).not.toContain(">api<");
    expect(card({ named: true })).toContain(">api<");
  });

  it("leads on to its own lines when the change is on the page already", () => {
    expect(opens(card({}))).toBe("/the-change");
    expect(opens(card({ onPage: true }))).toBe("/its-lines");
  });

  it("only says what happened until it is known whose work it is", () => {
    const markup = card({ links: null });
    expect(opens(markup)).toBeNull();
    expect(markup).toContain(">3 files changed<");
    expect(markup).not.toContain("More for");
  });

  it("asks before it undoes a turn, for the run's person and while it can be undone", () => {
    const asks = (props: Partial<TurnChangesCardProps>) => {
      const dialog = vi.mocked(UndoTurnDialog).mockClear();
      card(props);
      return dialog.mock.calls.length;
    };
    expect(asks({ repo: { ...EVENT, canUndo: MAY_UNDO }, canAct: true })).toBe(1);
    expect(asks({ repo: { ...EVENT, canUndo: MAY_UNDO }, canAct: false })).toBe(0);
    expect(asks({ repo: { ...EVENT, canUndo: { ...MAY_UNDO, allowed: false } }, canAct: true })).toBe(0);
    expect(asks({ repo: { ...EVENT, canUndo: MAY_UNDO, undo: UNDO_DONE }, canAct: true })).toBe(0);
  });

  it("says an undone turn is undone, with its commit, and no lines", () => {
    const markup = card({ repo: { ...EVENT, undo: UNDO_DONE } });
    expect(markup).toContain("Undone · reverted in");
    expect(markup).toContain('href="https://github.com/acme/api/commit/9c1d2e4');
    expect(markup).not.toContain('data-slot="tag"');
  });

  it("offers Ask Otterflo to fix on a conflict, to the run's person only", () => {
    expect(card({ repo: { ...EVENT, undo: UNDO_CONFLICT }, canAct: true })).toContain("Ask Otterflo to fix");
    const other = card({ repo: { ...EVENT, undo: UNDO_CONFLICT }, canAct: false });
    expect(other).toContain("Couldn&#x27;t undo: later changes touched the same lines in src/middleware/rate-limit.ts.");
    expect(other).not.toContain("Ask Otterflo to fix");
  });
});
