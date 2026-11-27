import type { BrandColor, BrandFont, BrandKit } from "@otterflo/design";

/*
 * Reading and writing inline style values for the inspector (W105). Values that are brand
 * variables (`var(--brand-…)`, contracts/design.md "The brand kit") show as "Brand" with the
 * kit's name for them; everything else shows as written.
 */

/** A length in px, or null when it isn't one. */
export function pxNumber(value: string | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  const match = /^\s*(-?\d+(?:\.\d+)?)(px)?\s*$/.exec(value);
  return match ? Number(match[1]) : null;
}

export function px(value: number): string {
  return `${Math.round(value * 100) / 100}px`;
}

/** How a side is sized: a fixed length, hugging its content, or filling its parent. */
export type SizeMode = "fixed" | "hug" | "fill";

export function sizeMode(value: string | undefined): SizeMode {
  if (!value || value === "auto" || value === "fit-content" || value === "max-content" || value === "min-content") return "hug";
  if (value === "100%" || value === "stretch" || value === "-webkit-fill-available") return "fill";
  return "fixed";
}

/** The style for a side in `mode`, with `measured` as the length for "fixed". */
export function sizeValue(mode: SizeMode, measured: number): string | null {
  if (mode === "hug") return null;
  if (mode === "fill") return "100%";
  return px(Math.max(1, Math.round(measured)));
}

/** Top, right, bottom and left from a `padding` or `margin` shorthand in px. */
export function boxSides(value: string | undefined): [number, number, number, number] {
  const parts = (value ?? "").trim().split(/\s+/).filter(Boolean).map((part) => pxNumber(part) ?? 0);
  switch (parts.length) {
    case 0:
      return [0, 0, 0, 0];
    case 1:
      return [parts[0]!, parts[0]!, parts[0]!, parts[0]!];
    case 2:
      return [parts[0]!, parts[1]!, parts[0]!, parts[1]!];
    case 3:
      return [parts[0]!, parts[1]!, parts[2]!, parts[1]!];
    default:
      return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
  }
}

/** The shortest `padding` for the sides, in px. */
export function boxShorthand([top, right, bottom, left]: readonly [number, number, number, number]): string {
  if (top === right && right === bottom && bottom === left) return px(top);
  if (top === bottom && right === left) return `${px(top)} ${px(right)}`;
  if (right === left) return `${px(top)} ${px(right)} ${px(bottom)}`;
  return `${px(top)} ${px(right)} ${px(bottom)} ${px(left)}`;
}

/** A layer's padding: the shorthand, with any longhand sides over it. */
export function paddingOf(styles: Readonly<Record<string, string>>): [number, number, number, number] {
  const sides = boxSides(styles.padding);
  const longhands = ["padding-top", "padding-right", "padding-bottom", "padding-left"] as const;
  longhands.forEach((name, index) => {
    const value = pxNumber(styles[name]);
    if (value !== null) sides[index] = value;
  });
  return sides;
}

/** Styles that set padding to `sides`, clearing the longhands. */
export function paddingStyles(sides: readonly [number, number, number, number]): Record<string, string | null> {
  return {
    padding: boxShorthand(sides),
    "padding-top": null,
    "padding-right": null,
    "padding-bottom": null,
    "padding-left": null,
  };
}

// Brand variables -------------------------------------------------------------------------

/** `var(--brand-x)`, with or without a fallback (which may hold another `var()`). */
const BRAND_VAR = /^\s*var\(\s*--brand-([a-z0-9-]+)\s*(?:,.*)?\)\s*$/is;

