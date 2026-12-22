import { cn } from "@otterflo/ui/lib/utils";
import { PLATFORM_GLYPHS, type PlatformGlyph } from "@/features/plugins/provider-glyphs";
import { platformsShown } from "./model";
import type { LookupPlatform } from "./types";

/** Dark glyphs on light brand colors (Tripadvisor's mint), white on the rest. */
export function inkOn(hex: string): "#FFFFFF" | "#000000" {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return "#FFFFFF";
  const value = Number.parseInt(match[1]!, 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.45 ? "#000000" : "#FFFFFF";
}

/** The glyph a platform draws: its own, else a letter tile of its name. */
export function glyphFor(platform: Pick<LookupPlatform, "logo" | "name">): PlatformGlyph {
  return PLATFORM_GLYPHS[platform.logo] ?? { kind: "letter", letter: (platform.name.trim().charAt(0) || "?").toUpperCase() };
}

/**
 * One platform's logo tile (P9 18px, P10's chips 16px, its rows 14px): a rounded square in the
 * brand's color with its mark in white, a crafted symbol for a kind of source, or a letter.
 */
export function PlatformLogo({ platform, size = 18, className }: { platform: Pick<LookupPlatform, "logo" | "name">; size?: number; className?: string }) {
  const glyph = glyphFor(platform);
  if (glyph.kind === "letter") {
    return (
      <span
        aria-hidden
        data-slot="platform-logo"
        data-platform={platform.logo}
        className={cn("inline-flex shrink-0 items-center justify-center border border-border bg-muted font-semibold text-foreground", className)}
        style={{ width: size, height: size, borderRadius: Math.max(3, Math.round(size / 6)), fontSize: Math.round(size * 0.55), lineHeight: 1 }}
      >
        {glyph.letter}
      </span>
    );
  }
  return (
    <svg
      aria-hidden
      data-slot="platform-logo"
      data-platform={platform.logo}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={cn("shrink-0 dark:[&>rect]:stroke-white/15", className)}
    >
      <rect width="24" height="24" rx="4" fill={glyph.color} strokeWidth="1.5" />
      {glyph.kind === "mark" ? (
        <g transform="translate(4.8 4.8) scale(0.6)">
          <path d={glyph.d} fill={inkOn(glyph.color)} />
        </g>
      ) : (
        <path d={glyph.d} fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/** A row of logos, at most `max`, then "+n" (P9's cards, P10's rows). */
export function PlatformLogos({
  platforms,
  max = 6,
  size = 18,
  gap = 4,
  dim = false,
  className,
}: {
  platforms: readonly LookupPlatform[];
  max?: number;
  size?: number;
  gap?: number;
  dim?: boolean;
  className?: string;
}) {
  const { shown, more } = platformsShown(platforms, max);
  return (
    <span className={cn("inline-flex min-w-0 items-center", dim && "opacity-40", className)} style={{ gap }} title={platforms.map((platform) => platform.name).join(", ")}>
      {shown.map((platform) => (
        <PlatformLogo key={platform.id} platform={platform} size={size} />
      ))}
      {more ? (
        <span className={cn("shrink-0 pl-0.5 text-muted-foreground", size >= 18 ? "rounded-sm bg-muted px-1 text-[11px] leading-[18px]" : "text-[11px] leading-[14px]")}>{`+${more}`}</span>
      ) : null}
    </span>
  );
}

/** P10's chips: each platform's logo and name. */
export function PlatformChips({ platforms }: { platforms: readonly LookupPlatform[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label="Platforms">
      {platforms.map((platform) => (
        <li key={platform.id} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border pr-2.5 pl-1.5 text-[13px] leading-[18px] text-foreground">
          <PlatformLogo platform={platform} size={16} />
          {platform.name}
        </li>
      ))}
    </ul>
  );
}
