import { useState } from "react";
import { lightDark } from "@otterflo/ui/lib/color-pair";
import { cn } from "@otterflo/ui/lib/utils";
import { useApiImage } from "@/features/desktop/api-image";

/*
 * The company's brand during onboarding. The brand color changes the workspace avatar and
 * highlights only; buttons keep the main color.
 */

/** Main colors to choose from when a website has none. The first is taken until another is picked. */
export const ACCENT_CHOICES = ["#16306F", "#2563EB", "#1F7A4D", "#0891B2", "#B45309", "#0E0F12"] as const;

const HEX = /^#[0-9a-f]{6}$/i;

/** `#1f7a4d` → `#1F7A4D`; null when it isn't a six-digit hex color. */
export function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return HEX.test(withHash) ? withHash.toUpperCase() : null;
}

/** White or ink text on a color, whichever reads better (WCAG relative luminance). */
export function textOn(hex: string): "#FFFFFF" | "#0E0F12" {
  const value = normalizeHex(hex) ?? ACCENT_CHOICES[0];
  const channel = (index: number) => {
    const c = parseInt(value.slice(index, index + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return (1.05 / (luminance + 0.05)) >= ((luminance + 0.05) / 0.05) ? "#FFFFFF" : "#0E0F12";
}

/** Letters as people count them, in any script: an emoji is one, and so is a letter with its accent. */
const lettersOf = (text: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(({ segment }) => segment);

/**
 * What stands in the large square of a company without a logo: its name when that is one short word,
 * else the first letters of its first and last word. `size` is the type size in a square of 148.
 */
export function squareLetters(name: string): { text: string; size: number } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = lettersOf(words[0] ?? "");
  let text = first.join("");
  if (words.length > 1) text = `${first[0]}${lettersOf(words.at(-1)!)[0]}`.toUpperCase();
  else if (first.length > 5) text = first[0]!.toUpperCase();
  const length = lettersOf(text).length;
  return { text, size: length <= 2 ? 56 : length <= 4 ? 40 : 32 };
}

/** Whether a color would be lost on the page: nearly white by day, nearly black at night. */
export function lostOnPage(hex: string): { day: boolean; night: boolean } {
  const value = normalizeHex(hex) ?? "#000000";
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
  const light = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return { day: light > 0.9, night: light < 0.24 };
}

/** A square in one of the company's colors on the sheet, with an edge where the page would swallow it. */
export function onSheet(color: string): { backgroundColor: string; borderColor: string } {
  const { day, night } = lostOnPage(color);
  return { backgroundColor: color, borderColor: lightDark([day ? "#E1E3E9" : "transparent", night ? "#505050" : "transparent"]) };
}

const RADIUS: Record<number, string> = { 14: "rounded-[4px]", 16: "rounded-[4px]", 18: "rounded-[5px]", 20: "rounded-[5px]", 22: "rounded-[6px]", 24: "rounded-sm", 44: "rounded-[11px]" };

/** The workspace's square: its logo, or its first letter on the brand color (navy without one). */
export function BrandAvatar({
  name,
  accent,
  logoUrl,
  size = 20,
  className,
}: {
  name: string;
  accent?: string | null;
  logoUrl?: string | null;
  size?: 14 | 16 | 18 | 20 | 22 | 24 | 44;
  className?: string;
}) {
  const style = { width: size, height: size };
  // A logo that doesn't load (deleted, or not allowed) falls back to the initial. In the desktop
  // app an API logo is fetched with the account's token first (features/desktop/api-image.ts).
  const [failed, setFailed] = useState<string | null>(null);
  const src = useApiImage(logoUrl);
  if (logoUrl && failed !== logoUrl && src !== null) {
    if (src === undefined) return <span aria-hidden style={style} className={cn("shrink-0 bg-muted", RADIUS[size], className)} />;
    return <img src={src} alt="" aria-hidden style={style} onError={() => setFailed(logoUrl)} className={cn("shrink-0 object-cover", RADIUS[size], className)} />;
  }
  const color = (accent && normalizeHex(accent)) || ACCENT_CHOICES[0];
  return (
    <span
      aria-hidden
      style={{ ...style, backgroundColor: color, color: textOn(color), fontSize: Math.round(size * 0.55), lineHeight: 1 }}
      className={cn("inline-flex shrink-0 items-center justify-center font-bold", RADIUS[size], className)}
    >
      {lettersOf(name.trim())[0]?.toUpperCase() ?? "?"}
    </span>
  );
}
