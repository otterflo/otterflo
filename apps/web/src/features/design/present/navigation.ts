/*
 * Present (⌥P, contracts/design.md "Screenshots and export"): one artboard at a time, full
 * screen, in the Artboards panel's order. Arrows, Space and Page keys step; Home and End jump;
 * Esc leaves.
 */

export type PresentKey = "next" | "previous" | "first" | "last" | "close";

/** What a key does while presenting, or null for keys it leaves alone. */
export function presentKey(key: string, shiftKey = false): PresentKey | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case "Enter":
      return "next";
    case " ":
    case "Spacebar":
      return shiftKey ? "previous" : "next";
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
    case "Backspace":
      return "previous";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "Escape":
      return "close";
    default:
      return null;
  }
}

/** The artboard shown after a step: it stops at the first and the last. */
export function stepIndex(current: number, count: number, step: Exclude<PresentKey, "close">): number {
  if (count <= 0) return 0;
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  switch (step) {
    case "next":
      return clamp(current + 1);
    case "previous":
      return clamp(current - 1);
    case "first":
      return 0;
    case "last":
      return count - 1;
  }
}

/** The scale that fits an artboard in the screen with `margin` px around it. Never above 1 unless it must grow to fill. */
export function fitScale(artboard: { width: number; height: number }, screen: { width: number; height: number }, margin = 0): number {
  if (artboard.width <= 0 || artboard.height <= 0) return 1;
  const width = Math.max(1, screen.width - margin * 2);
  const height = Math.max(1, screen.height - margin * 2);
  return Math.min(width / artboard.width, height / artboard.height);
}

/** Where Present starts: the selected artboard, else the first. */
export function startIndex(order: readonly string[], selected: string | null): number {
  const at = selected ? order.indexOf(selected) : -1;
  return at >= 0 ? at : 0;
}
