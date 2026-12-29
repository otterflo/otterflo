import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { FILE_DRAWINGS, ROLE_DRAWINGS } from "@/features/icons/drawings";
import { folderIconName, parseIcon } from "@/features/icons/icon-value";
import { IconGlyph } from "@/features/icons/item-icon";
import { ownTeamLook, type IconTeam } from "@/features/icons/team-look";
import { fileIconKind } from "./file-icon-kind";

/** A type icon is a visual hint only. The editor decides what can be opened. */
export function FileIcon({ name, mediaType, className }: { name: string; mediaType?: string | null; className?: string }) {
  return <ColorIcon name={FILE_DRAWINGS[fileIconKind(name, mediaType)]} className={className} />;
}

/** A design, where its kind isn't known or doesn't matter (`KindMark` goes by the kind). */
export function DesignIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.design} className={className} />;
}

export function FolderIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.folder} className={className} />;
}

/** A team folder's icon: the one someone picked, or the team's own (features/icons/team-look.ts). */
export function TeamFolderSquare({ team, size = 16, className }: { team: IconTeam | null | undefined; size?: number; className?: string }) {
  const picked = parseIcon(team?.customIcon);
  if (!picked) return <ColorIcon name={ownTeamLook(team).icon} size={size} className={className} />;
  // A team folder draws the solid mark, also for an outline picked before there were any.
  const value = picked.kind === "icon" ? { ...picked, name: `of-${folderIconName(picked.name)}` as const } : picked;
  return <IconGlyph value={value} size={size} className={className} />;
}
