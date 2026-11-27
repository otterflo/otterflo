// The brand kit (contracts/design.md, "The brand kit"): tokens.json, its CSS variables, and the
// checks that warn and never block.
import { cleanArtboard } from "./sanitize.js";
import type { BrandColor, BrandColorRole, BrandFont, BrandKit, BrandRadius, BrandWarning, ParsedArtboard, ParsedNode } from "./types.js";

const ROLES: readonly BrandColorRole[] = ["primary", "accent", "text", "background", "muted"];
const TOKEN_ID = /^[a-z0-9-]{1,40}$/;
/** Colors the kit may hold, safe to write into a stylesheet. */
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\([0-9.,%\s/+-]*(deg|turn|rad)?[0-9.,%\s/+-]*\))$/;
const SAFE_FAMILY = /^[\p{L}\p{N} _.-]{1,100}$/u;
/** A path inside the kit folder. */
const KIT_PATH = /^(?!\/)(?!.*(^|\/)\.\.?(\/|$))[\p{L}\p{N} ._/-]{1,512}$/u;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 100) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export const isKitPath = (path: unknown): path is string => typeof path === "string" && KIT_PATH.test(path);

function readColor(value: unknown): BrandColor | null {
  if (!isObject(value) || !TOKEN_ID.test(String(value.id)) || typeof value.value !== "string") return null;
  const color = value.value.trim();
  if (!SAFE_COLOR.test(color)) return null;
  const out: BrandColor = { id: String(value.id), name: text(value.name) || String(value.id), value: color };
  if (ROLES.includes(value.role as BrandColorRole)) out.role = value.role as BrandColorRole;
  return out;
}

function readFont(value: unknown): BrandFont | null {
  if (!isObject(value) || !TOKEN_ID.test(String(value.id))) return null;
  const family = text(value.family);
  if (!SAFE_FAMILY.test(family)) return null;
  const out: BrandFont = { id: String(value.id), name: text(value.name) || String(value.id), family };
  if (Number.isInteger(value.weight) && (value.weight as number) >= 1 && (value.weight as number) <= 1000) out.weight = value.weight as number;
  if (Array.isArray(value.sizes)) out.sizes = value.sizes.filter((size): size is number => typeof size === "number" && size > 0 && size < 10_000).slice(0, 20);
  if (Array.isArray(value.files)) out.files = value.files.filter(isKitPath).slice(0, 20);
  return out;
}

function readRadius(value: unknown): BrandRadius | null {
  if (!isObject(value) || !TOKEN_ID.test(String(value.id))) return null;
  if (typeof value.value !== "number" || !Number.isFinite(value.value) || value.value < 0 || value.value > 100_000) return null;
  return { id: String(value.id), name: text(value.name) || String(value.id), value: value.value };
}

/** Keeps the first of each id. */
function unique<T extends { id: string }>(items: Array<T | null>): T[] {
  const seen = new Set<string>();
  return items.filter((item): item is T => !!item && !seen.has(item.id) && !!seen.add(item.id));
}

/**
 * A kit's tokens.json, read forgivingly: entries that aren't valid (an id outside `[a-z0-9-]`, a
 * color that isn't a CSS color, a path outside the kit) are left out. Null when the text isn't a
 * JSON object.
 */
