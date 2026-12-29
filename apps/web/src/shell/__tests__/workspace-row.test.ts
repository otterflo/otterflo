import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DropdownMenu } from "@otterflo/ui/components/dropdown-menu";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { WorkspaceSummary } from "@/lib/api/types";

// The menus and the agents read the signed-in person's data; here each is a mark that says where it stands.
const desktop = vi.hoisted(() => ({ value: false }));
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop.value,
}));
const mark = (name: string) => ({ place }: { place: string }) => createElement("i", { "data-part": name, "data-place": place });
vi.mock("../account-menu", () => ({ AccountMenu: mark("account") }));
vi.mock("@/features/desktop/account-menu", () => ({ DesktopAccountMenu: mark("desktop account") }));
vi.mock("../help-menu", () => ({ HelpMenu: mark("help") }));
vi.mock("@/features/runs/running-popover", () => ({ AgentsAtWork: mark("agents") }));

const { RowSigns, WorkspaceRow } = await import("../workspace-row");
const { rowMenuPosition } = await import("../row-place");
const { WorkspaceMenuTrigger } = await import("../workspace-menu");

const Sync = () => createElement("i", { "data-part": "sync" });
const Quiet = () => null;
const parts = (markup: string) => [...markup.matchAll(/data-part="([^"]*)"(?: data-place="([^"]*)")?/g)].map(([, part, place]) => (place ? `${part} (${place})` : part));

beforeEach(() => {
  desktop.value = false;
});

describe("the workspace row", () => {
  const row = (place: "row" | "column") => renderToStaticMarkup(createElement(WorkspaceRow, { place, children: createElement(RowSigns, { place, statuses: [Sync, Quiet] }) }));

  it("has the workspace at its left, then only what has something to say, then help", () => {
    expect(parts(row("row"))).toEqual(["account (row)", "sync", "agents (row)", "help (row)"]);
  });

  it("tells each part when it stands in the menu's column instead, where its menu opens to the side", () => {
    expect(parts(row("column"))).toEqual(["account (column)", "sync", "agents (column)", "help (column)"]);
  });

  it("takes the width the menu and the panel have: a long name is cut, and never makes them wider", () => {
    // Its own width counts for nothing (`w-0`), and then it fills what the other two came to.
    expect(row("row")).toMatch(/^<div class="[^"]*\bw-0 min-w-full\b/);
    expect(row("column")).toMatch(/^<div class="[^"]*w-\[70px\]/);
  });

  describe("as its signs go to the menu's column and back", () => {
    const Status = ({ name, open }: { name: string; open?: boolean }) => createElement("button", { "aria-label": name, "aria-expanded": open });
    const statuses = (open?: boolean) => [() => createElement(Status, { name: "Sync" }), () => createElement(Status, { name: "Updates", open })];
    /** They are built anew: each place is its own part of the frame. */
    const signs = (place: "row" | "column", open?: boolean) => createElement("div", { key: place }, createElement(RowSigns, { place, statuses: statuses(open) }), createElement("button", { "aria-label": "New task" }));
    const focused = () => (document.activeElement as HTMLElement).getAttribute("aria-label");

    it("lets the keyboard go along", async () => {
      const page = blankPage();
      await page.draw(signs("row"));
      page.body.querySelectorAll("button")[1]!.focus();
      const before = document.activeElement;
      await page.draw(signs("column"));
      expect(focused()).toBe("Updates");
      expect(document.activeElement).not.toBe(before);
      await page.draw(signs("row"));
      expect(focused()).toBe("Updates");
      page.leave();
    });

    it("leaves it to a page that comes with them and takes it for itself", async () => {
      const page = blankPage();
      await page.draw(signs("row"));
      page.body.querySelectorAll("button")[1]!.focus();
      const Message = () => createElement("input", { "aria-label": "Message", ref: (field: HTMLElement | null) => field?.focus() });
      await page.draw(createElement("div", null, signs("column"), createElement(Message)));
      expect(focused()).toBe("Message");
      page.leave();
    });

    it("gives it to the button whose menu was open, as when a menu closes", async () => {
      const page = blankPage();
      await page.draw(signs("row", true));
      page.body.querySelectorAll("button")[2]!.focus();
      await page.draw(signs("column"));
      expect(focused()).toBe("Updates");
      page.leave();
    });
  });

  it("opens the app's own workspace menu in the Otterflo app, with every account on this computer", () => {
    desktop.value = true;
    expect(parts(row("row"))[0]).toBe("desktop account (row)");
  });
});

describe("where the row's menus open", () => {
  type Position = ReturnType<typeof rowMenuPosition>;
  const offset = ({ side, align, sideOffset }: Position, width: number, height: number) =>
    typeof sideOffset === "function" ? sideOffset({ side: side!, align: align!, anchor: { width, height }, positioner: { width: 272, height: 400 } }) : sideOffset;

  it("is over the row, 6 over its line whatever opens them", () => {
    const over = rowMenuPosition("row", "start");
    expect(over).toMatchObject({ side: "top", align: "start" });
    expect(rowMenuPosition("row", "end")).toMatchObject({ side: "top", align: "end" });
    // From a button of 32 and from one of 24, each in the middle of the row's 40.
    expect(offset(over, 100, 32)).toBe(4 + 1 + 6);
    expect(offset(over, 100, 24)).toBe(8 + 1 + 6);
  });

  it("is beside the menu's column while the side panel is hidden, clear of it", () => {
    const beside = rowMenuPosition("column", "start");
    expect(beside).toMatchObject({ side: "right", align: "end" });
    expect(offset(beside, 32, 32)).toBe(19 + 6);
    expect(offset(beside, 56, 28)).toBe(7 + 6);
  });
});

describe("the workspace in its row", () => {
  const workspace = { id: "w-1", name: "Acme and everyone who works with it, in every office we have", slug: "acme", role: "owner", logo: null, color: "#0B7A5C" } as WorkspaceSummary;
  const trigger = (place: "row" | "column") =>
    renderToStaticMarkup(createElement(DropdownMenu, null, createElement(WorkspaceMenuTrigger, { place, workspace, label: `${workspace.name}: workspaces and account` })));

  it("is its square and its name, which is cut when it doesn't fit and never lost to a screen reader", () => {
    const markup = trigger("row");
    expect(markup).toContain(`aria-label="${workspace.name}: workspaces and account"`);
    expect(markup).toMatch(new RegExp(`<span data-cut=""[^>]* class="[^"]*truncate[^"]*">${workspace.name}</span>`));
    expect(markup).toContain(">A</span>");
  });

  it("is the square alone in the menu's column, with the same name", () => {
    const markup = trigger("column");
    expect(markup).toContain(`aria-label="${workspace.name}: workspaces and account"`);
    expect(markup).not.toContain("data-cut");
  });
});
