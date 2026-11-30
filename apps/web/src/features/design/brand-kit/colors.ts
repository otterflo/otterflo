import type { BrandColor, BrandColorRole, BrandKit } from "@otterflo/design";

/*
 * Colors for the brand kit: reading a CSS color as `#RRGGBB`, naming one ("Indigo 500"), and
 * making a `tokens.json` from onboarding's `colors.md` when a kit has none (contracts/design.md,
 * "When tokens.json is missing": the first color is the primary).
 */

const NAMED: Record<string, string> = {
  white: "#FFFFFF",
  black: "#000000",
};

const hex2 = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

function channel(part: string): number | null {
  const value = part.trim();
  if (/^-?\d*\.?\d+%$/.test(value)) return (Number.parseFloat(value) / 100) * 255;
  if (/^-?\d*\.?\d+$/.test(value)) return Number.parseFloat(value);
  return null;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const toRgb = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [toRgb(hue + 1 / 3) * 255, toRgb(hue) * 255, toRgb(hue - 1 / 3) * 255];
}

/** A CSS color as `#RRGGBB` (alpha dropped): hex, `rgb()`, `hsl()`, white or black. Null otherwise. */
export function normalizeColor(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (NAMED[text]) return NAMED[text];
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) return `#${[...hex.slice(0, 3)].map((digit) => digit + digit).join("")}`.toUpperCase();
    if (hex.length === 6 || hex.length === 8) return `#${hex.slice(0, 6)}`.toUpperCase();
    return null;
  }
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(text);
  if (!fn) return null;
  const parts = (fn[2] ?? "").split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  if (fn[1]!.startsWith("rgb")) {
    const [r, g, b] = parts.slice(0, 3).map(channel);
    if (r === null || g === null || b === null || r === undefined || g === undefined || b === undefined) return null;
    return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  }
  const h = Number.parseFloat(parts[0]!);
  const s = Number.parseFloat(parts[1]!) / 100;
  const l = Number.parseFloat(parts[2]!) / 100;
  if ([h, s, l].some((part) => Number.isNaN(part))) return null;
  const [r, g, b] = hslToRgb(h, s, l);
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** Every color written in a CSS value, as it is written: `#4338ca`, `rgb(…)`, `hsl(…)`. */
export function colorsIn(value: string): string[] {
  return value.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi) ?? [];
}

/** Hue (0–360), saturation and lightness (0–1) of `#RRGGBB`. */
export function hsl(hex: string): { h: number; s: number; l: number } {
  const value = normalizeColor(hex) ?? "#000000";
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16) / 255) as [number, number, number];
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const l = (most + least) / 2;
  if (most === least) return { h: 0, s: 0, l };
  const d = most - least;
  const s = l > 0.5 ? d / (2 - most - least) : d / (most + least);
  let h: number;
  if (most === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (most === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s, l };
}

const HUES: Array<[number, string]> = [
  [15, "Red"],
  [40, "Orange"],
  [65, "Yellow"],
  [165, "Green"],
  [195, "Teal"],
  [235, "Blue"],
  [260, "Indigo"],
  [290, "Purple"],
  [345, "Pink"],
  [360, "Red"],
];

/** A readable name for a color: "Indigo 500", "Green 300", "White", "Gray 400". */
export function colorName(value: string): string {
  const { h, s, l } = hsl(value);
  if (l >= 0.97) return "White";
  if (l <= 0.04) return "Black";
  const shade = l >= 0.95 ? 50 : l >= 0.9 ? 100 : l >= 0.8 ? 200 : l >= 0.7 ? 300 : l >= 0.6 ? 400 : l >= 0.5 ? 500 : l >= 0.4 ? 600 : l >= 0.3 ? 700 : l >= 0.2 ? 800 : 900;
  if (s < 0.12) return `Gray ${shade}`;
  const hue = HUES.find(([until]) => h < until)?.[1] ?? "Red";
  return `${hue} ${shade}`;
}

/** An id for a name: 1–40 characters of `[a-z0-9-]` ("Indigo 500" → "indigo-500"). */
export function tokenId(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "color"
  );
}

/** What onboarding's `colors.md` holds: the company's name from its heading, and the colors in order. */
export function parseColorsMd(text: string): { name: string | null; colors: string[] } {
  const heading = /^\s*#\s+(.+?)\s*$/m.exec(text)?.[1] ?? null;
  const name = heading ? heading.replace(/\s+colou?rs$/i, "").trim() || null : null;
  const colors: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) continue;
    for (const written of colorsIn(line)) {
      const color = normalizeColor(written);
      if (color && !colors.includes(color)) colors.push(color);
    }
  }
  return { name, colors };
}

/**
 * A `tokens.json` for a kit that has only `colors.md`: the first color is the primary, the
 * next strong one the accent, a near-black the text and a near-white the background. A kit
 * without a text or background color gets Ink and White, so templates read well. No fonts or
 * radii: the person adds those.
 */
export function tokensFromColors(colorsMd: string, options: { name: string; logos?: readonly string[] }): BrandKit {
  const parsed = parseColorsMd(colorsMd);
  const used = new Set<string>();
  const colors: BrandColor[] = [];
  const add = (value: string, role?: BrandColorRole, name = colorName(value)) => {
    let id = tokenId(name);
    for (let n = 2; used.has(id); n++) id = `${tokenId(name).slice(0, 36)}-${n}`;
    used.add(id);
    colors.push({ id, name, value, ...(role ? { role } : {}) });
  };
  const roles = new Set<BrandColorRole>();
  parsed.colors.forEach((value, index) => {
    const { s, l } = hsl(value);
    let role: BrandColorRole | undefined;
    if (index === 0) role = "primary";
    else if (!roles.has("text") && l <= 0.2) role = "text";
    else if (!roles.has("background") && l >= 0.94) role = "background";
    else if (!roles.has("accent") && s >= 0.25 && l > 0.2 && l < 0.9) role = "accent";
    if (role) roles.add(role);
    add(value, role);
  });
  if (!roles.has("text")) add("#14142B", "text", "Ink");
  if (!roles.has("background")) add("#FFFFFF", "background", "White");
  return {
    format: 1,
    name: parsed.name ?? options.name,
    colors,
    fonts: [],
    radii: [],
    logos: [...(options.logos ?? [])],
  };
}

/** `tokens.json` as the kit folder keeps it: two-space JSON with a final newline. */
export function tokensJson(kit: BrandKit): string {
  return `${JSON.stringify(kit, null, 2)}\n`;
}
