/*
 * People's colors in the live view (contracts/live.md, "Colors"; Paper notes "Live view"). The
 * server hands each person present in the workspace an index from 0 to 7, so every client shows
 * the same color for them on every file; this is the palette the index picks from, in order. All
 * pass 4.5:1 with white text, and none is orange, red, green, amber, indigo or a team color.
 * Agents always take the main color, never one of these. Drawn on the app's own surfaces, a
 * person's color goes through `pageInk` (lib/page-ink.ts), so it reads in dark too.
 */

export const PERSON_COLORS = [
  { name: "Cocoa", hex: "#6F4E37" },
  { name: "Teal", hex: "#0F766E" },
  { name: "Plum", hex: "#86198F" },
  { name: "Olive", hex: "#3F6212" },
  { name: "Sky", hex: "#075985" },
  { name: "Berry", hex: "#9D174D" },
  { name: "Navy", hex: "#1E3A8A" },
  { name: "Cyan", hex: "#0E7490" },
] as const;

/** The ring round an agent's face and the frame while you follow one: the main color (docs/design.md, "Agents"). */
export const AGENT_COLOR = "var(--agent)";

/** The hex for a server color index. Past 8 people present, indexes repeat. */
export function personColor(index: number | null | undefined): string {
  const count = PERSON_COLORS.length;
  const safe = typeof index === "number" && Number.isFinite(index) ? ((Math.floor(index) % count) + count) % count : 0;
  return PERSON_COLORS[safe]!.hex;
}

/** A color with an alpha, such as a selection at 20% of the person's color. */
export function withAlpha(color: string, alpha: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(Math.min(1, Math.max(0, alpha)) * 100)}%, transparent)`;
}

/** One or two letters for a face: "Sam Taylor" → "S". */
export function initialOf(name: string): string {
  const first = name.trim().charAt(0);
  return first ? first.toUpperCase() : "?";
}
