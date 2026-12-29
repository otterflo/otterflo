import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { smallDom, type SmallElement } from "@/test/small-dom";
import type { TaskLook } from "../task-look";
import type { TaskSummary } from "../types";

/* A page of tasks as a board and as a list: which columns and groups it has, and what each card says. */

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ to, params, search: _search, children, draggable, ...props }: { to: string; params?: Record<string, string>; search?: unknown; children: ReactNode; draggable?: boolean }) =>
    createElement("a", { href: `${to}#${params?.taskId ?? params?.task ?? ""}`, draggable, ...props }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => undefined,
}));
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null, useTreeState: () => emptyTree }));
vi.mock("@/features/files/use-teams", () => ({ useCanWrite: () => () => true, useTeamsByRoot: () => new Map() }));
vi.mock("../agent-picker", () => ({ BatchRunPicker: () => null, AgentPicker: () => null }));

const { columnsShown } = await import("../board-view");
const { statusGroups } = await import("../list-view");
const { TasksView } = await import("../tasks-view");
const { countLine } = await import("../tasks-page-head");
const { firstWords } = await import("../tasks-empty");

const WS = "ws-acme";
const ACTIVE = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WS },
  workspace: { id: WS, name: "Acme", slug: "acme", role: "member" },
} as unknown as ActiveWorkspace;

let made = 0;
function task(id: string, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    title: `Title of ${id}`,
    status: "todo",
    priority: "none",
    assignee: null,
    labels: [],
    due: null,
    rank: `a${made++ % 10}`,
    teamId: "mkt",
    projectId: null,
    path: `/Marketing/tasks/${id}.md`,
    updatedAt: "2026-12-04T09:00:00.000Z",
    error: null,
    running: null,
    lastRun: null,
    ...extra,
  };
}

const NOW = new Date(2026, 11, 28, 9, 0);
const LOOK: TaskLook = { reader: { me: "u-alex", asks: new Map() }, now: NOW, pictures: new Map(), projects: new Map(), teams: new Map(), place: "team" };

function draw(tasks: TaskSummary[] | undefined, props: Partial<ComponentProps<typeof TasksView>> = {}): SmallElement {
  const all: ComponentProps<typeof TasksView> = { tasks, onRetry: () => undefined, view: "board", look: LOOK, canChange: () => true, filtered: false, onClearFilters: () => undefined, ...props };
  return smallDom(
    renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(TasksView, all)))),
  );
}

const columnsOf = (page: SmallElement) => page.querySelectorAll("[data-slot=board-column]").map((column) => column.getAttribute("aria-label"));
const cardsOf = (page: SmallElement) => page.querySelectorAll("[data-slot=task-card]").map((card) => card.textContent);
const buttonsOf = (page: SmallElement) => page.querySelectorAll("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("the columns of a board", () => {
  it("are the three of work under way, and Backlog and Done once someone opens them", () => {
    expect(columnsShown({}, { byDue: false, backlog: 6 })).toEqual(["todo", "in_progress", "in_review"]);
    expect(columnsShown({ backlog: true }, { byDue: false, backlog: 0 })).toEqual(["backlog", "todo", "in_progress", "in_review"]);
    expect(columnsShown({ done: true }, { byDue: false, backlog: 6 })).toEqual(["todo", "in_progress", "in_review", "done"]);
  });

  it("have the backlog of what is due this week without a click, until someone closes it", () => {
    expect(columnsShown({}, { byDue: true, backlog: 1 })).toEqual(["backlog", "todo", "in_progress", "in_review"]);
    expect(columnsShown({}, { byDue: true, backlog: 0 })).toEqual(["todo", "in_progress", "in_review"]);
    expect(columnsShown({ backlog: false }, { byDue: true, backlog: 1 })).toEqual(["todo", "in_progress", "in_review"]);
  });
});

