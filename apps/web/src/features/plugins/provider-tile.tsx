import type { CSSProperties } from "react";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { cn } from "@otterflo/ui/lib/utils";
import drive from "@/assets/first-light/google-drive.svg";
import dropbox from "@/assets/first-light/dropbox.svg";
import gmail from "@/assets/first-light/google-gmail.svg";
import linear from "@/assets/first-light/linear-icon.svg";
import shopify from "@/assets/first-light/shopify.svg";
import slack from "@/assets/first-light/slack-icon.svg";
import { GLYPHS } from "./provider-glyphs";
import type { PluginGroup } from "./types";

// Artwork only. Which providers can connect is determined by the server's catalog.
const IMAGES = new Map<string, string>([
  ["gmail", gmail],
  ["google-gmail", gmail],
  ["shopify", shopify],
  ["slack", slack],
  ["google-drive", drive],
  ["drive", drive],
  ["linear", linear],
  ["dropbox", dropbox],
]);

export function hasMark(provider: string): boolean {
  return IMAGES.has(provider) || provider === "imap" || provider === "notion" || provider === "github" || provider === "postgres";
}

/** A standalone mark. The surrounding row, chip or dialog carries its name and status. */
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
  /** A specific database uses the same connection symbol as its entry in Files. */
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
      {connectedDatabase ? <WorkspaceIcon kind="connection" size={size} /> : <ProviderMark provider={provider} group={group} size={size} />}
    </span>
  );
}

function ProviderMark({ provider, group, size }: { provider: string; group?: PluginGroup; size: number }) {
  const src = IMAGES.get(provider);
  if (src) {
    return (
      <img
        src={src}
        width={size}
        height={size}
        alt=""
        draggable={false}
        className={cn("size-full object-contain", provider === "linear" && "dark:invert", provider === "dropbox" && "dark:brightness-150")}
      />
    );
  }
  if (provider === "github" || provider === "postgres") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={provider === "github" ? "text-foreground" : "text-[#4169E1] dark:text-[#8DBDE4]"}>
        <path d={GLYPHS[provider]} />
      </svg>
    );
  }
  if (provider === "notion") {
    return (
      <svg width={size} height={size} viewBox="1 1 22 22" fill="none" stroke="currentColor" strokeWidth={1.8} className="text-foreground">
        <rect x="4" y="3" width="16" height="18" rx="2.5" />
        <path d="M9 16.5V7.5L15 16.5V7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return <WorkspaceIcon kind={provider === "imap" ? "imap" : (group ?? "plugin")} size={size} />;
}
