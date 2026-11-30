/*
 * What the design card on a design request's task page draws of each artboard (W109): its size,
 * its place on the canvas and its background, read from the artboard file's root tag alone.
 */

export interface ArtboardSummary {
  name: string | null;
  width: number;
  height: number;
  x: number;
  y: number;
  /** A plain CSS color for the thumbnail, or null (brand variables, gradients and images). */
  background: string | null;
}

const ROOT = /<div\b([^>]*\bdata-artboard\b[^>]*)>/i;
const PLAIN_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\)|[a-z]+)$/i;

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? (match[2] ?? match[3] ?? "").replace(/&quot;/g, '"').replace(/&amp;/g, "&") : null;
}

function declarations(style: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    result.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim());
  }
  return result;
}

const px = (value: string | undefined) => {
  const match = value ? /^(\d+(?:\.\d+)?)px$/i.exec(value.trim()) : null;
  return match ? Number(match[1]) : null;
};

/** The artboard's root: null when the file has none, or no size to draw. */
export function artboardSummary(html: string): ArtboardSummary | null {
  const match = ROOT.exec(html);
  if (!match) return null;
  const tag = match[1]!;
  const styles = declarations(attribute(tag, "style") ?? "");
  const width = px(styles.get("width"));
  // `height: auto` hugs its content: draw it square until it's measured.
  const height = px(styles.get("height")) ?? width;
  if (!width || !height) return null;
  const color = styles.get("background-color") ?? styles.get("background") ?? "";
  const whole = (value: string | null) => (value && /^-?\d+$/.test(value) ? Number(value) : 0);
  return {
    name: attribute(tag, "data-name"),
    width,
    height,
    x: whole(attribute(tag, "data-x")),
    y: whole(attribute(tag, "data-y")),
    background: PLAIN_COLOR.test(color) && !/^(transparent|none|inherit|initial|unset|currentcolor)$/i.test(color) ? color : null,
  };
}

/** The canvas's reading order: top to bottom, then left to right. */
export function canvasOrder<T extends { x: number; y: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
}
