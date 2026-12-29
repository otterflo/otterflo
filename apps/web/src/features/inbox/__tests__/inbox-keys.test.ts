import { describe, expect, it, vi } from "vitest";
import { isControl, isFree, pressedOn } from "../inbox-keys";

const dialog = vi.hoisted(() => ({ open: false }));
vi.mock("@/features/chats/beside/keys", () => ({ dialogIsOpen: () => dialog.open }));
vi.mock("@otterflo/ui/lib/shortcuts", () => ({ isEditableTarget: (target: { field?: boolean } | null) => Boolean(target?.field) }));

/** An element that sits in these, by the selectors that find it. */
const inside = (...places: string[]) =>
  ({
    closest: (selector: string) => (selector.split(",").some((one) => places.includes(one.trim())) ? {} : null),
  }) as unknown as Element;
const body = {} as Element;
vi.stubGlobal("document", { body, documentElement: {} });

const page = { contains: (target: unknown) => target === onPage } as unknown as Element;
const onPage = inside();

describe("where a key was pressed in the Inbox", () => {
  it("is the page with nothing focused, and on it", () => {
    expect([pressedOn(null, page), pressedOn(body, page), pressedOn(onPage, page)]).toEqual(["page", "page", "page"]);
    // The page hasn't come yet.
    expect(pressedOn(body, null)).toBe("page");
  });

  it("is beside it in the side panel and the left menu, where only J and K move", () => {
    expect(pressedOn(inside(), page)).toBe("beside");
  });

  it("is nowhere of its own in the chat, a menu, a dialog or a field: those keys are theirs", () => {
    for (const place of ["[data-pane]", "[role=menu]", "[role=listbox]", "[role=dialog]"]) expect(pressedOn(inside(place), page)).toBeNull();
    // A field of the open item's own card, on its page.
    const field = Object.assign(inside(), { field: true });
    expect(pressedOn(field, { contains: () => true } as unknown as Element)).toBeNull();
    dialog.open = true;
    expect([pressedOn(body, page), pressedOn(onPage, page)]).toEqual([null, null]);
    dialog.open = false;
  });

  it("leaves ↵ and the arrows to a button, a link or a tab under them", () => {
    expect([isControl(inside("button")), isControl(inside("[role=tab]")), isControl(inside("a")), isControl(inside()), isControl(null)]).toEqual([true, true, true, false, false]);
  });

  it("the page takes the cursor only from nothing, or from the menu that led here", () => {
    expect([isFree(null), isFree(body), isFree(inside("nav"))]).toEqual([true, true, true]);
    // Someone writes to an agent, or reads the list with the arrow keys.
    expect([isFree(inside("[data-pane]")), isFree(inside())]).toEqual([false, false]);
  });
});
