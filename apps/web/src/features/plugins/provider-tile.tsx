import type { CSSProperties } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { GLYPHS, type GlyphName } from "./provider-glyphs";

/*
 * A provider's mark on W120 to W125: its glyph in white on a tile in the brand's color, the way
 * packages/ui's ToolTile draws GitHub and Postgres. 28 in rows, 18 in Connect chips, 32 to 36 in
 * headers, 24 on W124's rows. A provider without a mark here gets a neutral tile with its initial,
 * so a provider the connect service adds still shows (it lands in "More").
 */

interface Mark {
  glyph: GlyphName | "imap" | "notion";
  background: string;
  /** The glyph as a share of the tile. */
  scale?: number;
}

const MARKS: Record<string, Mark> = {
  imap: { glyph: "imap", background: "#52525B", scale: 0.66 },
  github: { glyph: "github", background: "#181717" },
  notion: { glyph: "notion", background: "#0E0F12", scale: 0.62 },
  postgres: { glyph: "postgres", background: "#4169E1" },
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
  return (
    <span
      aria-hidden
      data-slot="provider-tile"
      data-provider={provider}
      className={cn("inline-flex shrink-0 items-center justify-center", mark ? "text-white" : "border border-border bg-muted text-muted-foreground", className)}
      style={{ width: size, height: size, borderRadius: radius, ...(mark ? { backgroundColor: mark.background } : {}), ...style }}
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
  if (glyph === "notion") {
    // A drawn page with an N on it, never Notion's own logo.
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
        <rect x="4" y="3" width="16" height="18" rx="2.5" />
        <path d="M9 16.5V7.5L15 16.5V7.5" strokeLinecap="round" strokeLinejoin="round" />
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
