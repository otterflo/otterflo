import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";

/*
 * The row on top of every open file: the same slots in the same order for every kind, and the same
 * ··· items everywhere.
 */

// A menu's items render in a portal once it opens, which a static render never does: here the
// menu draws its items in place, so the ··· can be read as the person sees it.
vi.mock("@otterflo/ui/components/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => createElement("div", { "data-menu": "" }, children),
  DropdownMenuTrigger: ({ render, children, ...props }: { render: ReactElement; children?: ReactNode }) => cloneElement(render, props, children),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => createElement("div", { role: "menu" }, children),
  DropdownMenuItem: ({ children, disabled, variant, onClick: _onClick, className: _className, ...props }: { children: ReactNode; disabled?: boolean; variant?: string; onClick?: () => void; className?: string }) =>
    createElement("div", { role: "menuitem", "aria-disabled": disabled ? "true" : undefined, "data-variant": variant, ...props }, children),
  DropdownMenuSeparator: () => createElement("hr"),
  DropdownMenuShortcut: ({ children }: { children: ReactNode }) => createElement("kbd", null, children),
}));

const { FILE_BAR_SLOTS, FileBarControls, FileTime, SaveStatus } = await import("../file-bar");
const { FileMenuView, fileMenuGroups, moveTargets } = await import("../file-menu");
const { otherViewLabel, viewSwitchSpec } = await import("../view-switch");
const { ActiveWorkspaceContext } = await import("@/lib/api/use-workspace");

const html = (element: ReactNode) => renderToStaticMarkup(createElement("div", null, element));
const noop = () => {};
const handlers = { ask: noop, "change-icon": noop, favorite: noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop };

/** The ···, read top to bottom: item ids, with "|" for each separator. */
function menuOrder(markup: string): string[] {
  return [...markup.matchAll(/data-menu-item="([^"]+)"|<hr\/>/g)].map((match) => match[1] ?? "|");
}

describe("the right side of the row", () => {
  it("has who's here, what isn't saved, the view switch, the one action, Ask, the time and ···, in that order", () => {
    const button = (words: string) => createElement("button", null, words);
    const markup = html(
      createElement(FileBarControls, {
        // Given in another order: the row keeps its own.
        more: button("More"),
        time: button("8:49 AM"),
        ask: button("Ask about this file"),
        action: button("Open in Designs"),
        viewSwitch: button("Design"),
        saved: createElement(SaveStatus, { status: "unsaved" }),
        presence: createElement("span", null, "ST DB"),
      }),
    );
    expect([...markup.matchAll(/data-file-bar-slot="([^"]+)"/g)].map((match) => match[1])).toEqual([...FILE_BAR_SLOTS]);
    expect(FILE_BAR_SLOTS).toEqual(["presence", "saved", "viewSwitch", "action", "ask", "time", "more"]);
  });

  it("leaves out a slot with nothing in it", () => {
    const markup = html(createElement(FileBarControls, { presence: null, saved: null, viewSwitch: null, time: createElement("i"), more: createElement("i") }));
    expect([...markup.matchAll(/data-file-bar-slot="([^"]+)"/g)].map((match) => match[1])).toEqual(["time", "more"]);
  });
});

describe("what isn't saved", () => {
  it("says nothing of a file that is saved, nor of a save that has just begun", () => {
    expect(html(createElement(SaveStatus, { status: "saved" }))).toBe("<div></div>");
    expect(html(createElement(SaveStatus, { status: "saving" }))).toBe("<div></div>");
  });

  it("says that a save failed, with a way to try again where that can help", () => {
    const failed = html(createElement(SaveStatus, { status: "unsaved", onRetry: noop }));
    expect(failed).toContain('role="status"');
    expect(failed).toContain("Not saved");
    expect(failed).toMatch(/<button[^>]*>Retry<\/button>/);
    // A conflict waits for an answer of the person's own.
    expect(html(createElement(SaveStatus, { status: "unsaved" }))).not.toContain("Retry");
  });
});

describe("when the file last changed", () => {
  afterEach(() => void vi.useRealTimers());

  const me = { user: { id: "u-alex", name: "Alex Morgan" } };
  const draw = (updatedBy: { userId: string; name: string; agent?: { id: string; name: string } | null }, updatedAt: string, open = false) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 28, 9, 0) });
    return html(createElement(ActiveWorkspaceContext, { value: { me, workspace: { id: "ws" } } as never }, createElement(FileTime, { node: { updatedAt, updatedBy }, open, onOpen: noop })));
  };
  const today = new Date(2026, 11, 28, 8, 49).toISOString();

  it("shows the time, and says who it was and what the button opens", () => {
    const markup = draw({ userId: "u-alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } }, today);
    expect(markup).toContain(">8:49 AM</span>");
    expect(markup).toContain('aria-label="History. Changed by Otterflo at 8:49 AM"');
  });

  it("calls the person themselves you, and names whose agent it was when it wasn't theirs", () => {
    expect(draw({ userId: "u-alex", name: "Alex Morgan" }, today)).toContain("Changed by you at 8:49 AM");
    expect(draw({ userId: "u-riley", name: "Riley Moore", agent: { id: "otterflo", name: "Otterflo" } }, today)).toContain("Changed by Otterflo for Riley at 8:49 AM");
    expect(draw({ userId: "u-riley", name: "Riley Moore" }, new Date(2026, 11, 27, 16, 40).toISOString())).toContain("Changed by Riley Moore on Sunday at 4:40 PM");
  });

  it("is pressed while the file's history is open", () => {
    expect(draw({ userId: "u-alex", name: "Alex Morgan" }, today, true)).toContain('aria-pressed="true"');
    expect(draw({ userId: "u-alex", name: "Alex Morgan" }, today)).toContain('aria-pressed="false"');
  });
});

