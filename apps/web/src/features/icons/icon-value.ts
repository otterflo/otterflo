/*
 * An item's icon as one short string (contracts/icons-and-design-links.md, "The value"), the same
 * in a task's front matter, design.json, the API and here:
 * - an emoji, as itself: "🎄";
 * - a named icon in one of eight colors: "icon:star:red" or "icon:of-star:red";
 * - an image uploaded in the workspace: "upload:<id>".
 * Anything else isn't an icon, and the item shows its type icon. Framework-free.
 */

import type { TeamIconName } from "@otterflo/ui/components/first-light-team-icon";
import { searchFolderIcons } from "./folder-catalog";
import { ICON_COLOR_KEYS, ICON_NAMES, type IconColorKey, type IconName } from "./icon-set";

export const MAX_ICON_LENGTH = 64;

type FolderIconKey = `of-${TeamIconName}`;
type StoredIconName = IconName | FolderIconKey;

export type ItemIconValue =
  | { kind: "emoji"; emoji: string }
  | { kind: "icon"; name: StoredIconName; color: IconColorKey }
  | { kind: "upload"; id: string };

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICTOGRAPHIC = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const LETTER_DIGIT_OR_SPACE = /[\p{L}\p{N}\s]/u;

const names = new Set<string>(ICON_NAMES);
for (const group of searchFolderIcons("")) {
  for (const [name] of group.icons) names.add(`of-${name}`);
}
const colors = new Set<string>(ICON_COLOR_KEYS);

/** The prefix distinguishes a folder mark from an older outline with the same name. */
export function isFolderIcon(name: StoredIconName): name is FolderIconKey {
  return name.startsWith("of-");
}

/** Team folders also use the new drawing for a legacy name, without rewriting it. */
export function folderIconName(name: StoredIconName): TeamIconName {
  return isFolderIcon(name) ? (name.slice(3) as TeamIconName) : name;
}

export function formatFolderIcon(name: TeamIconName, color: IconColorKey): string {
  return formatIcon({ kind: "icon", name: `of-${name}`, color });
}

/** Whether `text` is an emoji as the spec reads one: 1 to 16 characters, one an emoji, no letters, digits or spaces. */
export function isEmoji(text: string): boolean {
  const length = [...text].length;
  // Digits are allowed inside a keycap sequence only ("1️⃣"), which no picker here offers.
  return length >= 1 && length <= 16 && PICTOGRAPHIC.test(text) && !LETTER_DIGIT_OR_SPACE.test(text);
}

/** Reads an icon value; null for anything that isn't one (or names an icon this app doesn't know). */
export function parseIcon(value: string | null | undefined): ItemIconValue | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > MAX_ICON_LENGTH) return null;
  if (text.startsWith("icon:")) {
    const [, name, color] = text.split(":");
    if (!name || !color || text.split(":").length !== 3) return null;
    if (!NAME.test(name) || !names.has(name) || !colors.has(color)) return null;
    return { kind: "icon", name: name as StoredIconName, color: color as IconColorKey };
  }
  if (text.startsWith("upload:")) {
    const id = text.slice("upload:".length);
    return UUID.test(id) ? { kind: "upload", id: id.toLowerCase() } : null;
  }
  return isEmoji(text) ? { kind: "emoji", emoji: text } : null;
}

/** The value's string, as it is saved. */
export function formatIcon(icon: ItemIconValue): string {
  if (icon.kind === "emoji") return icon.emoji;
  if (icon.kind === "icon") return `icon:${icon.name}:${icon.color}`;
  return `upload:${icon.id}`;
}