/** The name after `--brand-` when the value is one brand variable, else null. */
export function brandVariable(value: string | undefined | null): string | null {
  const match = value ? BRAND_VAR.exec(value) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** The fallback after the name in `var(--brand-x, fallback)`, or null. */
export function varFallback(value: string): string | null {
  const match = /^\s*var\(\s*--[a-z0-9-]+\s*,(.*)\)\s*$/is.exec(value);
  return match ? match[1]!.trim() || null : null;
}

/** The `var()` for a kit color, by its id: `var(--brand-color-green-300)`. */
export function colorVar(color: Pick<BrandColor, "id">): string {
  return `var(--brand-color-${color.id})`;
}

/** The `var()` for a kit font, by its id: `var(--brand-font-display)`. */
export function fontVar(font: Pick<BrandFont, "id">): string {
  return `var(--brand-font-${font.id})`;
}

const ROLES = new Set(["primary", "accent", "text", "background", "muted"]);

/** The kit color a brand variable names, by id (`color-<id>`) or by role (`primary`). */
export function kitColorFor(variable: string, kit: BrandKit | null): BrandColor | null {
  if (!kit) return null;
  if (variable.startsWith("color-")) return kit.colors.find((color) => color.id === variable.slice(6)) ?? null;
  if (ROLES.has(variable)) return kit.colors.find((color) => color.role === variable) ?? null;
  return null;
}

/** The kit font a brand variable names (`font-<id>`). */
export function kitFontFor(variable: string, kit: BrandKit | null): BrandFont | null {
  if (!kit || !variable.startsWith("font-")) return null;
  return kit.fonts.find((font) => font.id === variable.slice(5)) ?? null;
}

/** `#abc`, `#AABBCC`, `rgb(…)` to `#AABBCC` when it is plain; null for anything else. */
export function normalizeHex(value: string): string | null {
  const text = value.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const long = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(text);
  if (long) return `#${long[1]}`.toUpperCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  if (text === "white") return "#FFFFFF";
  if (text === "black") return "#000000";
  return null;
}

/** The opacity in a color, as a percent: `#RRGGBBAA`, `rgba()`, `transparent`. 100 otherwise. */
export function colorAlpha(value: string): number {
  const text = value.trim().toLowerCase();
  if (text === "transparent") return 0;
  const hex = /^#[0-9a-f]{6}([0-9a-f]{2})$/.exec(text);
  if (hex) return Math.round((parseInt(hex[1]!, 16) / 255) * 100);
  const rgba = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(text) ?? /^rgba?\([^)]*\/\s*([\d.]+%?)\s*\)$/.exec(text);
  if (rgba) {
    const alpha = rgba[1]!;
    return alpha.endsWith("%") ? Math.round(Number(alpha.slice(0, -1))) : Math.round(Number(alpha) * 100);
  }
  return 100;
}

/** How the inspector shows a color: the swatch to draw, a name, and whether it comes from the kit. */
export interface ColorLabel {
  /** A CSS color for the swatch. */
  swatch: string;
  label: string;
  brand: boolean;
  /** The kit color it is, when it is one (a variable, or the same hex). */
  color: BrandColor | null;
}

export function colorLabel(value: string, kit: BrandKit | null): ColorLabel {
  const variable = brandVariable(value);
  if (variable) {
    const color = kitColorFor(variable, kit);
    if (color) return { swatch: color.value, label: color.name, brand: true, color };
    // A variable the kit doesn't have: the value written after it is what shows.
    const fallback = varFallback(value);
    return { swatch: fallback ?? "transparent", label: variable.replace(/^color-/, ""), brand: true, color: null };
  }
  const hex = normalizeHex(value);
  const match = hex && kit ? kit.colors.find((color) => normalizeHex(color.value) === hex) : undefined;
  if (match) return { swatch: value, label: match.name, brand: false, color: match };
  return { swatch: value, label: hex ?? value.trim(), brand: false, color: null };
}

/** The first family of a `font-family` list, without quotes. */
export function firstFamily(value: string | undefined): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim().replace(/^["']|["']$/g, "");
  return first || null;
}

const WEIGHTS: Record<number, string> = {
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};

export function weightName(weight: number | string | undefined): string {
  const number = typeof weight === "number" ? weight : weight === "bold" ? 700 : weight === "normal" || !weight ? 400 : Number(weight);
  return WEIGHTS[Math.round(number / 100) * 100] ?? String(weight);
}

/** How the inspector shows a font: "DM Sans · Bold", and the kit font it is. */
export function fontLabel(styles: Readonly<Record<string, string>>, kit: BrandKit | null): { family: string; label: string; brand: BrandFont | null } {
  const value = styles["font-family"];
  const variable = brandVariable(value);
  const brand = variable ? kitFontFor(variable, kit) : null;
  const family = brand?.family ?? (variable ? variable.replace(/^font-/, "") : (firstFamily(value) ?? "Inherited"));
  const weight = styles["font-weight"] ?? (brand?.weight ? String(brand.weight) : undefined);
  return { family, label: `${family} · ${weightName(weight)}`, brand };
}
