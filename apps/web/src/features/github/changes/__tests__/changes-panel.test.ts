import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { applyChangesUpdated, changesKeys, changesPath, undoRefusal } from "../api";
import { ChangesPanelView, conversationOf, type ChangesPanelViewProps } from "../changes-panel";
import { BRANCH_SET, COMMITS, TURN_INFO, TURN_REPO, TURN_SET, UNDO_CONFLICT, UNDO_DONE } from "../fixtures";
import type { TurnUndo } from "../types";
import { onlyPersonCanUndo, undoLine, undoQuestion, undone } from "../words";

const html = (element: ReactElement) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element)).replaceAll("<!-- -->", "").replaceAll("&#x27;", "'");

const loaded = <T,>(data: T | null) => ({ data, error: null, retry: () => undefined });

const panel = (props: Partial<ChangesPanelViewProps>) =>
  html(
    createElement(ChangesPanelView, {
      scope: "turn",
      onScope: () => undefined,
      layout: "unified",
      onLayout: () => undefined,
      repos: [TURN_REPO],
      mountId: TURN_REPO.mountId,
      onPickRepo: () => undefined,
      target: { runId: "run-1", turn: 1, mountId: TURN_REPO.mountId, repo: "acme/api", branch: "otterflo/chat-rate-limit", files: 3 },
      ability: TURN_INFO.canUndo,
      undo: null,
      othersRun: false,
      isPerson: true,
      run: { data: null, error: null, retry: () => undefined, pending: false },
      noConversation: false,
      set: loaded(TURN_SET),
      commits: null,
      sha: null,
      onSha: () => undefined,
      commitSubject: null,
      active: null,
      onActive: () => undefined,
      onClose: () => undefined,
      ...props,
    }),
  );

describe("the panel's header (G1)", () => {
  it("has This turn, Whole branch and Commits, Unified and Split, Undo this turn and Close", () => {
    const markup = panel({});
    expect(markup).toMatch(/role="tab" aria-selected="true"[^>]*>This turn</);
    expect(markup).toMatch(/role="tab" aria-selected="false"[^>]*>Whole branch</);
    expect(markup).toMatch(/aria-selected="true"[^>]*>Unified</);
    expect(markup).toContain("Undo this turn");
    expect(markup).toContain('aria-label="Close"');
    // Every file of the turn stacked, with "1 of 3".
    expect(markup).toContain("1 of 3");
  });

  it("hides Undo on someone else's run, and on scopes other than This turn", () => {
    expect(panel({ othersRun: true, isPerson: false })).not.toContain("Undo this turn");
    expect(panel({ scope: "branch", set: loaded(BRANCH_SET) })).not.toContain("Undo this turn");
  });

  it("disables Undo with why when the turn can't be undone now", () => {
    const markup = panel({ ability: { allowed: false, mode: null, reason: "Wait for the run to finish, or stop it, then undo." } });
    const button = (text: string) => /<button[^>]*>(?:(?!<\/button>)[^])*Undo this turn/.exec(text)?.[0] ?? "";
    expect(button(markup)).toContain('disabled=""');
    expect(button(panel({}))).not.toContain('disabled=""');
  });

  it("shows the undo's state instead of the button once there is one", () => {
    const markup = panel({ undo: UNDO_DONE });
    expect(markup).not.toContain(">Undo this turn<");
    expect(markup).toContain("Undone · reverted in");
  });

  it("keeps the state's icon with its words when a long state wraps, the button after them", () => {
    const markup = panel({ undo: UNDO_CONFLICT });
    const group = /<span data-slot="undo-state-text"[^>]*>((?:(?!data-slot=)[^])*?)<\/span><\/span>/.exec(markup)?.[1] ?? "";
    expect(group).toContain("<svg");
    expect(group).toContain("Couldn't undo: later changes touched the same lines");
    expect(group).not.toContain("Ask Otterflo to fix");
    expect(markup.indexOf("Ask Otterflo to fix")).toBeGreaterThan(markup.indexOf("Couldn't undo"));
  });

  it("offers a repo menu when the turn changed several", () => {
    expect(panel({})).not.toContain("Pick a repo");
    expect(panel({ repos: [TURN_REPO, { ...TURN_REPO, mountId: "m-web", repo: "acme/web" }] })).toContain("Pick a repo");
  });

  it("wraps its right-hand group in a narrow pane rather than cutting Undo this turn off", () => {
    const markup = panel({ repos: [TURN_REPO, { ...TURN_REPO, mountId: "m-web", repo: "acme/web" }] });
    const toolbar = /<div data-slot="changes-panel-toolbar" class="([^"]*)"/.exec(markup)?.[1] ?? "";
    expect(toolbar.split(" ")).toEqual(expect.arrayContaining(["flex-wrap", "min-h-10"]));
    expect(toolbar).not.toContain("overflow-hidden");
    // The repo menu, the layout, Undo this turn and Close move together, after the scopes.
    const actions = markup.slice(markup.indexOf('data-slot="changes-panel-actions"'));
    expect(markup.indexOf('data-slot="changes-panel-actions"')).toBeGreaterThan(markup.indexOf(">Commits<"));
    for (const part of ["Pick a repo", ">Unified<", "Undo this turn", 'aria-label="Close"']) expect(actions).toContain(part);
  });
});

