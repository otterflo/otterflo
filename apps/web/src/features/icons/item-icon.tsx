import type { CSSProperties, ReactNode } from "react";
import { FirstLightTeamIcon } from "@otterflo/ui/components/first-light-team-icon";
import { cropBox, cropFor, inkFor, slotOf } from "@otterflo/ui/lib/icon-crop";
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

/** The slot's side in pixels per size: xs for chips and tabs, sm for rows, md, lg for page headers. */
const SLOTS: Record<ItemIconSize, number> = { xs: 14, sm: 16, md: 20, lg: 40 };

/** How much of its type size an emoji takes, on average. Apple draws them smaller than the others do. */
const EMOJI_INK = /mac os x/i.test(globalThis.navigator?.userAgent ?? "") ? 0.92 : 1.1;

/**
 * An emoji is typed at this size, in pixels, and scaled down to its slot. In small type Apple's come
 * out larger and off to one side, and Safari and Chrome each do that their own way.
 */
const EMOJI_TYPE = 64;

/**
 * A parsed icon drawn at `size` (or a size class), as large as a colorful icon in the same slot: in
 * a row that is a little past the slot, so nothing right around it may clip it. Uploads need the
 * workspace to find their image.
 */
export function IconGlyph({
  value,
  size = "sm",
  className,
  /** Draw a curated icon in this color instead of its own. */
  tint,
}: {
  value: ItemIconValue;
  /** A name, or the slot's side in pixels. */
  size?: ItemIconSize | number;
  className?: string;
  tint?: string;
}) {
  const slot = slotOf(className) ?? (typeof size === "number" ? size : SLOTS[size]);
  const side = { width: slot, height: slot };
  if (value.kind === "icon") {
    const crop = { viewBox: cropBox(24, cropFor(slot)), className: cn("shrink-0 overflow-visible", className), "aria-hidden": true };
    return isFolderIcon(value.name) ? (
      <FirstLightTeamIcon name={folderIconName(value.name)} {...crop} style={{ ...side, color: tint ?? teamIconColor(value.color) }} />
    ) : (
      <HugeiconsIcon icon={ICONS[value.name]} strokeWidth={slot < 16 ? 1.75 : 1.5} {...crop} style={{ ...side, color: tint ?? iconColorCss(value.color) }} />
    );
  }
  return (
    <span aria-hidden className={cn("relative inline-flex shrink-0 items-center justify-center select-none", className)} style={side}>
      {value.kind === "emoji" ? (
        // An emoji this computer doesn't have can come out as several, so what goes far past the slot is cut.
        <span className="absolute -inset-1/8 flex items-center justify-center overflow-hidden leading-none">
          <span className="shrink-0 whitespace-nowrap" style={{ fontSize: EMOJI_TYPE, transform: `scale(${(inkFor(slot) / EMOJI_INK / EMOJI_TYPE).toFixed(4)})` }}>
            {value.emoji}
          </span>
        </span>
      ) : (
        <UploadGlyph id={value.id} style={pictureStyle(slot)} />
      )}
    </span>
  );
}

/**
 * A picture's size in a slot: a little less than a drawing's, since a full square looks larger, in
 * whole pixels that leave the same room on both sides.
 */
export function pictureStyle(slot: number): CSSProperties {
  const side = slot + 2 * Math.round((inkFor(slot) * 0.93 - slot) / 2);
  return { width: side, height: side, borderRadius: Math.round(side / 4) };
}

/** An uploaded picture on its own, as large as its classes or its style say. */
export function UploadGlyph({ id, className, style }: { id: string; className?: string; style?: CSSProperties }) {
  const workspaceId = useIconWorkspaceId();
  const src = useApiImage(workspaceId ? uploadUrl(env.apiUrl, workspaceId, id) : null);
  if (!src) return <span aria-hidden className={cn("inline-block shrink-0 bg-muted", className)} style={style} />;
  return <img src={src} alt="" aria-hidden draggable={false} className={cn("inline-block shrink-0 object-cover", className)} style={style} />;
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
