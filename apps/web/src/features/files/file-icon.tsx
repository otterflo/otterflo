import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { TeamSquare, type TeamSquareSize } from "@otterflo/ui/components/team-square";
import { DesignActivityIcon } from "@otterflo/ui/lib/activity-icons";
import {
  File02Icon,
  FileCodeIcon,
  FileEmpty02Icon,
  FileVideoIcon,
  FileZipIcon,
  Folder01Icon,
  GridTableIcon,
  HugeiconsIcon,
  Image01Icon,
  MusicNote01Icon,
  Pdf01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { extensionOf } from "@/lib/files/media-types";
import { teamIconFor } from "@/lib/teams/team-icons";
import { fileKind } from "./file-kinds";
import { ICONS } from "@/features/icons/icon-set";
import { parseIcon } from "@/features/icons/icon-value";
import { IconGlyph } from "@/features/icons/item-icon";

const CODE = new Set([
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "cs", "php",
  "sh", "sql", "json", "yaml", "yml", "toml", "xml", "html", "css", "scss",
]);
const AUDIO = new Set(["mp3", "wav", "m4a", "ogg", "flac"]);
const VIDEO = new Set(["mp4", "mov", "webm", "mkv"]);
const ARCHIVE = new Set(["zip", "gz", "tar", "tgz", "7z", "rar"]);

/** The icon for a file (W04 tree): documents, sheets, images, PDFs, code. */
export function fileIcon(name: string, mediaType?: string | null): IconSvgElement {
  const extension = extensionOf(name);
  if (CODE.has(extension)) return FileCodeIcon;
  if (AUDIO.has(extension)) return MusicNote01Icon;
  if (VIDEO.has(extension)) return FileVideoIcon;
  if (ARCHIVE.has(extension)) return FileZipIcon;
  switch (fileKind(name, mediaType)) {
    case "markdown":
    case "text":
      return File02Icon;
    case "csv":
    case "tsv":
    case "xlsx":
      return GridTableIcon;
    case "image":
      return Image01Icon;
    case "pdf":
      return Pdf01Icon;
    default:
      return FileEmpty02Icon;
  }
}

/**
 * A file kind's color (docs/design.md, "File icons"): sheets green, PDFs red, images, video and
 * audio pink, code teal. Pages, text and other files have none, and stay the color around them.
 */
export function fileIconColor(name: string, mediaType?: string | null): string | null {
  const extension = extensionOf(name);
  if (CODE.has(extension)) return "text-file-code";
  if (AUDIO.has(extension) || VIDEO.has(extension)) return "text-file-media";
  if (ARCHIVE.has(extension)) return null;
  switch (fileKind(name, mediaType)) {
    case "csv":
    case "tsv":
    case "xlsx":
      return "text-file-sheet";
    case "image":
      return "text-file-media";
    case "pdf":
      return "text-file-pdf";
    default:
      return null;
  }
}

/** A folder's look: blue with a light fill. A tree's selected row fills it with its tint instead. */
export const FOLDER_COLOR = "text-folder [&_path]:fill-folder-fill";
/** A folder mark with a second stroke on it (a project's tick, a repo's commit): only the folder fills. */
export const FOLDER_MARK_COLOR = "text-folder [&_path:first-child]:fill-folder-fill";

/** A file's icon in its kind's color, which wins over a color the caller gives. */
export function FileIcon({
  name,
  mediaType,
  className,
  strokeWidth = 1.5,
}: {
  name: string;
  mediaType?: string | null;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <HugeiconsIcon
      icon={fileIcon(name, mediaType)}
      strokeWidth={strokeWidth}
      aria-hidden
      className={cn(className, fileIconColor(name, mediaType))}
    />
  );
}

/** How much a design's palette thickens at item size (16px), to read beside Hugeicons' item marks. */
export const DESIGN_ICON_STROKE_SCALE = 1.2;

/**
 * A design's mark (contracts/design.md, "In Files": a folder holding design.json, shown as one item;
 * 2026-12-08): Design's palette, the activity's own icon (`@otterflo/ui/lib/activity-icons`),
 * in the design color, at item size. `tone="plain"` leaves the color to the caller (the Designs
 * grid's placeholders, empty states). `strokeWidth` is ignored: the palette's weight is its own.
 */
export function DesignIcon({
  className,
  tone = "design",
  strokeScale = DESIGN_ICON_STROKE_SCALE,
  ...props
}: {
  className?: string;
  strokeWidth?: number;
  tone?: "design" | "plain";
  /** Large uses (a 36px placeholder) draw at the palette's own weight: 1. */
  strokeScale?: number;
  "data-icon"?: string;
}) {
  const { strokeWidth: _ignored, ...rest } = props as typeof props & { strokeWidth?: number };
  return (
    <ActivityIcon
      {...rest}
      icon={DesignActivityIcon}
      size={16}
      strokeScale={strokeScale}
      aria-hidden
      data-design-icon=""
      className={cn("size-4", className, tone === "design" && "text-file-design")}
    />
  );
}

export function FolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={Folder01Icon} strokeWidth={strokeWidth} aria-hidden className={cn(className, FOLDER_COLOR)} />;
}

/**
 * A team folder's square (contracts/icons-and-design-links.md, "Teamspaces"). With the team's own
 * icon (`customIcon`): an emoji or an uploaded image fills it, a curated icon draws white on the
 * team's color. Without one, the default: the team's color with its first letter. A team known
 * only by its color (no name) keeps its mark. Reads nothing: the team carries its icon.
 */
export function TeamFolderSquare({
  team,
  size = 16,
  plain = false,
  className,
}: {
  /** The team as the API has it: `customIcon` first, then its `name`'s initial, then its `icon` mark (lib/teams). */
  team: { icon?: string | null; customIcon?: string | null; name?: string | null; isGeneral?: boolean; color: Team["color"] } | null | undefined;
  size?: TeamSquareSize;
  /** Without its own icon, only the color (the 12 px dots of filters and result rows). */
  plain?: boolean;
  className?: string;
}) {
  const own = parseIcon(team?.customIcon);
  if (own?.kind === "icon") return <TeamSquare color={team?.color} icon={ICONS[own.name]} size={size} className={className} />;
  if (own) {
    return (
      <span
        aria-hidden
        className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden", className)}
        style={{ width: size, height: size, borderRadius: Math.round(size / 4), fontSize: Math.round(size * 0.8), lineHeight: 1 }}
      >
        {own.kind === "emoji" ? own.emoji : <IconGlyph value={own} size="sm" className="size-full rounded-none" />}
      </span>
    );
  }
  if (plain) return <TeamSquare color={team?.color} size={size} className={className} />;
  const initial = team?.name?.trim().charAt(0);
  if (initial) return <TeamSquare color={team?.color} initial={initial} size={size} className={className} />;
  return <TeamSquare color={team?.color} icon={teamIconFor(team)} size={size} className={className} />;
}
