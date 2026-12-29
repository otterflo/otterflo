import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./app-at";
import { clampChatWidth, panes, roomBeside, type PanesInput } from "../panes";

/** What is on screen at a width: the side panel, the chat and the page. */
const at = (width: number, given: Partial<PanesInput> = {}) => {
  const { panel, aside, page, covered } = panes({ width, panelOpen: true, panelWidth: 270, chatWidth: 400, chat: true, page: true, ...given });
  return [panel ? "panel" : aside ? "aside" : null, page ? "both" : null, covered ? "chat over the page" : null].filter(Boolean).join(", ");
};

describe("who gets how much room", () => {
  it("shows everything from 1160 up, and down to 1080 with a narrower chat", () => {
    for (const width of [1600, 1440, 1280, 1160, 1100, 1080]) expect(at(width), String(width)).toBe("panel, both");
  });

  it("lets the side panel step aside under 1080, and shows one at a time under 750", () => {
    for (const width of [1079, 960, 800, 750]) expect(at(width), String(width)).toBe("aside, both");
    for (const width of [749, 700, 390]) expect(at(width), String(width)).toBe("aside, chat over the page");
  });

  it("has more room with the side panel hidden, and less with a wide one", () => {
    expect(at(960, { panelOpen: false })).toBe("both");
    expect(at(750, { panelOpen: false })).toBe("both");
    expect(at(749, { panelOpen: false })).toBe("chat over the page");
    expect(at(1290, { panelWidth: 480 })).toBe("panel, both");
    expect(at(1280, { panelWidth: 480 })).toBe("aside, both");
    expect(at(1440, { panelWidth: 480 })).toBe("panel, both");
  });

  it("keeps the side panel for a chat somebody dragged wide: the chat gives way first", () => {
    expect(at(1160, { chatWidth: 720 })).toBe("panel, both");
    // The page may be 360 beside a chat made wide by hand.
    expect(at(1020, { chatWidth: 720 })).toBe("panel, both");
    expect(at(1019, { chatWidth: 720 })).toBe("aside, both");
  });

  it("leaves the side panel alone without a chat, and when the chat has the whole width", () => {
    expect(panes({ width: 700, panelOpen: true, panelWidth: 270, chatWidth: 400, chat: false, page: true })).toEqual({ panel: true, aside: false, chat: false, page: true, covered: false });
    expect(panes({ width: 700, panelOpen: true, panelWidth: 270, chatWidth: 400, chat: true, page: false })).toEqual({ panel: true, aside: false, chat: true, page: false, covered: false });
    expect(panes({ width: 700, panelOpen: false, panelWidth: 270, chatWidth: 400, chat: false, page: true }).panel).toBe(false);
  });

  it("lets the side panel step aside in a window too narrow for it and one thing more", () => {
    for (const only of [{ chat: false }, { page: false }]) {
      const alone = panes({ width: 699, panelOpen: true, panelWidth: 270, chatWidth: 400, chat: true, page: true, ...only });
      expect([alone.panel, alone.aside]).toEqual([false, true]);
    }
  });

  it("keeps a dragged width between 320 and 720, in whole pixels", () => {
    expect([100, 320, 455.4, 720, 2000].map(clampChatWidth)).toEqual([320, 320, 455, 720, 720]);
  });
});

describe("whether a chat may come by itself", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("needs the whole frame: 1160, and a side panel that can stay", () => {
    const frame = { panelOpen: true, panelWidth: 270 };
    expect(roomBeside({ ...frame, width: 1160 })).toBe(true);
    expect(roomBeside({ ...frame, width: 1159 })).toBe(false);
    expect(roomBeside({ width: 1160, panelOpen: true, panelWidth: 480 })).toBe(false);
    expect(roomBeside({ width: 1160, panelOpen: false, panelWidth: 480 })).toBe(true);
  });

  it("reads the window and the side panel as the shell keeps them", () => {
    vi.stubGlobal("innerWidth", 1200);
    expect(roomBeside()).toBe(true);
    localStorage.setItem("otterflo.shell.side-panel-width", "480");
    expect(roomBeside()).toBe(false);
    localStorage.setItem("otterflo.shell.side-panel", "false");
    expect(roomBeside()).toBe(true);
  });
});
