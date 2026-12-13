import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";

/*
 * The bar above every open file (First Light, "File header (unified)"): the same slots in the same
 * order for every kind, and the same ··· items everywhere.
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

const { FILE_BAR_SLOTS, FileBarControls, SaveStatus } = await import("../file-bar");
const { FileMenuView, fileMenuGroups, moveTargets } = await import("../file-menu");
const { ViewSwitch, viewSwitchSpec } = await import("../view-switch");

const html = (element: ReactNode) => renderToStaticMarkup(createElement("div", null, element));
const noop = () => {};
const handlers = { "change-icon": noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop };

/** The ···, read top to bottom: item ids, with "|" for each separator. */
function menuOrder(markup: string): string[] {
  return [...markup.matchAll(/data-menu-item="([^"]+)"|<hr\/>/g)].map((match) => match[1] ?? "|");
}

describe("the bar's slots", () => {
  it("are who's here, Saved, the view switch, the one action, Ask and ···, in that order", () => {
    const markup = html(
      createElement(FileBarControls, {
        // Given in another order: the bar keeps its own.
        more: createElement("button", null, "More"),
        ask: createElement("button", null, "Ask about this file"),
        action: createElement("button", null, "Open in Design"),
        viewSwitch: createElement(ViewSwitch, { spec: viewSwitchSpec("design"), value: "rich", onChange: noop, bindShortcut: false }),
        saved: createElement(SaveStatus, { status: "saved" }),
        presence: createElement("span", null, "ST DB"),
      }),
    );
    const order = [...markup.matchAll(/data-file-bar-slot="([^"]+)"/g)].map((match) => match[1]);
    expect(order).toEqual([...FILE_BAR_SLOTS]);
    expect(FILE_BAR_SLOTS).toEqual(["presence", "saved", "viewSwitch", "action", "ask", "more"]);
  });

  it("leaves out a slot with nothing in it: a code file in View has no Saved, an image no switch", () => {
    const markup = html(createElement(FileBarControls, { presence: null, saved: null, viewSwitch: null, ask: createElement("button", null, "Ask"), more: createElement("button", null, "More") }));
    expect([...markup.matchAll(/data-file-bar-slot="([^"]+)"/g)].map((match) => match[1])).toEqual(["ask", "more"]);
  });

  it("says Saved with its check, and keeps only the check in a narrow bar (a container query on the bar)", () => {
    const markup = html(createElement(SaveStatus, { status: "saved" }));
    expect(markup).toContain('role="status"');
    expect(markup).toContain("<svg");
    expect(markup).toMatch(/<span class="@max-\[640px\]:sr-only">Saved<\/span>/);
    expect(html(createElement(SaveStatus, { status: "unsaved", onRetry: noop }))).toContain("Not saved");
  });
});

describe("··· on every file", () => {
  const all = { write: true, file: true, move: true };

  it("has the same items in the same groups: icon, link, download, history | rename, move | delete", () => {
    const markup = html(createElement(FileMenuView, { groups: fileMenuGroups(all, handlers) }));
    expect(menuOrder(markup)).toEqual(["change-icon", "copy-link", "download", "history", "|", "rename", "move", "|", "delete"]);
    const labels = [...markup.matchAll(/role="menuitem"[^>]*>(?:<svg.*?<\/svg>)?([^<]+)/g)].map((match) => match[1]);
    expect(labels).toEqual(["Change icon", "Copy link", "Download", "Version history", "Rename", "Move to…", "Delete"]);
    expect(markup).toMatch(/data-variant="destructive" data-menu-item="delete"/);
    expect(markup).toContain('aria-label="More"');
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
    expect(menuOrder(markup)).toEqual(["undo", "redo", "new-artboard", "zoom-fit", "|", "change-icon", "copy-link", "download", "history", "|", "rename", "move", "|", "delete"]);
    const disabled = [...markup.matchAll(/aria-disabled="true"[^>]*data-menu-item="([^"]+)"/g)].map((match) => match[1]);
    expect(disabled).toEqual(["download", "history"]);
  });

  it("keeps a project.md where its project is: Move to… is off", () => {
    const [, middle] = fileMenuGroups({ ...all, move: false }, handlers);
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
