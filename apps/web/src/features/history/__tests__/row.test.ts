import { QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { entryWords } from "@/features/changes/entry-words";
import type { ChangeEntry, FilesEntry, RepoEntry } from "@/features/changes/change-entries";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import type { Picture } from "@/features/changes/picture-of";
import type { ChangeLook } from "@/features/changes/use-change-picture";
import { ACME, ALEX, personAt } from "@/features/chats/beside/__tests__/app-at";
import { placesOf } from "@/features/files/home/place";
import { runChangesQuery } from "@/features/github/changes/api";
import { routinesQuery } from "@/features/routines/api";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { createQueryClient } from "@/lib/query-client";
import type { Asking } from "../asking";
import type { LineState } from "../line";
import { LineToolsContext, type LineTools } from "../tools";
import { answer, at, byAgent, change, linesOf, page, repoChange, routineChange, run, treeWith } from "./answers";

/** What the line would show once it was read. */
let picture: Picture | null = null;
vi.mock("@/features/changes/use-change-picture", () => ({
  useEntryPicture: (entry: ChangeEntry): ChangeLook & { words: ReturnType<typeof entryWords> } => ({ ref: () => undefined, picture, title: null, changed: null, isLoading: false, words: entryWords(entry) }),
}));
vi.mock("@/features/icons", async (original) => ({ ...(await original<object>()), ItemIcon: () => null }));
vi.mock("@/shell/runtime/workspace-runtime", async (original) => ({ ...(await original<object>()), useAgentActivity: () => ({ agents: [], nodes: new Set() }) }));
const { ChangeRow } = await import("../change-row");
const { aloneIn, repoTags, ThingPart, TurnPart } = await import("../parts");

const TREE = treeWith(["brief", "plan", "faq", "press"]);
const queryClient = createQueryClient();
let tools: LineTools;

const lineOf = (from: HistoryAnswer) => linesOf(from, TREE)[0]!;

const draw = (entry: ChangeEntry, more: Partial<LineState> & { isAtWork?: boolean } = {}): string => within(createElement(ChangeRow, { entry, pointed: null, openMenu: null, ...more }));

function within(row: ReactElement): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        ActiveWorkspaceContext,
        { value: personAt(ACME) },
        createElement(LineToolsContext, { value: tools }, row),
      ),
    ),
  );
}

/** The words of the buttons on it, without ···. */
const buttonsOf = (html: string) => [...(/data-slot="row-actions".*?<\/div>/s.exec(html)?.[0] ?? "").matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]+)<\/button>/gs)].map(([, words]) => words);

beforeEach(() => {
  picture = { kind: "words", parts: [{ text: "January", mark: "added" }] };
  queryClient.clear();
  tools = {
    places: placesOf(TREE, new Map()),
    linkTo: () => ({ href: "/somewhere", onClick: () => undefined }),
    wasRead: () => undefined,
    tree: () => TREE,
    rootOfTeam: () => "m",
    canWrite: () => true,
    undo: async () => undefined,
    changed: () => undefined,
    point: () => undefined,
    asked: () => undefined,
    clear: () => undefined,
    lines: new Map(),
  };
});

describe("the buttons on a line", () => {
  it("ask for a change and undo it, for who can change the file", () => {
    expect(buttonsOf(draw(lineOf(page([change(9)]))))).toEqual(["Ask for a change", "Undo just this"]);
  });

  it("only ask, for who can read it", () => {
    tools.canWrite = () => false;
    expect(buttonsOf(draw(lineOf(page([change(9)]))))).toEqual(["Ask about this"]);
    expect(buttonsOf(draw(lineOf(answer({ repoChanges: [repoChange(12)] }))))).toEqual(["Ask about this"]);
  });

  it("bring back what was deleted, and nobody can ask about that", () => {
    const deleted = (id: number, nodeId: string) => change(id, { nodeId, kind: "delete", gone: true });
    expect(buttonsOf(draw(lineOf(page([deleted(9, "old")]))))).toEqual(["Bring it back"]);
    expect(buttonsOf(draw(lineOf(page([deleted(9, "old"), deleted(8, "older"), deleted(7, "oldest")]))))).toEqual(["Bring them back"]);
    tools.canWrite = () => false;
    expect(buttonsOf(draw(lineOf(page([deleted(9, "old")]))))).toEqual([]);
  });

  it("aren't there for an earlier change to what is gone now: that can't be undone", () => {
    const line = linesOf(page([change(9, { nodeId: "old", kind: "delete", gone: true, by: { userId: "u_sam", name: "Sam Taylor", agent: null, runId: null, device: null } }), change(8, { nodeId: "old", gone: true })]), TREE)[1]!;
    expect(line.by.text).toBe("Riley Moore");
    expect(buttonsOf(draw(line))).toEqual([]);
  });

  it("ask about somebody else's routine, and for a change to one's own", () => {
    const line = lineOf(answer({ routineChanges: [routineChange(12)] }));
    queryClient.setQueryData(routinesQuery(ACME).queryKey, [{ id: "digest", canEdit: false }] as never);
    expect(buttonsOf(draw(line))[0]).toBe("Ask about this");
    queryClient.setQueryData(routinesQuery(ACME).queryKey, [{ id: "digest", canEdit: true }] as never);
    expect(buttonsOf(draw(line))[0]).toBe("Ask for a change");
  });
});

