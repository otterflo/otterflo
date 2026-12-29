import { describe, expect, it } from "vitest";
import { designKeyAction, textKey, type KeyInput } from "../keys";

const key = (value: string, modifiers: Partial<KeyInput> = {}): KeyInput => ({
  key: value,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("the canvas's keys on a Mac", () => {
  it("picks tools with single letters", () => {
    expect(designKeyAction(key("v"), true)).toEqual({ type: "tool", tool: "move" });
    expect(designKeyAction(key("F"), true)).toEqual({ type: "tool", tool: "frame" });
    expect(designKeyAction(key("t"), true)).toEqual({ type: "tool", tool: "text" });
    expect(designKeyAction(key("r"), true)).toEqual({ type: "tool", tool: "rectangle" });
    expect(designKeyAction(key("c"), true)).toEqual({ type: "tool", tool: "comment" });
    expect(designKeyAction(key("k", { metaKey: true, shiftKey: true }), true)).toEqual({ type: "tool", tool: "image" });
  });

  it("zooms with ⌘+, ⌘−, ⇧1, ⇧2 and ⇧0", () => {
    expect(designKeyAction(key("=", { metaKey: true }), true)).toEqual({ type: "zoom-in" });
    expect(designKeyAction(key("+", { metaKey: true, shiftKey: true, code: "Equal" }), true)).toEqual({ type: "zoom-in" });
    expect(designKeyAction(key("-", { metaKey: true }), true)).toEqual({ type: "zoom-out" });
    expect(designKeyAction(key("!", { shiftKey: true, code: "Digit1" }), true)).toEqual({ type: "zoom-fit" });
    expect(designKeyAction(key("@", { shiftKey: true, code: "Digit2" }), true)).toEqual({ type: "zoom-selection" });
    expect(designKeyAction(key(")", { shiftKey: true, code: "Digit0" }), true)).toEqual({ type: "zoom-100" });
  });

  it("nudges with the arrows, 10 px with Shift", () => {
    expect(designKeyAction(key("ArrowUp"), true)).toEqual({ type: "nudge", key: "ArrowUp", big: false });
    expect(designKeyAction(key("ArrowLeft", { shiftKey: true }), true)).toEqual({ type: "nudge", key: "ArrowLeft", big: true });
  });

  it("deletes, duplicates, undoes and redoes", () => {
    expect(designKeyAction(key("Backspace"), true)).toEqual({ type: "delete" });
    expect(designKeyAction(key("Delete"), true)).toEqual({ type: "delete" });
    expect(designKeyAction(key("d", { metaKey: true }), true)).toEqual({ type: "duplicate" });
    expect(designKeyAction(key("z", { metaKey: true }), true)).toEqual({ type: "undo" });
    expect(designKeyAction(key("Z", { metaKey: true, shiftKey: true }), true)).toEqual({ type: "redo" });
  });

  it("opens the HTML view with ⇧⌘M and toggles auto layout with ⇧A", () => {
    expect(designKeyAction(key("M", { metaKey: true, shiftKey: true }), true)).toEqual({ type: "html" });
    expect(designKeyAction(key("A", { shiftKey: true }), true)).toEqual({ type: "auto-layout" });
  });

  it("shows and hides the tools with E", () => {
    expect(designKeyAction(key("e"), true)).toEqual({ type: "by-hand" });
    expect(designKeyAction(key("/"), true)).toEqual({ type: "ask" });
    expect(designKeyAction(key("E"), true)).toEqual({ type: "by-hand" });
    expect(designKeyAction(key("E", { shiftKey: true }), true)).toBeNull();
    expect(designKeyAction(key("e", { metaKey: true, shiftKey: true }), true)).toBeNull();
  });

  it("leaves ⌘↵ and ⌘⌫ alone, which send and answer elsewhere", () => {
    expect(designKeyAction(key("Enter", { metaKey: true }), true)).toBeNull();
    expect(designKeyAction(key("Backspace", { metaKey: true }), true)).toBeNull();
  });

  it("ignores Ctrl on a Mac and keys it doesn't know", () => {
    expect(designKeyAction(key("z", { ctrlKey: true }), true)).toBeNull();
    expect(designKeyAction(key("q"), true)).toBeNull();
    expect(designKeyAction(key("v", { altKey: true }), true)).toBeNull();
  });
});

describe("the canvas's keys elsewhere", () => {
  it("uses Ctrl as the command key, and Ctrl Y redoes", () => {
    expect(designKeyAction(key("z", { ctrlKey: true }), false)).toEqual({ type: "undo" });
    expect(designKeyAction(key("y", { ctrlKey: true }), false)).toEqual({ type: "redo" });
    expect(designKeyAction(key("z", { metaKey: true }), false)).toBeNull();
  });
});

describe("the keys in a text edited where it stands", () => {
  it("leaves it with Esc and ⌘↵, and keeps ↵ for a new line", () => {
    expect(textKey(key("Escape"), false)).toEqual({ type: "leave" });
    expect(textKey(key("Enter", { metaKey: true }), false)).toEqual({ type: "leave" });
    expect(textKey(key("Enter", { ctrlKey: true }), true)).toEqual({ type: "leave" });
    expect(textKey(key("Enter"), false)).toBeNull();
    expect(textKey(key(" "), false)).toBeNull();
  });

  it("writes the space and the new line that a drawn button would take as a press", () => {
    expect(textKey(key(" "), true)).toEqual({ type: "write", text: " " });
    expect(textKey(key("Enter"), true)).toEqual({ type: "write", text: "\n" });
    expect(textKey(key("a"), true)).toBeNull();
  });
});
