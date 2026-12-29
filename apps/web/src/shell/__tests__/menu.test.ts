import { describe, expect, it } from "vitest";
import { isPlainClick, markedInMenu, MENU_APPS, menuClick } from "../menu";

const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

describe("a click on a section in the left menu", () => {
  it("opens it, or on the open one hides and shows its side panel", () => {
    expect(menuClick({ open: false, sidePanel: true, awayFromHome: false })).toBe("link");
    expect(menuClick({ open: true, sidePanel: true, awayFromHome: false })).toBe("panel");
    expect(menuClick({ open: true, sidePanel: false, awayFromHome: false })).toBe("link");
  });

  it("goes to Home's own page first while Home shows a file or a chat", () => {
    expect(menuClick({ open: true, sidePanel: true, awayFromHome: true })).toBe("home");
    // Coming from another section, Home opens what was last open there.
    expect(menuClick({ open: false, sidePanel: true, awayFromHome: true })).toBe("link");
  });

  it("is a plain one without a key held, with the first button", () => {
    expect(isPlainClick(event)).toBe(true);
    for (const other of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      expect(isPlainClick({ ...event, ...other })).toBe(false);
    }
  });
});

describe("what the left menu marks", () => {
  it("is the open section, or Apps for one the person took out", () => {
    expect(markedInMenu("tasks", [])).toBe("tasks");
    expect(markedInMenu("tasks", ["design"])).toBe("tasks");
    for (const id of MENU_APPS) expect(markedInMenu(id, MENU_APPS)).toBe("apps");
    expect(markedInMenu("settings", MENU_APPS)).toBe("settings");
    expect(markedInMenu(null, MENU_APPS)).toBeNull();
  });
});