describe("a line an agent is still at", () => {
  const working = () => lineOf(page([change(9, { by: byAgent("run-1") })], null, { runs: [run("run-1", { status: "running", finishedAt: null })] }));

  it("moves, says so, and can't be undone yet", () => {
    const html = draw(working(), { isAtWork: true });
    expect(html).toContain("Otterflo is working on this");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:<svg.*?<\/svg>)?Undo just this/s);
  });

  it("is still for what the agent has left alone since", () => {
    const html = draw(working());
    expect(html).not.toContain("is working on this");
    expect(html).not.toMatch(/disabled=""/);
  });
});

describe("a line that was asked about", () => {
  const asking: Asking = { about: { kind: "node", id: "brief", label: "The brief", placeholder: "Ask for a change" }, chatId: null, focusId: "m" };
  const entry = lineOf(page([change(9)]));
  const pointed = (isOpen: boolean) => ({ line: entry.key, entry: entry.key, asking, isOpen });

  it("has the ring on its picture, or round itself without one", () => {
    const seen = draw(entry, { pointed: pointed(false) });
    expect(seen).toContain(pointedRing);
    expect(seen).not.toContain('data-slot="row-ring"');
    picture = null;
    expect(draw(entry, { pointed: pointed(false) })).toContain('data-slot="row-ring"');
    expect(draw(entry)).not.toContain('data-slot="row-ring"');
  });

  it("has the small box at it until the question went out", () => {
    const open = draw(entry, { pointed: pointed(true) });
    expect(open).toContain('placeholder="Ask for a change"');
    expect(open).toContain('aria-label="Ask for a change: The brief"');
    expect(open).toMatch(/aria-pressed="true"[^>]*>Ask for a change/);
    expect(draw(entry, { pointed: pointed(false) })).not.toContain("<textarea");
  });

  it("shows whose menu is open", () => {
    expect(draw(entry, { openMenu: entry.key })).toMatch(/aria-label="More for brief\.md"[^>]*aria-expanded="true"/);
    expect(draw(entry)).toMatch(/aria-label="More for brief\.md"[^>]*aria-expanded="false"/);
  });
});

