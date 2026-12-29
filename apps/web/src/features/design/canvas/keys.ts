import type { DesignTool } from "../extensions";

/*
 * The canvas's keys (W105). One table, read by the design view while the canvas or its panels
 * have focus. Keys typed into a field (renaming a layer, editing text, the inspector's numbers)
 * never reach it: the view checks the target first.
 */

export type DesignKeyAction =
  | { type: "tool"; tool: DesignTool }
  | { type: "zoom-in" }
  | { type: "zoom-out" }
  | { type: "zoom-fit" }
  | { type: "zoom-100" }
  | { type: "zoom-selection" }
  | { type: "nudge"; key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"; big: boolean }
  | { type: "delete" }
  | { type: "duplicate" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "escape" }
  | { type: "enter" }
  | { type: "select-all" }
  | { type: "html" }
  | { type: "by-hand" }
  | { type: "ask" }
  | { type: "auto-layout" };

/** The parts of a KeyboardEvent the table reads. */
export interface KeyInput {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const TOOLS: Record<string, DesignTool> = { v: "move", f: "frame", t: "text", r: "rectangle", c: "comment" };

/**
 * The action for a key, or null. `mac` says which key is "mod" (⌘ on Mac, Ctrl elsewhere).
 * ⌘↵ and ⌘⌫ send and answer questions in the rest of the app, so they do nothing here.
 */
export function designKeyAction(input: KeyInput, mac: boolean): DesignKeyAction | null {
  const mod = mac ? input.metaKey : input.ctrlKey;
  const other = mac ? input.ctrlKey : input.metaKey;
  if (other) return null;
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  // Shift changes "1" to "!" and "=" to "+" on most layouts: read the physical key too.
  const digit = input.code?.startsWith("Digit") ? input.code.slice(5) : null;

  if (mod) {
    if (input.altKey) return null;
    if (key === "z") return input.shiftKey ? { type: "redo" } : { type: "undo" };
    if (key === "y" && !mac) return { type: "redo" };
    if (key === "d" && !input.shiftKey) return { type: "duplicate" };
    if (key === "a" && !input.shiftKey) return { type: "select-all" };
    if (key === "k" && input.shiftKey) return { type: "tool", tool: "image" };
    if (key === "m" && input.shiftKey) return { type: "html" };
    if (key === "=" || key === "+" || input.code === "Equal" || input.code === "NumpadAdd") return { type: "zoom-in" };
    if (key === "-" || key === "_" || input.code === "Minus" || input.code === "NumpadSubtract") return { type: "zoom-out" };
    if ((key === "0" || digit === "0") && !input.shiftKey) return { type: "zoom-100" };
    return null;
  }
  if (input.altKey) return null;
  if (input.shiftKey) {
    if (digit === "1" || key === "!") return { type: "zoom-fit" };
    if (digit === "2" || key === "@") return { type: "zoom-selection" };
    if (digit === "0" || key === ")") return { type: "zoom-100" };
    if (key === "a") return { type: "auto-layout" };
  }
  switch (key) {
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
      return { type: "nudge", key, big: input.shiftKey };
    case "Delete":
    case "Backspace":
      return input.shiftKey ? null : { type: "delete" };
    case "Escape":
      return { type: "escape" };
    case "Enter":
      return input.shiftKey ? null : { type: "enter" };
  }
  if (input.shiftKey) return null;
  if (key === "e") return { type: "by-hand" };
  if (key === "/") return { type: "ask" };
  return TOOLS[key] ? { type: "tool", tool: TOOLS[key] } : null;
}

/**
 * What a key does in a text that is edited where it stands, or null: the browser does what it always does.
 * Esc and ⌘↵ leave the text. In a drawn button the browser would press it instead of writing a space or a
 * new line, so they are written for it.
 */
export function textKey(input: Pick<KeyInput, "key" | "metaKey" | "ctrlKey">, inButton: boolean): { type: "leave" } | { type: "write"; text: string } | null {
  if (input.key === "Escape" || (input.key === "Enter" && (input.metaKey || input.ctrlKey))) return { type: "leave" };
  if (inButton && input.key === " ") return { type: "write", text: " " };
  if (inButton && input.key === "Enter") return { type: "write", text: "\n" };
  return null;
}

/** Whether a key went to something that takes typing, where the canvas's keys must not act. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== "function") return false;
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  return Boolean(element.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='menu'], [role='listbox'], [role='dialog']"));
}