describe("the panel's scopes", () => {
  it("says the whole branch has changes GitHub doesn't have yet", () => {
    expect(panel({ scope: "branch", set: loaded({ ...BRANCH_SET, pushed: false }) })).toContain("Includes changes not on GitHub yet");
    expect(panel({ scope: "branch", set: loaded(BRANCH_SET) })).not.toContain("Includes changes not on GitHub yet");
  });

  it("lists the branch's commits, then a commit's diff with a way back", () => {
    const list = panel({ scope: "commits", set: null, commits: loaded({ commits: COMMITS, total: 5, pushed: true, source: "mirror" as const }) });
    expect(list).toContain("Document Retry-After");
    expect(list).toContain("e52b8aa");
    expect(list).toContain("And 2 older commits");
    const one = panel({ scope: "commits", sha: COMMITS[0]!.sha, commitSubject: "Document Retry-After", set: loaded({ ...TURN_SET, scope: "commit" }) });
    expect(one).toContain("All commits");
    expect(one).toContain("Document Retry-After");
  });

  it("says what went wrong, with Try again", () => {
    const markup = panel({ set: { data: null, error: new Error("GitHub couldn't be reached."), retry: () => undefined } });
    expect(markup).toContain("GitHub couldn't be reached.");
    expect(markup).toContain("Try again");
  });

  it("finds the conversation of a run", () => {
    expect(conversationOf({ chatId: "c1", taskId: null, workspaceId: "w1" })).toEqual({ kind: "chat", chatId: "c1" });
    expect(conversationOf({ chatId: null, taskId: "ACME-142", workspaceId: "w1" })).toEqual({ kind: "task", taskId: "ACME-142", workspaceId: "w1" });
    expect(conversationOf({ chatId: null, taskId: null, workspaceId: "w1" })).toBeNull();
  });
});

describe("the words (States and words)", () => {
  const undo = (patch: Partial<TurnUndo>): TurnUndo => ({ ...UNDO_DONE, ...patch });

  it("says each state as the spec does", () => {
    expect(undoLine(undo({ state: "pending", mode: "revert" }))).toBe("Undoing…");
    expect(undoLine(undo({ state: "pending", mode: "drop" }))).toBe("Undone · dropped before the push");
    expect(undoLine(undo({ state: "done", mode: "revert" }))).toBe("Undone · reverted in 9c1d2e4");
    expect(undoLine(undo({ state: "done", mode: "drop" }))).toBe("Undone · dropped before the push");
    expect(undoLine(UNDO_CONFLICT)).toBe("Couldn't undo: later changes touched the same lines in src/middleware/rate-limit.ts.");
    expect(undoLine(undo({ state: "failed", message: null }))).toBe("Otterflo couldn't undo this now. Try again in a minute.");
    expect(undoLine(undo({ state: "moot" }))).toBe("Undone · these changes were never pushed");
  });

  it("knows which states took the turn away", () => {
    expect(undone(undo({ state: "done" }))).toBe(true);
    expect(undone(undo({ state: "pending", mode: "drop" }))).toBe(true);
    expect(undone(undo({ state: "pending", mode: "revert" }))).toBe(false);
    expect(undone(undo({ state: "conflict" }))).toBe(false);
    expect(undone(null)).toBe(false);
  });

  it("asks before undoing, in the spec's words", () => {
    expect(undoQuestion({ repo: "acme/api", branch: "otterflo/chat-rate-limit", mode: "revert", files: 3 })).toEqual({
      title: "Undo this turn in acme/api?",
      description: "Adds a commit to otterflo/chat-rate-limit that reverses this turn's 3 files. Nothing else changes.",
    });
    expect(undoQuestion({ repo: "acme/api", branch: "b", mode: "drop", files: 1 }).description).toBe("Drops this turn's changes to 1 file. They were never pushed.");
    expect(onlyPersonCanUndo("Alex Morgan")).toBe("Only Alex Morgan can undo their run's changes.");
  });

  it("turns the API's refusals into words", () => {
    const error = (code: string, details?: Record<string, unknown>) => new ApiError("api", 409, code, "x", { error: { code, message: "x", details } });
    expect(undoRefusal(error("run_active"))).toBe("Wait for the run to finish, or stop it, then undo.");
    expect(undoRefusal(error("already_undone"))).toBe("This turn was undone already.");
    expect(undoRefusal(error("nothing_to_undo"))).toBe("This turn changed nothing to undo.");
    expect(undoRefusal(error("undo_unavailable", { reason: "no_runner" }))).toBe("Otterflo couldn't undo this now. Try again in a minute.");
  });
});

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
});
