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
