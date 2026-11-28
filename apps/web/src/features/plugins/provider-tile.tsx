import type { CSSProperties } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { GLYPHS, type GlyphName } from "./provider-glyphs";

/*
 * A provider's mark on W120 to W125: its glyph in white on a tile in the brand's color, the way
 * packages/ui's ToolTile draws GitHub, Postgres and Drive. 28 in rows, 18 in Connect chips, 32 to
 * 36 in headers, 24 on W124's rows. A provider without a mark here gets a gray tile with its
 * initial, so a new PrimaryAPI provider still shows (it lands in "More").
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

/** PrimaryAPI's app icon (W124a, W124b): only on a self-hosted server, where its key goes (default 3). */
export function PrimaryApiMark({ size = 44, className }: { size?: number; className?: string }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 32 32"
      shapeRendering="crispEdges"
      className={cn("shrink-0", className)}
      style={{ borderRadius: Math.round(size * 0.25) }}
    >
      <path d="M0 0L0 12L2 12L2 10L4 10L4 8L6 8L6 6L8 6L8 4L10 4L10 2L12 2L12 0Z" fill="#1F6BFF" />
      <path d="M12 0L12 2L10 2L10 4L8 4L8 6L6 6L6 8L4 8L4 10L2 10L2 12L0 12L0 22L2 22L2 20L4 20L4 18L6 18L6 16L8 16L8 14L10 14L10 12L12 12L12 10L14 10L14 8L16 8L16 6L18 6L18 4L20 4L20 2L22 2L22 0Z" fill="#4865F3" />
      <path d="M22 0L22 2L20 2L20 4L18 4L18 6L16 6L16 8L14 8L14 10L12 10L12 12L10 12L10 14L8 14L8 16L6 16L6 18L4 18L4 20L2 20L2 22L0 22L0 32L2 32L2 30L4 30L4 28L6 28L6 26L8 26L8 24L10 24L10 22L12 22L12 20L14 20L14 18L16 18L16 16L18 16L18 14L20 14L20 12L22 12L22 10L24 10L24 8L26 8L26 6L28 6L28 4L30 4L30 2L32 2L32 0Z" fill="#6A5BE0" />
      <path d="M30 2L30 4L28 4L28 6L26 6L26 8L24 8L24 10L22 10L22 12L20 12L20 14L18 14L18 16L16 16L16 18L14 18L14 20L12 20L12 22L10 22L10 24L8 24L8 26L6 26L6 28L4 28L4 30L2 30L2 32L12 32L12 30L14 30L14 28L16 28L16 26L18 26L18 24L20 24L20 22L22 22L22 20L24 20L24 18L26 18L26 16L28 16L28 14L30 14L30 12L32 12L32 2Z" fill="#C76891" />
      <path d="M30 12L30 14L28 14L28 16L26 16L26 18L24 18L24 20L22 20L22 22L20 22L20 24L18 24L18 26L16 26L16 28L14 28L14 30L12 30L12 32L22 32L22 30L24 30L24 28L26 28L26 26L28 26L28 24L30 24L30 22L32 22L32 12Z" fill="#FF5E4E" />
      <path d="M30 22L30 24L28 24L28 26L26 26L26 28L24 28L24 30L22 30L22 32L32 32L32 22Z" fill="#FFA733" />
      <path d="M6 20h6v6h-6zM12 10h2v10h-2zM14 18h8v2h-8zM14 6h4v4h-4zM22 14h4v4h-4z" fill="#FFFFFF" />
    </svg>
  );
}

/** Plugin Connector's mark (W124b): the app sign-in screens show without a workspace's own app. */
export function PluginConnectorMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 20 20" shapeRendering="crispEdges" className={cn("shrink-0", className)}>
      <path d="M6 1h2v5h-2zM12 1h2v5h-2z" fill="#1F6BFF" />
      <path d="M4 6h12v5h-12z" fill="#6A5BE0" />
      <path d="M6 11h8v2h-8z" fill="#C76891" />
      <path d="M9 13h2v3h-2z" fill="#FF5E4E" />
      <path d="M9 16h7v2h-7z" fill="#FFA733" />
    </svg>
  );
}