export function parseTokens(source: string | null | undefined): BrandKit | null {
  let raw: unknown;
  try {
    raw = source ? JSON.parse(source) : null;
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  return {
    format: 1,
    name: text(raw.name),
    colors: unique(list(raw.colors).map(readColor)),
    fonts: unique(list(raw.fonts).map(readFont)),
    radii: unique(list(raw.radii).map(readRadius)),
    logos: list(raw.logos).filter(isKitPath).slice(0, 20),
  };
}

const SERIF = /(serif|fraunces|georgia|garamond|playfair|merriweather|lora|times|baskerville|caslon|bodoni|didot|tiempos|recoleta|dm serif)/i;

/** A family with a generic fallback: `"Fraunces", serif`. */
export function fontStack(family: string): string {
  const generic = /mono/i.test(family) ? "monospace" : SERIF.test(family) && !/sans/i.test(family) ? "serif" : "sans-serif";
  return `"${family}", ${generic}`;
}

/** The color each role variable gets: the first color with that role. */
export function roleColors(kit: BrandKit): Partial<Record<BrandColorRole, BrandColor>> {
  const out: Partial<Record<BrandColorRole, BrandColor>> = {};
  for (const color of kit.colors) if (color.role && !out[color.role]) out[color.role] = color;
  return out;
}

export interface BrandCssOptions {
  /** A URL for a kit font file (a `blob:` URL, say), to write an `@font-face` for it. Files without one get none. */
  fontUrl?: (file: string, font: BrandFont) => string | null | undefined;
}

/**
 * The kit's CSS variables, for `:root` and `:host` (a shadow root): `--brand-color-<id>`,
 * `--brand-font-<id>` (the family with a generic fallback), `--brand-radius-<id>`, and
 * `--brand-<role>` for each role. With `fontUrl`, `@font-face` rules for the kit's font files.
 */
export function brandCss(kit: BrandKit, options: BrandCssOptions = {}): string {
  const lines: string[] = [];
  const colors = kit.colors.filter((color) => TOKEN_ID.test(color.id) && SAFE_COLOR.test(color.value));
  for (const color of colors) lines.push(`  --brand-color-${color.id}: ${color.value};`);
  const roles = roleColors({ ...kit, colors });
  for (const role of ROLES) {
    const color = roles[role];
    if (color) lines.push(`  --brand-${role}: ${color.value};`);
  }
  const fonts = kit.fonts.filter((font) => TOKEN_ID.test(font.id) && SAFE_FAMILY.test(font.family));
  for (const font of fonts) lines.push(`  --brand-font-${font.id}: ${fontStack(font.family)};`);
  for (const radius of kit.radii) {
    if (TOKEN_ID.test(radius.id) && Number.isFinite(radius.value) && radius.value >= 0) lines.push(`  --brand-radius-${radius.id}: ${radius.value}px;`);
  }
  let css = `:root, :host {\n${lines.join("\n")}\n}\n`;
  if (options.fontUrl) {
    for (const font of fonts) {
      for (const file of font.files ?? []) {
        const url = options.fontUrl(file, font);
        if (!url || /["'\\\n\r()]/.test(url)) continue;
        css += `@font-face { font-family: "${font.family}"; ${font.weight ? `font-weight: ${font.weight}; ` : ""}src: url("${url}"); font-display: block; }\n`;
      }
    }
  }
  return css;
}

// --- Colors ------------------------------------------------------------------------------

/** CSS named colors, as #RRGGBB. */
const NAMED_COLORS: Record<string, string> = Object.fromEntries(
  (
    "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 " +
    "blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 " +
    "chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b " +
    "darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b " +
    "darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f " +
    "darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 " +
    "deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 " +
    "fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f " +
    "gray:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa " +
    "lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff " +
    "lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a " +
    "lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 " +
    "lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd " +
    "mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a " +
    "mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 " +
    "navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 " +
    "palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 " +
    "peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f " +
    "royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d " +
    "silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f " +
    "steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 " +
    "white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32"
  )
    .split(" ")
    .map((pair) => {
      const [name, hex] = pair.split(":");
      return [name!, `#${hex!.toUpperCase()}`];
    }),
);

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();

function channel(text: string, scale = 255): number {
  const value = text.trim();
  return value.endsWith("%") ? (Number(value.slice(0, -1)) / 100) * scale : Number(value);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const convert = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [convert(hue + 1 / 3) * 255, convert(hue) * 255, convert(hue - 1 / 3) * 255];
}

/** A CSS color as `#RRGGBB` (alpha left out), or null for one this doesn't read (`oklch()`, a variable). */
export function normalizeColor(value: string): string | null {
  const color = value.trim().toLowerCase();
  if (NAMED_COLORS[color]) return NAMED_COLORS[color]!;
  let match = /^#([0-9a-f]{3,8})$/.exec(color);
  if (match) {
    const digits = match[1]!;
    if (digits.length === 3 || digits.length === 4) return `#${[...digits.slice(0, 3)].map((d) => d + d).join("").toUpperCase()}`;
    if (digits.length === 6 || digits.length === 8) return `#${digits.slice(0, 6).toUpperCase()}`;
    return null;
  }
  match = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(color);
  if (!match) return null;
  const parts = match[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  let rgb: [number, number, number];
  if (match[1]!.startsWith("rgb")) rgb = [channel(parts[0]!), channel(parts[1]!), channel(parts[2]!)];
  else rgb = hslToRgb(parseFloat(parts[0]!), channel(parts[1]!, 1), channel(parts[2]!, 1));
  if (rgb.some((n) => !Number.isFinite(n))) return null;
  return `#${rgb.map(hex2).join("")}`;
}

/** Colors written in a CSS value, outside `var()` (a variable's fallback counts as the variable). */
export function colorsIn(value: string): string[] {
  let rest = value;
  // Takes out var(…), nested parentheses included.
  for (let at = rest.toLowerCase().indexOf("var("); at >= 0; at = rest.toLowerCase().indexOf("var(")) {
    let depth = 0;
    let end = at + 3;
    for (; end < rest.length; end++) {
      if (rest[end] === "(") depth++;
      else if (rest[end] === ")" && --depth === 0) break;
    }
    rest = `${rest.slice(0, at)} ${rest.slice(end + 1)}`;
  }
  // url(…) holds a file name, not colors.
  rest = rest.replace(/url\([^)]*\)/gi, " ");
  const found = rest.match(/#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)|\b[a-zA-Z]+\b/g) ?? [];
  return found.filter((token) => token.startsWith("#") || token.includes("(") || NAMED_COLORS[token.toLowerCase()] !== undefined);
}

/** Properties whose values hold colors. */
function holdsColor(property: string): boolean {
  return (
    property === "color" ||
    property.startsWith("background") ||
    property.startsWith("border") ||
    property.startsWith("outline") ||
    property.endsWith("shadow") ||
    property === "fill" ||
    property === "stroke" ||
    property === "stop-color" ||
    property.startsWith("text-decoration") ||
    property.startsWith("-webkit-text-stroke") ||
    property === "-webkit-text-fill-color"
  ) && !property.endsWith("radius") && !property.endsWith("width") && !property.endsWith("style") && !property.endsWith("collapse") && !property.endsWith("spacing");
}

const FINE_COLORS = new Set(["#FFFFFF", "#000000"]);

function rgbOf(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** "Redmean" distance: close to how far apart two colors look, without a color space library. */
function distance(a: string, b: string): number {
  const [r1, g1, b1] = rgbOf(a);
  const [r2, g2, b2] = rgbOf(b);
  const mean = (r1 + r2) / 2;
  return Math.sqrt((2 + mean / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - mean) / 256) * (b1 - b2) ** 2);
}

/** The variable for a kit color: its role's when it is that role's color, else its own. */
function colorVariable(kit: BrandKit, color: BrandColor): string {
  const role = color.role ? roleColors(kit)[color.role] : undefined;
  return role?.id === color.id ? `var(--brand-${color.role})` : `var(--brand-color-${color.id})`;
}

/** The kit font for a text's role: display for headings and large text, body otherwise. */
function fontFor(kit: BrandKit, display: boolean): string | null {
  if (!kit.fonts.length) return null;
  const wanted = display ? "display" : "body";
  const font = kit.fonts.find((f) => f.id === wanted) ?? (display ? kit.fonts[0] : kit.fonts[kit.fonts.length - 1]);
  return `var(--brand-font-${font!.id})`;
}

const FINE_FONTS = new Set(["inherit", "initial", "unset", "revert"]);

/**
 * Brand warnings for an artboard (contracts/design.md, "Checks warn, and never block"): colors
 * that are neither kit colors nor `--brand-*` variables (plain white, black and transparent are
 * fine), and font families that aren't the kit's. Each names the nearest kit color, or the kit
 * font for that text's role. Without a kit there are none.
 */
export function checkBrand(artboard: ParsedArtboard | string, kit: BrandKit | null): BrandWarning[] {
  if (!kit) return [];
  const tree = typeof artboard === "string" ? cleanArtboard(artboard).tree : artboard;
  const kitColors = kit.colors.map((color) => ({ color, hex: normalizeColor(color.value) })).filter((c) => c.hex !== null);
  const kitHex = new Set(kitColors.map((c) => c.hex));
  const families = new Set(kit.fonts.map((font) => font.family.toLowerCase()));
  const warnings: BrandWarning[] = [];
  const seen = new Set<string>();
  const warn = (warning: BrandWarning) => {
    const key = `${warning.kind}|${warning.oid}|${warning.value}`;
    if (!seen.has(key)) {
      seen.add(key);
      warnings.push(warning);
    }
  };

  const checkColors = (oid: string, value: string) => {
    if (!kitColors.length) return;
    for (const token of colorsIn(value)) {
      const hex = normalizeColor(token);
      if (!hex || FINE_COLORS.has(hex) || kitHex.has(hex)) continue;
      const nearest = kitColors.reduce((best, c) => (distance(hex, c.hex!) < distance(hex, best.hex!) ? c : best));
      warn({ kind: "off-brand-color", oid, value: token, suggestion: colorVariable(kit, nearest.color) });
    }
  };

  const checkFont = (node: ParsedNode, value: string) => {
    const trimmed = value.trim();
    if (!kit.fonts.length || FINE_FONTS.has(trimmed.toLowerCase()) || /^var\(\s*--brand-font-/i.test(trimmed)) return;
    const first = trimmed.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
    if (families.has(first.toLowerCase())) return;
    const size = Number.parseFloat(node.styles["font-size"] ?? node.attrs["font-size"] ?? "");
    const display = /^h[1-3]$/.test(node.tag) || (Number.isFinite(size) && size >= 32);
    warn({ kind: "off-brand-font", oid: node.oid, value: trimmed, suggestion: fontFor(kit, display)! });
  };

  const walk = (node: ParsedNode) => {
    for (const [property, value] of Object.entries(node.styles)) {
      if (property === "font-family") checkFont(node, value);
      else if (holdsColor(property)) checkColors(node.oid, value);
    }
    for (const name of ["fill", "stroke", "stop-color"]) if (node.attrs[name]) checkColors(node.oid, node.attrs[name]!);
    if (node.attrs["font-family"]) checkFont(node, node.attrs["font-family"]);
    for (const child of node.children) if (child.type === "element") walk(child);
  };
  walk(tree.root);
  return warnings;
}
