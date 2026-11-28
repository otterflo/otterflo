import type { CSSProperties } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { GLYPHS, type GlyphName } from "./provider-glyphs";

/*
 * A provider's mark on W120 to W125: its glyph in white on a tile in the brand's color, the way
 * packages/ui's ToolTile draws GitHub, Postgres and Drive. 28 in rows, 18 in Connect chips, 32 to
 * 36 in headers, 24 on W124's rows. A provider without a mark here gets a gray tile with its
 * initial, so a new provider of the connect service still shows (it lands in "More").
 */

interface Mark {
  glyph: GlyphName | "mail" | "imap";
  background: string;
  /** The glyph as a share of the tile. */
  scale?: number;
}

const INSTAGRAM = "linear-gradient(45deg, #FEDA75 0%, #FA7E1E 30%, #D62976 60%, #962FBF 85%, #4F5BD5 100%)";

const MARKS: Record<string, Mark> = {
  gmail: { glyph: "gmail", background: "#EA4335" },
  microsoft: { glyph: "mail", background: "#0078D4", scale: 0.66 },
  imap: { glyph: "imap", background: "#52525B", scale: 0.66 },
  github: { glyph: "github", background: "#181717" },
  slack: { glyph: "slack", background: "#4A154B", scale: 0.5 },
  discord: { glyph: "discord", background: "#5865F2" },
  linkedin: { glyph: "linkedin", background: "#0A66C2" },
  x: { glyph: "x", background: "#000000", scale: 0.5 },
  instagram: { glyph: "instagram", background: INSTAGRAM, scale: 0.55 },
  facebook: { glyph: "facebook", background: "#0866FF" },
  tiktok: { glyph: "tiktok", background: "#000000", scale: 0.55 },
  "tiktok-business": { glyph: "tiktok", background: "#000000", scale: 0.55 },
  youtube: { glyph: "youtube", background: "#FF0000" },
  reddit: { glyph: "reddit", background: "#FF4500" },
  "meta-ads": { glyph: "meta", background: "#0467DF" },
  "google-ads": { glyph: "googleAds", background: "#4285F4" },
  "google-analytics": { glyph: "googleAnalytics", background: "#E37400" },
  "search-console": { glyph: "searchConsole", background: "#458CF5" },
  "google-tag-manager": { glyph: "tagManager", background: "#246FDB" },
  stripe: { glyph: "stripe", background: "#635BFF", scale: 0.52 },
  shopify: { glyph: "shopify", background: "#7AB55C" },
  "google-drive": { glyph: "drive", background: "#4285F4" },
  postgres: { glyph: "postgres", background: "#4169E1" },
  "google-calendar": { glyph: "google", background: "#4285F4", scale: 0.55 },
  "google-contacts": { glyph: "google", background: "#4285F4", scale: 0.55 },
  "google-business": { glyph: "google", background: "#4285F4", scale: 0.55 },
  cloudflare: { glyph: "cloudflare", background: "#F38020" },
};

/** Whether the web app has a mark for a provider. */
export function hasMark(provider: string): boolean {
  return provider in MARKS;
}

export function ProviderTile({
  provider,
  name,
  size = 28,
  className,
  style,
}: {
  provider: string;
  /** The provider's name, for the initial on an unknown provider's tile. */
  name?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const mark = MARKS[provider];
  const radius = Math.max(4, Math.round(size * 0.25));
  const glyph = Math.round(size * (mark?.scale ?? 0.57));
  const background = mark?.background ?? "#52525B";
  return (
    <span
      aria-hidden
      data-slot="provider-tile"
      data-provider={provider}
      className={cn("inline-flex shrink-0 items-center justify-center text-white", className)}
      style={{ width: size, height: size, borderRadius: radius, ...(background.startsWith("linear") ? { backgroundImage: background } : { backgroundColor: background }), ...style }}
    >
      {mark ? (
        <Glyph glyph={mark.glyph} size={glyph} />
      ) : (
        <span className="font-semibold" style={{ fontSize: Math.round(size * 0.42), lineHeight: 1 }}>
          {(name ?? provider).charAt(0).toUpperCase()}
        </span>
      )}
    </span>
  );
}

function Glyph({ glyph, size }: { glyph: Mark["glyph"]; size: number }) {
  if (glyph === "mail") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
        <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
        <path d="M4 7.5L12 13L20 7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (glyph === "imap") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
        <rect x="4" y="4" width="16" height="7" rx="2" />
        <rect x="4" y="13" width="16" height="7" rx="2" />
        <circle cx="8" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="8" cy="16.5" r="1.1" fill="currentColor" stroke="none" />
        <path d="M12 7.5H16M12 16.5H16" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d={GLYPHS[glyph]} />
    </svg>
  );
}
