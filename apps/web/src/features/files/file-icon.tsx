import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { FirstLightTeamIcon, type TeamIconName } from "@otterflo/ui/components/first-light-team-icon";
import { TeamSquare, type TeamSquareSize } from "@otterflo/ui/components/team-square";
import { DesignActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { FirstLightFileIcon, type FirstLightFileKind } from "@otterflo/ui/components/first-light-file-icon";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { fileIconKind } from "./file-icon-kind";
import { teamIconColor } from "@/features/icons/icon-set";
import { folderIconName, parseIcon } from "@/features/icons/icon-value";
import { IconGlyph } from "@/features/icons/item-icon";

// The small, two-tone marks use the theme's file colors as accents. Keep their
// main silhouettes distinct in themes that give several types the same accent.
const accents: Partial<Record<FirstLightFileKind, string>> = {
  csv: "text-file-sheet",
  spreadsheet: "text-file-sheet",
  pdf: "text-file-pdf",
  audio: "text-file-media",
  video: "text-file-media",
  image: "text-file-media",
  design: "text-file-design",
  json: "text-file-code",
  xml: "text-file-code",
  code: "text-file-code",
  javascript: "text-file-code",
  typescript: "text-file-code",
  python: "text-file-code",
  css: "text-file-code",
  html: "text-file-code",
  terminal: "text-file-code",
};

function accent(kind: FirstLightFileKind, name: string) {
  // Extensionless build commands keep the neutral accent.
  return kind === "code" && !name.includes(".") ? null : accents[kind] ?? null;
}

export function fileIconColor(name: string, mediaType?: string | null): string | null {
  return accent(fileIconKind(name, mediaType), name);
}

/** A folder's look: blue with a light fill. A tree's selected row fills it with its tint instead. */
export const FOLDER_COLOR = "text-folder [&_path]:fill-folder-fill";
/** A folder mark with a second stroke on it (a project's tick, a repo's commit): only the folder fills. */
export const FOLDER_MARK_COLOR = "text-folder [&_path:first-child]:fill-folder-fill";

/** A type icon is a visual hint only. The editor decides what can be opened. */
export function FileIcon({ name, mediaType, className }: {
  name: string;
  mediaType?: string | null;
  className?: string;
  /** Accepted for compatibility with outline icons. Filled marks scale as a whole. */
  strokeWidth?: number;
}) {
  const kind = fileIconKind(name, mediaType);
  const color = accent(kind, name);
  return <FirstLightFileIcon kind={kind} className={cn(className, color, color && "[--file-accent:currentColor]")} />;
}

/** How much a design's palette thickens at item size (16px), to read beside Hugeicons' item marks. */
export const DESIGN_ICON_STROKE_SCALE = 1.2;

/** Use the pen nib for files and the outline palette for plain controls and placeholders. */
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
  if (tone === "design") {
    return <FirstLightFileIcon {...rest} data-design-icon="" kind="design" className={cn("size-4", className, "text-file-design [--file-accent:currentColor]")} />;
  }
  return (
    <ActivityIcon
      {...rest}
      icon={DesignActivityIcon}
      size={16}
      strokeScale={strokeScale}
      aria-hidden
      data-design-icon=""
      className={cn("size-4", className)}
    />
  );
}

export function FolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={Folder01Icon} strokeWidth={strokeWidth} aria-hidden className={cn(className, FOLDER_COLOR)} />;
}

// The API's default team symbols are separate from the names a person can pick.
const TEAM_MARKS = new Map<string, TeamIconName>([
  ["home", "home"],
  ["megaphone", "megaphone"],
  ["chart", "chart"],
  ["code", "code"],
  ["data", "database"],
  ["support", "headset"],
  ["design", "palette"],
  ["money", "bank"],
  ["legal", "scales"],
  ["briefcase", "briefcase"],
  ["people", "people"],
]);

// The gradient endpoints are too pale or too dark to stand alone at 16px.
const TEAM_INK: Record<Team["color"], string> = {
  indigo: "light-dark(#5128D8, #A99AFF)",
  violet: "light-dark(#9224CC, #D796FF)",
  magenta: "light-dark(#CB238B, #FF8ECC)",
  red: "light-dark(#DC3644, #FF8686)",
  orange: "light-dark(#CC5816, #FFA267)",
  saffron: "light-dark(#A87008, #FFD24D)",
};

/** The team's chosen mark, or the symbol assigned by the API in the team's color. */
export function TeamFolderSquare({
  team,
  size = 16,
  plain = false,
  className,
}: {
  team: { icon?: string | null; customIcon?: string | null; name?: string | null; isGeneral?: boolean; color: Team["color"] } | null | undefined;
  size?: TeamSquareSize;
  /** Without its own icon, only the color (the 12 px dots of filters and result rows). */
  plain?: boolean;
  className?: string;
}) {
  const own = parseIcon(team?.customIcon);
  if (own?.kind === "icon") {
    return <FirstLightTeamIcon name={folderIconName(own.name)} size={size} className={className} style={{ color: teamIconColor(own.color) }} aria-hidden />;
  }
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
  const name = TEAM_MARKS.get(team?.icon ?? "") ?? (team?.isGeneral ? "home" : "people");
  const color = TEAM_INK[team?.color ?? "indigo"];
  return <FirstLightTeamIcon name={name} size={size} className={className} style={{ color }} aria-hidden />;
}
