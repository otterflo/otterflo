import type { CSSProperties } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { CustomServerTile } from "./custom/server-tile";
import { APP_GLYPHS } from "./provider-glyphs";
import type { PluginGroup } from "./types";

// Artwork only. Which providers can connect is determined by the server's catalog.

/** Two providers other parts of the app still call by a longer or a shorter name. */
const SAME: Record<string, string> = { "google-gmail": "gmail", drive: "google-drive" };

/** Apps without a mark that may be drawn here: a neutral tile with the name's first letter. */
const LETTER_TILES: Record<string, string> = {
  salesforce: "S",
  microsoft: "M",
  linkedin: "L",
  "google-contacts": "G",
  "google-business": "G",
  bing: "B",
};

/** In dark, a thin edge keeps the shape of the tiles that are nearly black themselves. */
const EDGE: Record<string, string> = {
  "#000000": "dark:stroke-white/32",
  "#4A154B": "dark:stroke-white/22",
  "#03363D": "dark:stroke-white/22",
};

const glyphOf = (provider: string) => APP_GLYPHS[SAME[provider] ?? provider];

/** An app's logo: its mark on its brand's color. The surrounding row, chip or dialog carries its name and status. */
export function ProviderTile({
  provider,
  group,
  connectedDatabase = false,
  size = 28,
  className,
  style,
}: {
  provider: string;
  name?: string;
  group?: PluginGroup;
  /** A specific database has the same icon as its entry in Files. */
  connectedDatabase?: boolean;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden
      data-slot="provider-tile"
      data-provider={provider}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size, ...style }}
    >
      {connectedDatabase ? <ColorIcon name={ROLE_DRAWINGS.database} size={size} /> : <ProviderMark provider={provider} group={group} size={size} />}
    </span>
  );
}

function ProviderMark({ provider, group, size }: { provider: string; group?: PluginGroup; size: number }) {
  // A custom plugin (`mcp:<id>`): the same plug for every server a workspace adds.
  if (provider.startsWith("mcp:")) return <CustomServerTile size={size} />;
  const glyph = glyphOf(provider);
  if (glyph) {
    // An edge is a pixel wide, whatever the tile's size. A small tile is all mark, and needs none.
    const edge = size >= 24 ? EDGE[glyph.color] : undefined;
    const pixel = 24 / size;
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" data-glyph="app">
        <rect width="24" height="24" rx="6" fill={glyph.color} />
        <path d={glyph.path} fill={glyph.ink === "dark" ? "#0E0F12" : "#FFFFFF"} transform={glyph.at ?? "translate(4.8 4.8) scale(0.6)"} />
        {edge ? <rect x={pixel / 2} y={pixel / 2} width={24 - pixel} height={24 - pixel} rx={6 - pixel / 2} fill="none" strokeWidth={pixel} className={edge} /> : null}
      </svg>
    );
  }
  const letter = LETTER_TILES[provider];
  if (letter) {
    return (
      <span data-glyph="letter" className="flex size-full items-center justify-center rounded-[25%] border border-line-raised bg-muted font-semibold text-muted-foreground" style={{ fontSize: Math.max(8, Math.round(size * 0.46)) }}>
        {letter}
      </span>
    );
  }
  return group ? <WorkspaceIcon kind={group} size={size} /> : <ColorIcon name={ROLE_DRAWINGS.plugins} size={size} />;
}