describe("a line with several things", () => {
  const four = lineOf(page(["brief", "plan", "faq", "press"].map((nodeId, index) => change(9 - index, { nodeId, by: byAgent("run-1") })), null, { runs: [run("run-1")] })) as FilesEntry;

  it("opens to each of them, by its title and by the button under it", () => {
    const html = draw(four);
    expect(html.match(/aria-expanded="false"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Show all 4 changes");
    expect(html).not.toContain("press.md");
  });

  it("has a picture, asking and Undo of its own for each", () => {
    const thing = four.things.find(({ nodeId }) => nodeId === "plan")!;
    const part = (pointed: LineState["pointed"] = null) => within(createElement(ThingPart, { entry: four, thing, pointed, openMenu: null }));
    expect(part()).toContain("plan.md");
    expect(part()).toContain('data-slot="change-picture"');
    expect(buttonsOf(part())).toEqual(["Ask for a change", "Undo just this"]);
    const asking: Asking = { about: { kind: "node", id: "plan", label: "plan.md" }, chatId: null, focusId: "m" };
    expect(part({ line: `${four.key} plan`, entry: four.key, asking, isOpen: true })).toContain("<textarea");
    expect(part({ line: four.key, entry: four.key, asking, isOpen: true })).not.toContain("<textarea");
    expect(aloneIn(four, thing)).toMatchObject({ things: [thing], undo: thing.undo, at: at(8) });
  });
});

describe("a repository's line", () => {
  const known = (allowed: boolean, turns = [1]) =>
    queryClient.setQueryData(runChangesQuery("run-1").queryKey, {
      turns: turns.map((turn) => ({ turn, at: at(12), repos: [{ mountId: "mount-1", undo: null, canUndo: { allowed, mode: "revert", reason: allowed ? null : "This turn's commits were rebased." } }] })),
    } as never);
  const lineWith = (...changes: ReturnType<typeof repoChange>[]) => lineOf(answer({ repoChanges: changes.map((each) => (each.person.name === "Alex Morgan" ? { ...each, person: { ...each.person, userId: ALEX } } : each)) })) as RepoEntry;

  it("is undone by the person the agent worked for, once it is known that it can be", () => {
    const line = lineWith(repoChange(12));
    expect(buttonsOf(draw(line))).toEqual(["Ask for a change"]);
    known(true);
    expect(buttonsOf(draw(line))).toEqual(["Ask for a change", "Undo just this"]);
    expect(buttonsOf(draw(lineWith(repoChange(12, { person: { userId: "u_riley", name: "Riley Moore" } }))))).toEqual(["Ask for a change"]);
    expect(buttonsOf(draw(lineWith(repoChange(12, { undo: "done" }))))).toEqual(["Ask for a change"]);
    known(false);
    expect(draw(line)).toMatch(/<button[^>]*disabled=""[^>]*>(?:<svg.*?<\/svg>)?Undo just this/s);
  });

  it("says how it stands, and how much it is where there is no picture", () => {
    const merged = { number: 218, title: "The customer list opens faster", state: "merged", draft: false, url: "https://github.com/acme/acme-app/pull/218" } as const;
    const texts = (line: RepoEntry, isCounted: boolean) => repoTags(line, isCounted).map(({ text }) => text);
    expect(texts(lineWith(repoChange(12)), true)).toEqual(["3 files", "+64", "\u221221"]);
    expect(texts(lineWith(repoChange(12, { pullRequest: merged })), false)).toEqual(["Merged"]);
    expect(texts(lineWith(repoChange(12, { undo: "done" })), false)).toEqual(["Undone"]);
    expect(texts(lineWith(repoChange(12, { undo: "conflict" })), false)).toEqual(["Couldn't undo it"]);
    // Work nobody counted, and several turns, whose sum would count a line twice.
    expect(texts(lineWith(repoChange(12, { id: "branch-1", runId: null, turn: null, added: null, removed: null, files: null })), true)).toEqual([]);
    expect(texts(lineWith(repoChange(12), repoChange(11, { turn: 2 })), true)).toEqual([]);
  });

  it("opens to its turns, each with its own lines and Undo", () => {
    known(true, [1, 2]);
    const line = lineWith(repoChange(12), repoChange(11, { turn: 2, added: 4, removed: 0, files: 1 }));
    expect(draw(line)).toContain("Show all 2 changes");
    expect(buttonsOf(draw(line))).toEqual(["Ask for a change"]);
    const turn = within(createElement(TurnPart, { entry: line, turn: line.turns[1]!, pointed: null, openMenu: null }));
    expect(turn).toContain("1 file changed");
    expect(turn).toContain("+4");
    expect(buttonsOf(turn)).toEqual(["Undo just this"]);
  });
});

it("undoes a change of a routine only for who can change it, and only what can be sent back", () => {
  const routine = (canEdit: boolean) => queryClient.setQueryData(routinesQuery(ACME).queryKey, [{ id: "digest", canEdit }] as never);
  const line = (more: Parameters<typeof routineChange>[1] = {}) => lineOf(answer({ routineChanges: [routineChange(12, more)] }));
  routine(true);
  expect(buttonsOf(draw(line()))).toEqual(["Ask for a change", "Undo just this"]);
  expect(buttonsOf(draw(line({ kind: "paused", before: null, after: null })))).toEqual(["Ask for a change"]);
  expect(buttonsOf(draw(line({ before: null, after: null })))).toEqual(["Ask for a change"]);
  routine(false);
  expect(buttonsOf(draw(line()))).toEqual(["Ask about this"]);
});

it("tells the time and the place of a change", () => {
  expect(draw(lineOf(page([change(9)])))).toContain(`dateTime="${at(9)}"`);
});
