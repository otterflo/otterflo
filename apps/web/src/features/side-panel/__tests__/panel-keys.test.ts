import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamBox, TeamBoxHead, TeamBoxRow } from "@otterflo/ui/components/team-box";
import { drawTree } from "@/features/files/__tests__/tree-fixture";
import type { Chat } from "@/lib/api/types";
import { keyOn, smallDom, type SmallElement } from "@/test/small-dom";
import { NewRow } from "../activity-side-panel";
import { ChatRow } from "../chat-row";
import { moveAmongRows, openWithArrows, pressTreeRow } from "../panel-keys";

/*
 * The arrow keys go through a whole side panel: a chat, the folders and files of every team folder's
 * box, then Private. On Home's own rows, as they are drawn.
 */

vi.stubGlobal(
  "Node",
  class {
    static DOCUMENT_POSITION_PRECEDING = 2;
  },
);

const TITLE = "What we ship in January";
const chat = { id: "c-1", title: TITLE, updatedAt: "2026-12-26T09:00:00.000Z", activeRun: null } as unknown as Chat;
const markup = [
  renderToStaticMarkup(createElement(NewRow, { label: "New", "aria-haspopup": "menu" })),
  // A section's name: a button, and no row.
  "<h3><button>Chats</button></h3>",
  renderToStaticMarkup(createElement(ChatRow, { chat, onOpen: () => undefined, href: "/w/acme/chats/c-1" })),
  "<h3><button>Team Folders</button></h3>",
  drawTree("teams"),
  "<h3><button>Private</button></h3>",
  drawTree("private"),
].join("");

let panel: SmallElement;
beforeEach(() => {
  panel = smallDom(markup);
});

const tree = (name: string) => panel.querySelector(`[role=tree][aria-label="${name}"]`)!;
const nameOf = (row: SmallElement) => (row.querySelector("[data-slot=tree-label]") ?? row.querySelector("[data-cut]"))?.textContent ?? "";
const rows = () => panel.inside.filter((each) => each.matches("[data-new-row], [data-slot=row-control], [role=treeitem][tabindex]"));
const row = (name: string) => rows().find((each) => nameOf(each) === name)!;
const focused = () => rows().filter((each) => each.focused > 0).map(nameOf);

type Keys = Parameters<typeof moveAmongRows>[0];
/** A key on `from`: the tree it is in hears it first, then the panel around everything, as the page does it. */
function press(key: string, from: SmallElement, held?: Parameters<typeof keyOn>[3]): { by: string | null; to: string[] } {
  let by: string | null = null;
  for (const listener of [from.closest("[role=tree]"), panel]) {
    if (!listener || by) continue;
    if (moveAmongRows(keyOn(listener, from, key, held) as unknown as Keys)) by = listener.getAttribute("aria-label") ?? "panel";
  }
  const to = focused();
  for (const each of rows()) each.focused = 0;
  return { by, to };
}

describe("the arrow keys in a side panel", () => {
  it("go from one team folder's box into the next, through the Plugins row, a database and a repository", () => {
    expect(press("ArrowDown", row("General"))).toEqual({ by: "Team Folders", to: ["MEMORY.md"] });
    // The end of General's box, then the head of the one after it.
    const [plugins] = rows().filter((each) => nameOf(each) === "Plugins");
    expect(press("ArrowDown", plugins!)).toEqual({ by: "Team Folders", to: ["Marketing"] });
    expect(press("ArrowUp", row("Marketing"))).toEqual({ by: "Team Folders", to: ["Plugins"] });
    expect(press("ArrowDown", row("Engineering"))).toEqual({ by: "Team Folders", to: ["Orders"] });
    const { by, to } = press("ArrowDown", row("Orders"));
    expect(by).toBe("Team Folders");
    // The repository, with its branch after its name.
    expect(to).toEqual([expect.stringMatching(/^web/)]);
  });

  it("pass the labels over projects and over the rest by", () => {
    expect(press("ArrowDown", row("Marketing")).to).toEqual(["Spring launch"]);
  });

  it("go on into Private after the last row of the last box, and back", () => {
    const last = rows().filter((each) => nameOf(each) === "Plugins").at(-1)!;
    expect(press("ArrowDown", last)).toEqual({ by: "panel", to: ["From chats"] });
    expect(press("ArrowUp", row("From chats"))).toEqual({ by: "panel", to: ["Plugins"] });
    expect(press("ArrowDown", row("Notes.md"))).toEqual({ by: null, to: [] });
  });

  it("go from the chats into the folders and back, over a section's name", () => {
    expect(press("ArrowDown", row(TITLE))).toEqual({ by: "panel", to: ["General"] });
    expect(press("ArrowUp", row("General"))).toEqual({ by: "panel", to: [TITLE] });
    const name = panel.querySelectorAll("button").find((each) => each.textContent === "Team Folders")!;
    expect(press("ArrowDown", name).to).toEqual(["General"]);
    expect(press("ArrowUp", name).to).toEqual([TITLE]);
  });

  it("take Home and End to the ends of the list one is in", () => {
    expect(press("Home", row("Campaigns"))).toEqual({ by: "Team Folders", to: ["General"] });
    expect(press("End", row("From chats"))).toEqual({ by: "Private", to: ["Notes.md"] });
    expect(press("End", row(TITLE))).toEqual({ by: "panel", to: ["Notes.md"] });
  });

  it("leave a menu's button, a field and a held key alone", () => {
    expect(press("ArrowDown", row("New"))).toEqual({ by: null, to: [] });
    expect(press("ArrowDown", row("General"), { altKey: true })).toEqual({ by: null, to: [] });
    const field = smallDom('<div role="tree"><div role="treeitem" tabindex="0"><input></div><div role="treeitem" tabindex="-1">Next</div></div>');
    expect(moveAmongRows(keyOn(field, field.querySelector("input")!, "ArrowDown") as unknown as Keys)).toBe(false);
  });

  it("leave a key alone that someone else took, and one from a menu that isn't in the panel", () => {
    const taken = keyOn(panel, row("General"), "ArrowDown");
    taken.preventDefault();
    expect(moveAmongRows(taken as unknown as Keys)).toBe(false);
    expect(moveAmongRows(keyOn(panel, smallDom("<div></div>"), "ArrowDown") as unknown as Keys)).toBe(false);
  });
});

