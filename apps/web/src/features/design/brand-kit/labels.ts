import type { BrandColor, BrandFont, BrandRadius } from "@otterflo/design";
import { hsl, normalizeColor } from "./colors";

/*
 * The words the kit view (W107) puts under each token: "#4338CA · primary", "Display · Fraunces
 * SemiBold", "96 · 64 · 40", "Pill · full".
 */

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

/** A weight's name: 600 → "SemiBold"; between the steps, the nearest. */
export function weightName(weight: number | undefined): string {
  if (!weight) return "Regular";
  const step = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
  return WEIGHTS[step] ?? "Regular";
}

/** "Display · Fraunces SemiBold"; a regular weight isn't named ("Body · DM Sans"). */
export function fontLabel(font: BrandFont): string {
  const weight = weightName(font.weight);
  return `${font.name} · ${font.family}${weight === "Regular" ? "" : ` ${weight}`}`;
}

/** "96 · 64 · 40". */
export function sizesLabel(font: BrandFont): string {
  return (font.sizes ?? []).join(" · ");
}

/** "#4338CA · primary"; the value as written when it isn't a plain color. */
export function colorLabel(color: BrandColor): string {
  const value = normalizeColor(color.value) ?? color.value;
  return color.role ? `${value} · ${color.role}` : value;
}

/** Whether a swatch is so light it needs a line under it to show on white. */
export function isLightColor(value: string): boolean {
  const hex = normalizeColor(value);
  return hex ? hsl(hex).l >= 0.9 : false;
}

/** Whether a swatch is so dark it needs a line to show on the dark theme's cards. */
export function isDarkColor(value: string): boolean {
  const hex = normalizeColor(value);
  return hex ? hsl(hex).l <= 0.15 : false;
}

/** How bright a color looks, from its red, green and blue (0 to 255): 0 is black, 1 is white. */
export function luminance(red: number, green: number, blue: number): number {
  const [r, g, b] = [red, green, blue].map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The same for a color as it is written; null for one the app can't read. */
export function luminanceOf(value: string): number | null {
  const hex = normalizeColor(value);
  if (!hex) return null;
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
  return luminance(r, g, b);
}

/** Whether dark letters read better on a color than white ones: on yellow and on a pale gray, not on a mid blue. */
export const takesDarkText = (value: string): boolean => (luminanceOf(value) ?? 0) > 0.4;

/** The radius past which a corner is fully round. */
export const FULL_RADIUS = 999;

/** "Small · 8", "Pill · full". */
export function radiusLabel(radius: BrandRadius): string {
  return `${radius.name} · ${radius.value >= FULL_RADIUS ? "full" : radius.value}`;
}

/** How round the 36×28 sample is drawn: the radius, scaled down so a card's 24 still reads as a card. */
export function sampleRadius(value: number): number {
  if (value >= FULL_RADIUS) return 99;
  return Math.max(0, Math.round(Math.min(value, 48) * 0.4));
}