describe("the view that isn't shown, in the ···", () => {
  it("is named for the kind of file", () => {
    const label = (...of: Parameters<typeof viewSwitchSpec>) => [otherViewLabel(viewSwitchSpec(...of), "rich"), otherViewLabel(viewSwitchSpec(...of), "source")];
    expect(label("page")).toEqual(["Show as Markdown", "Show as a page"]);
    expect(label("task")).toEqual(["Show as Markdown", "Show as a task"]);
    expect(label("sheet", "csv")).toEqual(["Show as CSV", "Show as a table"]);
    expect(label("sheet", "tsv")).toEqual(["Show as TSV", "Show as a table"]);
  });
});

describe("··· on every file", () => {
  const all = { write: true, file: true, move: true, starred: false };

  it("has the same items in the same groups: ask | icon, favorite, link, download, history | rename, move | delete", () => {
    const markup = html(createElement(FileMenuView, { groups: fileMenuGroups(all, handlers) }));
    expect(menuOrder(markup)).toEqual(["ask", "|", "change-icon", "favorite", "copy-link", "download", "history", "|", "rename", "move", "|", "delete"]);
    const labels = [...markup.matchAll(/role="menuitem"[^>]*>(?:<svg.*?<\/svg>)?([^<]+)/g)].map((match) => match[1]);
    expect(labels).toEqual(["Ask about this file", "Change icon", "Add to Favorites", "Copy link", "Download", "Version history", "Rename", "Move to…", "Delete"]);
    expect(markup).toMatch(/data-variant="destructive" data-menu-item="delete"/);
    expect(markup).toContain('aria-label="More"');
  });

  it("takes it out of Favorites when it is one, and says nothing of them for what can't be", () => {
    expect(html(createElement(FileMenuView, { groups: fileMenuGroups({ ...all, starred: true }, handlers) }))).toContain("Remove from Favorites");
    expect(menuOrder(html(createElement(FileMenuView, { groups: fileMenuGroups({ ...all, starred: null }, handlers) })))).not.toContain("favorite");
  });

  it("disables what a person who can only read can't do, and keeps the rest", () => {
    const markup = html(createElement(FileMenuView, { groups: fileMenuGroups({ ...all, write: false }, handlers) }));
    const disabled = [...markup.matchAll(/aria-disabled="true"[^>]*data-menu-item="([^"]+)"/g)].map((match) => match[1]);
    expect(disabled).toEqual(["change-icon", "rename", "move", "delete"]);
  });

  it("puts a design's own items first, above a separator, and disables what a design has not (a download, versions)", () => {
    const design = [
      { id: "undo", label: "Undo", shortcut: "mod+z", onSelect: noop },
      { id: "redo", label: "Redo", shortcut: "shift+mod+z", onSelect: noop },
      { id: "new-artboard", label: "New artboard", onSelect: noop },
      { id: "zoom-fit", label: "Zoom to fit", shortcut: "shift+1", onSelect: noop },
    ];
    const groups = fileMenuGroups({ ...all, file: false }, handlers);
    const markup = html(createElement(FileMenuView, { groups: [design, ...groups] }));
    expect(menuOrder(markup)).toEqual(["undo", "redo", "new-artboard", "zoom-fit", "|", "ask", "|", "change-icon", "favorite", "copy-link", "download", "history", "|", "rename", "move", "|", "delete"]);
    const disabled = [...markup.matchAll(/aria-disabled="true"[^>]*data-menu-item="([^"]+)"/g)].map((match) => match[1]);
    expect(disabled).toEqual(["download", "history"]);
  });

  it("keeps a project.md where its project is: Move to… is off", () => {
    const [, , middle] = fileMenuGroups({ ...all, move: false }, handlers);
    expect(middle?.map((entry) => [entry.id, Boolean(entry.disabled)])).toEqual([
      ["rename", false],
      ["move", true],
    ]);
  });
});

describe("Move to…", () => {
  // /Fernway, its Projects, Spring launch with a design in it, and /Coppervale.
  const tree = loadTree(
    emptyTree,
    fullTree([
      node({ id: "fernway", name: "Fernway", kind: "folder" }),
      node({ id: "projects", name: "projects", kind: "folder", parentId: "fernway", rootId: "fernway", path: "/Fernway/projects" }),
      node({ id: "spring", name: "Spring launch", kind: "folder", parentId: "projects", rootId: "fernway", path: "/Fernway/projects/Spring launch" }),
      node({ id: "plan", name: "Launch plan.md", parentId: "spring", rootId: "fernway", path: "/Fernway/projects/Spring launch/Launch plan.md" }),
      node({ id: "pricing", name: "Pricing", kind: "folder", parentId: "spring", rootId: "fernway", path: "/Fernway/projects/Spring launch/Pricing" }),
      node({ id: "pricing-manifest", name: "design.json", parentId: "pricing", rootId: "fernway", path: "/Fernway/projects/Spring launch/Pricing/design.json" }),
      node({ id: "brand", name: "brand", kind: "folder", parentId: "fernway", rootId: "fernway", path: "/Fernway/brand" }),
      node({ id: "coppervale", name: "Coppervale", kind: "folder" }),
    ]),
  );

  it("offers the folders of the file's own team folder that take it, never its own folder, a design or another team folder", () => {
    const plan = tree.nodes.get("plan")!;
    expect(moveTargets(tree, plan).map((target) => target.label)).toEqual(["Fernway", "Fernway › Projects", "Fernway › brand"]);
  });

  it("never offers a folder inside the folder being moved", () => {
    const spring = tree.nodes.get("spring")!;
    expect(moveTargets(tree, spring).map((target) => target.folder.id)).toEqual(["fernway", "brand"]);
  });
});