describe("the keys of a row that keeps its own state", () => {
  const own = () =>
    smallDom(
      [
        '<div role="treeitem" tabindex="0" aria-level="1" aria-expanded="true">From chats<span data-slot="tree-chevron"></span></div>',
        '<div role="treeitem" tabindex="-1" aria-level="2" aria-expanded="false">Weekly report<span data-slot="tree-chevron"></span></div>',
        '<div role="treeitem" tabindex="-1" aria-level="2">brief.pdf</div>',
      ].join(""),
    );
  const on = (list: SmallElement, index: number, key: string) => {
    const target = list.querySelectorAll("[role=treeitem]")[index]!;
    const handled = pressTreeRow(keyOn(list, target, key) as unknown as Keys);
    return { handled, target };
  };

  it("↵ and Space do what a click does", () => {
    for (const key of ["Enter", " "]) {
      const { handled, target } = on(own(), 2, key);
      expect([handled, target.clicked]).toEqual([true, 1]);
    }
  });

  it("→ opens it, then goes into it; ← closes it, or goes to what holds it", () => {
    const list = own();
    const chevron = (index: number) => list.querySelectorAll("[data-slot=tree-chevron]")[index]!;
    on(list, 1, "ArrowRight");
    expect(chevron(1).clicked).toBe(1);
    on(list, 0, "ArrowRight");
    expect(list.querySelectorAll("[role=treeitem]")[1]!.focused).toBe(1);
    on(list, 0, "ArrowLeft");
    expect(chevron(0).clicked).toBe(1);
    on(list, 2, "ArrowLeft");
    expect(list.querySelectorAll("[role=treeitem]")[0]!.focused).toBe(1);
  });

  it("does nothing twice: a row that opens a card by itself took the key already", () => {
    const list = own();
    const target = list.querySelectorAll("[role=treeitem]")[2]!;
    const event = keyOn(list, target, "Enter");
    event.preventDefault();
    expect(pressTreeRow(event as unknown as Keys)).toBe(false);
    expect(target.clicked).toBe(0);
  });
});

describe("the arrow keys of a folder that is a link", () => {
  const box = smallDom(
    renderToStaticMarkup(
      createElement(
        TeamBox,
        { vars: {} },
        createElement(TeamBoxHead, { icon: null, name: "Sales", open: true, onToggle: () => undefined, render: createElement("a", { href: "/sales" }), menu: createElement("button", null, "More") }),
        createElement(TeamBoxRow, { label: "January release", render: createElement("a", { href: "/january" }) }),
      ),
    ),
  );
  const [head, inside] = box.querySelectorAll("[data-slot=row-control]");
  const on = (from: SmallElement, key: string, open: boolean) => {
    const toggle = vi.fn();
    head!.focused = 0;
    const event = keyOn(box, from, key);
    const handled = openWithArrows(event as unknown as Keys, open, toggle);
    return { handled, toggled: toggle.mock.calls.length, back: head!.focused };
  };

  it("→ opens it and ← closes it, and neither does anything when it is so already", () => {
    expect(on(head!, "ArrowRight", false)).toEqual({ handled: true, toggled: 1, back: 0 });
    expect(on(head!, "ArrowLeft", true)).toEqual({ handled: true, toggled: 1, back: 0 });
    expect(on(head!, "ArrowRight", true)).toEqual({ handled: false, toggled: 0, back: 0 });
    expect(on(head!, "ArrowLeft", false)).toEqual({ handled: false, toggled: 0, back: 0 });
  });

  it("← in it goes back to its own row, and closes nothing", () => {
    expect(on(inside!, "ArrowLeft", true)).toEqual({ handled: true, toggled: 0, back: 1 });
    expect(on(inside!, "ArrowRight", true)).toEqual({ handled: false, toggled: 0, back: 0 });
  });

  it("leaves a key alone that a row in it took, and one from a menu that isn't in it", () => {
    const taken = keyOn(box, inside!, "ArrowLeft");
    taken.preventDefault();
    expect(openWithArrows(taken as unknown as Keys, true, () => undefined)).toBe(false);
    expect(openWithArrows(keyOn(box, smallDom("<div></div>"), "ArrowLeft") as unknown as Keys, true, () => undefined)).toBe(false);
  });
});
