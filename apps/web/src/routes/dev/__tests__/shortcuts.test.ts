import { describe, expect, it } from "vitest";
import {
  ariaKeyShortcut,
  formatShortcut,
  matchesShortcut,
  parseShortcut,
  worksWhileTyping,
} from "@otterflo/ui/lib/shortcuts";

// The key map from docs/design.md, "Keyboard shortcuts on buttons".

function key(init: { key: string; code: string; meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean }) {
  return {
    key: init.key,
    code: init.code,
    metaKey: init.meta ?? false,
    ctrlKey: init.ctrl ?? false,
    altKey: init.alt ?? false,
    shiftKey: init.shift ?? false,
  };
}

describe("parseShortcut", () => {
  it("reads modifiers and the key", () => {
    expect(parseShortcut("alt+mod+enter")).toEqual({
      mod: true,
      ctrl: false,
      alt: true,
      shift: false,
      meta: false,
      key: "enter",
    });
    expect(parseShortcut("mod+.").key).toBe(".");
    expect(parseShortcut("Esc").key).toBe("escape");
  });
});

describe("formatShortcut", () => {
  it("shows Mac symbols with no plus signs", () => {
    expect(formatShortcut("mod+enter", "mac")).toBe("⌘↵");
    expect(formatShortcut("escape", "mac")).toBe("Esc");
    expect(formatShortcut("mod+backspace", "mac")).toBe("⌘⌫");
    expect(formatShortcut("alt+mod+enter", "mac")).toBe("⌥⌘↵");
    expect(formatShortcut("shift+enter", "mac")).toBe("⇧↵");
    expect(formatShortcut("mod+.", "mac")).toBe("⌘.");
    expect(formatShortcut("mod+k", "mac")).toBe("⌘K");
  });

  it("shows Ctrl and names on Windows and Linux", () => {
    expect(formatShortcut("mod+enter", "other")).toBe("Ctrl ↵");
    expect(formatShortcut("escape", "other")).toBe("Esc");
    expect(formatShortcut("mod+backspace", "other")).toBe("Ctrl ⌫");
    expect(formatShortcut("alt+mod+enter", "other")).toBe("Ctrl Alt ↵");
    expect(formatShortcut("mod+.", "other")).toBe("Ctrl .");
    expect(formatShortcut("mod+k", "other")).toBe("Ctrl K");
    expect(formatShortcut("mod", "other")).toBe("Ctrl");
  });

  it("names the keys for aria-keyshortcuts", () => {
    expect(ariaKeyShortcut("mod+enter", "mac")).toBe("Meta+Enter");
    expect(ariaKeyShortcut("alt+mod+enter", "other")).toBe("Control+Alt+Enter");
  });
});

describe("matchesShortcut", () => {
  it("maps mod to ⌘ on Mac and Ctrl elsewhere", () => {
    const metaEnter = key({ key: "Enter", code: "Enter", meta: true });
    const ctrlEnter = key({ key: "Enter", code: "Enter", ctrl: true });
    expect(matchesShortcut(metaEnter, "mod+enter", "mac")).toBe(true);
    expect(matchesShortcut(ctrlEnter, "mod+enter", "mac")).toBe(false);
    expect(matchesShortcut(ctrlEnter, "mod+enter", "other")).toBe(true);
    expect(matchesShortcut(metaEnter, "mod+enter", "other")).toBe(false);
  });

  it("needs exactly the listed modifiers", () => {
    expect(matchesShortcut(key({ key: "Enter", code: "Enter", meta: true, alt: true }), "mod+enter", "mac")).toBe(false);
    expect(matchesShortcut(key({ key: "Enter", code: "Enter", meta: true, alt: true }), "alt+mod+enter", "mac")).toBe(true);
    expect(matchesShortcut(key({ key: "Escape", code: "Escape" }), "escape", "mac")).toBe(true);
    expect(matchesShortcut(key({ key: "Enter", code: "Enter", shift: true }), "enter", "mac")).toBe(false);
  });

  it("uses the physical key when Alt or Shift changes the character", () => {
    expect(matchesShortcut(key({ key: "˚", code: "KeyK", alt: true, meta: true }), "alt+mod+k", "mac")).toBe(true);
    expect(matchesShortcut(key({ key: ">", code: "Period", shift: true, ctrl: true }), "shift+mod+.", "other")).toBe(true);
    expect(matchesShortcut(key({ key: ".", code: "Period", meta: true }), "mod+.", "mac")).toBe(true);
    expect(matchesShortcut(key({ key: "Backspace", code: "Backspace", ctrl: true }), "mod+backspace", "other")).toBe(true);
  });
});

describe("worksWhileTyping", () => {
  it("keeps plain keys for text fields", () => {
    expect(worksWhileTyping(parseShortcut("k"))).toBe(false);
    expect(worksWhileTyping(parseShortcut("backspace"))).toBe(false);
    expect(worksWhileTyping(parseShortcut("mod+k"))).toBe(true);
    expect(worksWhileTyping(parseShortcut("escape"))).toBe(true);
    expect(worksWhileTyping(parseShortcut("enter"))).toBe(true);
  });
});
