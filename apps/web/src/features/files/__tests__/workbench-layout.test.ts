import { describe, expect, it } from "vitest";
import { closeChat, DEFAULT_LAYOUT, FILE_PANEL_WIDTH, panesOf, showFile, toggleChat, toggleFile, type Layout } from "../workbench";

/*
 * The file and the chat side by side (3T06-0, 3TJ2-0): the chat in the center with the file in a
 * 500px panel at the right, or swapped; closing either gives the other the whole width.
 */

const both: Layout = { ...DEFAULT_LAYOUT };

describe("the workbench's panes", () => {
  it("puts the chat in the center and the file at the right by default", () => {
    expect(panesOf(both, "center", true)).toEqual(["chat", "file"]);
    expect(FILE_PANEL_WIDTH).toBe(500);
  });

  it("puts the file at the left and the chat at the right when swapped", () => {
    expect(panesOf(both, "right", true)).toEqual(["file", "chat"]);
  });

  it("shows the chat alone with no file open, whichever side it sits on", () => {
    expect(panesOf(both, "center", false)).toEqual(["chat"]);
    expect(panesOf({ ...both, maximized: true }, "right", false)).toEqual(["chat"]);
  });

  it("gives the file the whole width when the chat is closed", () => {
    const closed = closeChat(both);
    expect(closed).toMatchObject({ maximized: true, fileHidden: false });
    expect(panesOf(closed, "center", true)).toEqual(["file"]);
    expect(panesOf(closed, "right", true)).toEqual(["file"]);
    // Closing the chat while the file panel was hidden still leaves something on screen: the file.
    expect(panesOf(closeChat({ ...both, fileHidden: true }), "center", true)).toEqual(["file"]);
  });

  it("gives the chat the whole width when the file panel is hidden", () => {
    expect(panesOf(toggleFile(both), "center", true)).toEqual(["chat"]);
  });

  it("never hides both: the chat's and the file's buttons hide each other's last panel", () => {
    const fileAlone = toggleChat(both);
    expect(panesOf(fileAlone, "center", true)).toEqual(["file"]);
    expect(panesOf(toggleFile(fileAlone), "center", true)).toEqual(["chat"]);
    expect(panesOf(toggleChat(toggleFile(both)), "center", true)).toEqual(["file"]);
  });

  it("shows a file opened from a chat in its panel, even while the chat was alone", () => {
    const chatAlone = toggleFile(both);
    expect(panesOf(showFile(chatAlone), "center", true)).toEqual(["chat", "file"]);
    expect(showFile(both)).toBe(both);
    // The file alone stays alone: opening another file changes nothing there.
    expect(panesOf(showFile(closeChat(both)), "center", true)).toEqual(["file"]);
  });
});
