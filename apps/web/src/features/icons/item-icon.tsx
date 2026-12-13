import type { ReactNode } from "react";
import { FirstLightTeamIcon } from "@otterflo/ui/components/first-light-team-icon";
import { HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { useApiImage } from "@/features/desktop/api-image";
import { uploadUrl } from "./api";
import { ICONS, iconColorCss, teamIconColor } from "./icon-set";
import { folderIconName, isFolderIcon, parseIcon, type ItemIconValue } from "./icon-value";
import { useIconWorkspaceId, useNodeIcon } from "./queries";

/*
 * An item's own icon (contracts/icons-and-design-links.md, "Where it shows"): the emoji, the
 * curated icon in its color, or the uploaded image, at the size of the type icon it stands in for.
 * Without one, the type icon (`fallback`) shows unchanged. One component for every place: tree
 * rows, Favorites, tabs, breadcrumbs, search results, Home cards and page headers.
 */

export type ItemIconSize = "xs" | "sm" | "md" | "lg";

/** Box, emoji type size and stroke per size: xs 14 (chips, tabs), sm 16 (rows), md 20, lg 40 (page headers). */
const SIZES: Record<ItemIconSize, { box: string; emoji: string; stroke: number; radius: string }> = {
  xs: { box: "size-3.5", emoji: "text-[12px] leading-[14px]", stroke: 1.75, radius: "rounded-[3px]" },
  sm: { box: "size-4", emoji: "text-[14px] leading-4", stroke: 1.5, radius: "rounded-[4px]" },
  md: { box: "size-5", emoji: "text-[17px] leading-5", stroke: 1.5, radius: "rounded-[5px]" },
  lg: { box: "size-10", emoji: "text-[34px] leading-10", stroke: 1.5, radius: "rounded-lg" },
};

/** A parsed icon drawn at `size`. Uploads need the workspace to find their image. */
export function IconGlyph({
  value,
  size = "sm",
  className,
  /** Draw a curated icon in this color instead of its own. */
  tint,
}: {
  value: ItemIconValue;
  size?: ItemIconSize;
  className?: string;
  tint?: string;
}) {
  const spec = SIZES[size];
  if (value.kind === "emoji") {
    return (
      <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden text-center select-none", spec.box, spec.emoji, className)}>
        {value.emoji}
      </span>
    );
  }
  if (value.kind === "icon") {
    if (isFolderIcon(value.name)) {
      return (
        <FirstLightTeamIcon
          name={folderIconName(value.name)}
          className={cn(spec.box, className)}
          style={{ color: tint ?? teamIconColor(value.color) }}
          aria-hidden
        />
      );
    }
    return (
      <HugeiconsIcon
        icon={ICONS[value.name]}
        strokeWidth={spec.stroke}
        aria-hidden
        className={cn("shrink-0", spec.box, className)}
        style={{ color: tint ?? iconColorCss(value.color) }}
      />
    );
  }
  return <UploadGlyph id={value.id} className={cn(spec.box, spec.radius, className)} />;
}

function UploadGlyph({ id, className }: { id: string; className?: string }) {
  const workspaceId = useIconWorkspaceId();
  const src = useApiImage(workspaceId ? uploadUrl(env.apiUrl, workspaceId, id) : null);
  if (!src) return <span aria-hidden className={cn("inline-block shrink-0 bg-muted", className)} />;
  return <img src={src} alt="" aria-hidden draggable={false} className={cn("inline-block shrink-0 object-cover", className)} />;
}

/**
 * An item's mark: its own icon when one is set, else `fallback` (its type icon), unchanged.
 *
 *   <ItemIcon nodeId={node.id} fallback={<NodeIcon name={node.name} role={role} />} />
 *
 * - `nodeId` looks the icon up in the workspace's icons (`GET …/icons`), shared by every row.
 * - `icon` gives the value instead, when the caller has it (a task list's `TaskSummary.icon`);
 *   `null` means none, so the lookup is skipped.
 * - `size` is the fallback's size: `sm` (16 px, rows; default), `xs` (14 px, chips and tabs),
 *   `md` (20 px), `lg` (40 px, page headers).
 */
export function ItemIcon({
  nodeId,
  icon,
  fallback,
  size = "sm",
  className,
}: {
  nodeId?: string | null;
  icon?: string | null;
  fallback: ReactNode;
  size?: ItemIconSize;
  className?: string;
}) {
  const looked = useNodeIcon(icon === undefined ? nodeId : null);
  const value = parseIcon(icon === undefined ? looked : icon);
  if (!value) return <>{fallback}</>;
  return <IconGlyph value={value} size={size} className={className} />;
}
