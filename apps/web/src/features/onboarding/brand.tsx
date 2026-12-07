import { useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { useApiImage } from "@/features/desktop/api-image";

/*
 * The company's brand during onboarding. The brand color changes the workspace avatar and
 * highlights only; buttons stay indigo.
 */

/** Accent colors offered on the plain form (W63), after the site's own. */
export const ACCENT_CHOICES = ["#4A12E0", "#2563EB", "#1F7A4D", "#0891B2", "#B45309", "#0E0F12"] as const;

const HEX = /^#[0-9a-f]{6}$/i;

/** `#1f7a4d` → `#1F7A4D`; null when it isn't a six-digit hex color. */
export function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return HEX.test(withHash) ? withHash.toUpperCase() : null;
}

/** White or ink text on a color, whichever reads better (WCAG relative luminance). */
export function textOn(hex: string): "#FFFFFF" | "#0E0F12" {
  const value = normalizeHex(hex) ?? "#4A12E0";
  const channel = (index: number) => {
    const c = parseInt(value.slice(index, index + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return (1.05 / (luminance + 0.05)) >= ((luminance + 0.05) / 0.05) ? "#FFFFFF" : "#0E0F12";
}

const RADIUS: Record<number, string> = { 14: "rounded-[4px]", 16: "rounded-[4px]", 18: "rounded-[5px]", 20: "rounded-[5px]", 22: "rounded-[6px]", 24: "rounded-sm", 44: "rounded-[11px]" };

/** The workspace's square: its logo, or its first letter on the brand color (indigo without one). */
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
  const color = (accent && normalizeHex(accent)) || "#4A12E0";
  return (
    <span
      aria-hidden
      style={{ ...style, backgroundColor: color, color: textOn(color), fontSize: Math.round(size * 0.55), lineHeight: 1 }}
      className={cn("inline-flex shrink-0 items-center justify-center font-bold", RADIUS[size], className)}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