describe("a board", () => {
  it("shows an empty column too, folds Backlog and Done with their numbers, and leaves canceled ones to the list", () => {
    const page = draw([task("MKT-1"), task("MKT-2", { status: "backlog" }), task("MKT-3", { status: "done" }), task("MKT-4", { status: "done" }), task("MKT-5", { status: "canceled" })], { onAdd: () => undefined });
    expect(columnsOf(page)).toEqual(["To do", "In progress", "In review"]);
    expect(cardsOf(page)).toHaveLength(1);
    const folded = page.querySelectorAll("[data-slot=fold-row]").map((row) => row.textContent);
    expect(folded).toEqual(["Backlog1", "Done2"]);
    expect(buttonsOf(page)).toEqual(expect.arrayContaining(["New task in To do", "New task in In progress", "New task in In review"]));
  });

  it("has no + for someone who may add nothing", () => {
    expect(buttonsOf(draw([task("MKT-1")])).filter((name) => name.startsWith("New task"))).toEqual([]);
  });

  it("puts a file that never read as a task in a first column, with what is wrong and a link to the file", () => {
    const page = draw([task("MKT-1"), task("x", { id: null, status: null, title: "Notes from the call", nodeId: "n-1", error: "No front matter" })]);
    expect(columnsOf(page)).toEqual(["Needs fixing", "To do", "In progress", "In review"]);
    expect(cardsOf(page)[0]).toContain("Notes from the call");
    expect(cardsOf(page)[0]).toContain("No properties");
  });

  it("says on a card its title, the one thing to know, who has it and when it is due, and the rest in its tooltip", () => {
    const [card] = draw([
      task("MKT-7", { title: "Post about the faster list", assignee: { type: "user", id: "u-quinn", name: "Quinn Foster" }, priority: "high", labels: ["launch", "blog"], due: "2027-01-02", status: "in_review", reviewer: { type: "user", id: "u-riley", name: "Riley Moore" } } as Partial<TaskSummary>),
    ]).querySelectorAll("[data-slot=task-card]");
    expect(card!.textContent).toContain("Post about the faster list");
    expect(card!.textContent).toContain("Riley reviews");
    expect(card!.textContent).toContain("Quinn");
    expect(card!.textContent).not.toContain("Quinn Foster");
    expect(card!.textContent).toContain("Sat, Jan 2");
    expect(card!.textContent).not.toContain("MKT-7");
    const tip = card!.getAttribute("title")!;
    for (const fact of ["MKT-7", "High priority", "launch, blog", "Quinn Foster"]) expect(tip).toContain(fact);
  });

  it("lets nobody drag what they can't change, nor a file that doesn't read", () => {
    const tasks = [task("MKT-1", { rank: "a0" }), task("MKT-2", { rank: "a1" }), task("MKT-3", { rank: "a2", error: "No due date reads" })];
    const page = draw(tasks, { canChange: ({ id }) => id !== "MKT-2" });
    expect(page.querySelectorAll("[data-slot=task-card]").map((card) => card.getAttribute("draggable"))).toEqual(["true", "false", "false"]);
  });

  it("shows six done ones at first and says how many more there are, or that more are left out", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => (key.endsWith(".columns") ? '{"done":true}' : null), setItem: () => undefined, removeItem: () => undefined });
    try {
      const done = Array.from({ length: 9 }, (_, index) => task(`MKT-${index + 1}`, { status: "done" }));
      const page = draw(done, { cut: { done: true, open: false } });
      expect(columnsOf(page)).toEqual(["To do", "In progress", "In review", "Done"]);
      expect(cardsOf(page)).toHaveLength(6);
      expect(buttonsOf(page)).toContain("3 more");
      expect(page.querySelectorAll("[data-slot=board-column]").at(-1)!.textContent).toContain("9+");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a list", () => {
  it("has a heading for each status that has tasks, what waits for people first, and finished work folded", () => {
    const tasks = [task("MKT-1"), task("MKT-2", { status: "in_review" }), task("MKT-3", { status: "done" }), task("MKT-4", { status: "canceled" }), task("MKT-5", { status: "backlog" }), task("x", { id: null, status: null })];
    expect(statusGroups(tasks).map(({ key, folded }) => [key, Boolean(folded)])).toEqual([
      ["needs-fixing", false],
      ["in_review", false],
      ["todo", false],
      ["backlog", true],
      ["done", true],
      ["canceled", true],
    ]);
    // What is due this week counts from the backlog too.
    expect(statusGroups(tasks, { byDue: true }).find(({ key }) => key === "backlog")?.folded).toBe(false);
  });

  it("keeps the order the page gives where it goes by date", () => {
    const tasks = [task("MKT-1", { rank: "a9", due: "2026-12-28" }), task("MKT-2", { rank: "a0", due: "2026-12-30" })];
    const ids = (byDue: boolean) => statusGroups(tasks, { byDue })[0]!.tasks.map(({ id }) => id);
    expect(ids(true)).toEqual(["MKT-1", "MKT-2"]);
    expect(ids(false)).toEqual(["MKT-2", "MKT-1"]);
  });
});

