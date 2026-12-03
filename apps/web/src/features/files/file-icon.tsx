import { TeamSquare, type TeamSquareSize } from "@otterflo/ui/components/team-square";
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
  ShapesIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import type { Team } from "@/lib/api/types";
import { extensionOf } from "@/lib/files/media-types";
import { teamIconFor } from "@/lib/teams/team-icons";
import { fileKind } from "./file-kinds";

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
  return <HugeiconsIcon icon={fileIcon(name, mediaType)} strokeWidth={strokeWidth} aria-hidden className={className} />;
}

/** A design (contracts/design.md, "In Files"): a folder holding design.json, shown as one item. */
export function DesignIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={ShapesIcon} strokeWidth={strokeWidth} aria-hidden className={className} />;
}

export function FolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={Folder01Icon} strokeWidth={strokeWidth} aria-hidden className={className} />;
}

/** A team folder's square: its color as a gradient with its icon. */
export function TeamFolderSquare({
  team,
  size = 16,
  className,
}: {
  /** The team as the API has it: its `icon` picks the mark (lib/teams), never its name. */
  team: { icon?: string | null; isGeneral?: boolean; color: Team["color"] } | null | undefined;
  size?: TeamSquareSize;
  className?: string;
}) {
  return <TeamSquare color={team?.color} icon={teamIconFor(team)} size={size} className={className} />;
}
