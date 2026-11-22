import { TeamSquare, type TeamSquareSize } from "@otterflo/ui/components/team-square";
import {
  Briefcase01Icon,
  ChartIncreaseIcon,
  CustomerService01Icon,
  File02Icon,
  FileCodeIcon,
  FileEmpty02Icon,
  FileVideoIcon,
  FileZipIcon,
  Folder01Icon,
  GridTableIcon,
  Home01Icon,
  HugeiconsIcon,
  Image01Icon,
  LayoutTwoRowIcon,
  LegalDocument01Icon,
  Megaphone01Icon,
  Money03Icon,
  MusicNote01Icon,
  PaintBoardIcon,
  Pdf01Icon,
  SourceCodeIcon,
  UserGroupIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import type { Team } from "@/lib/api/types";
import { extensionOf } from "@/lib/files/media-types";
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

export function FolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={Folder01Icon} strokeWidth={strokeWidth} aria-hidden className={className} />;
}

/**
 * A team's icon. Teams don't carry one in the API yet, so it follows the team's name, as on the
 * Paper boards: General is the house, Marketing the megaphone, and so on.
 */
export function teamIcon(team: Pick<Team, "name" | "isGeneral">): IconSvgElement {
  if (team.isGeneral) return Home01Icon;
  const name = team.name.toLowerCase();
  if (/success|support|service|help/.test(name)) return CustomerService01Icon;
  if (/market|brand|growth|content|social/.test(name)) return Megaphone01Icon;
  if (/sales|revenue|deal|partner/.test(name)) return ChartIncreaseIcon;
  if (/dev|eng|code|platform|infra|product/.test(name)) return SourceCodeIcon;
  if (/data|analytic|insight|research/.test(name)) return LayoutTwoRowIcon;
  if (/design|creative|ux|ui\b/.test(name)) return PaintBoardIcon;
  if (/financ|account|billing|money/.test(name)) return Money03Icon;
  if (/legal|compliance|contract/.test(name)) return LegalDocument01Icon;
  if (/ops|operation|business/.test(name)) return Briefcase01Icon;
  return UserGroupIcon;
}

/** A team folder's square: its colour as a gradient with its icon. */
export function TeamFolderSquare({
  team,
  size = 16,
  className,
}: {
  team: Pick<Team, "name" | "isGeneral" | "color"> | null | undefined;
  size?: TeamSquareSize;
  className?: string;
}) {
  return (
    <TeamSquare
      color={team?.color}
      icon={team ? teamIcon(team) : UserGroupIcon}
      size={size}
      className={className}
    />
  );
}