describe("a page with nothing to show", () => {
  it("says so in the words that fit", () => {
    const says = (page: SmallElement) => [page.textContent, buttonsOf(page)] as const;
    // It couldn't be read, and there is no older list.
    expect(says(draw(undefined, { error: new Error("The server is busy.") }))).toEqual([expect.stringContaining("Can't show these tasks"), ["Try again"]]);
    expect(says(draw([], { filtered: true }))).toEqual([expect.stringContaining("Nothing matches"), ["Clear filters"]]);
    expect(says(draw([], { view: "list" }))).toEqual([expect.stringContaining("No tasks here yet"), []]);
    expect(draw([], { empty: createElement("p", null, "Nothing due this week") }).textContent).toBe("Nothing due this week");
    // An empty board is its columns: a card can be made in each.
    expect(columnsOf(draw([]))).toEqual(["To do", "In progress", "In review"]);
  });

  it("claims no number and no emptiness while it still loads", () => {
    const page = draw(undefined);
    expect(columnsOf(page)).toEqual(["To do", "In progress", "In review"]);
    expect(page.textContent).toBe("To doIn progressIn review");
  });

  it("offers to work from the roadmap only when the person has one", () => {
    const sized = (size: number, ...names: string[]) => loadTree(emptyTree, fullTree([node({ id: "m", name: "Marketing", kind: "folder" }), ...names.map((name, index) => node({ id: `f${index}`, name, parentId: "m", rootId: "m", path: `/Marketing/${name}`, size }))]));
    const tree = (...names: string[]) => sized(900, ...names);
    expect(firstWords(tree("plan.md"))).toBe("Make a plan for this week");
    expect(firstWords(tree("plan.md", "roadmap.md"))).toBe("Make tasks from the roadmap");
    expect(firstWords(tree("Product Roadmap 2027.docx"))).toBe("Make tasks from the roadmap");
    expect(firstWords(tree("roadmap.png", "roadmaps-old.md"))).toBe("Make a plan for this week");
    expect(firstWords(emptyTree)).toBe("Make a plan for this week");
    // Setup makes one with its title alone, "# Roadmap".
    expect(firstWords(sized(10, "roadmap.md"))).toBe("Make a plan for this week");
  });
});

describe("how many a page shows", () => {
  it("is out of all there are, once for all when it shows them all, and with a + when the list was cut", () => {
    expect(countLine(11, 23)).toBe("11 of 23 tasks");
    expect(countLine(23, 23)).toBe("23 tasks");
    expect(countLine(1, 1)).toBe("1 task");
    expect(countLine(0, 23)).toBe("0 of 23 tasks");
    expect(countLine(0, 0)).toBeNull();
    expect(countLine(5000, 5000, true)).toBe("5,000+ tasks");
    expect(countLine(12, 5000, true)).toBe("12 of 5,000+ tasks");
  });
});
