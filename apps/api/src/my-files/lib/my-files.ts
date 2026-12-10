/*
 * Private (was My files) and From chats (contracts/product-api.md, "Private and From chats"): each
 * person's own private root in a workspace, named "Private" for everyone, and the view of the
 * chats' files they can read. Framework-free.
 */
import { nameKey } from '../../common/lib/name-key.js';

/**
 * Every person root's name since 2026-12-08, so its paths are `/Private/…` for its person, their
 * clients and their runs. A workspace with a team folder of that name from before keeps the old
 * name for everyone's own (`personRootName`).
 */
export const MY_FILES = 'Private';

/** The person roots' name before 2026-12-08. Paths with it (`/My files/plan.md`) still find them: the storage service answers to both. */
export const OLD_MY_FILES = 'My files';

/** The view inside Private of the chats' files a person can read. */
export const FROM_CHATS = 'From chats';

/** The side panel's Favorites, and Shared with you: Otterflo's own folders at the top of a drive or a workspace folder. */
export const FAVORITES = 'Favorites';
export const SHARED_WITH_YOU = 'Shared with you';
/** Where a Mac shows the workspace's own skills, generated at the top of its folder (contracts/skills.md, "On a Mac"). */
export const SKILLS_TOP = 'Skills';

/**
 * Names a team folder can't take (any case): they are Otterflo's own folders. A team that took
 * one before it was kept keeps it: for "Private" its workspace's own roots stay "My files"
 * (`personRootName`); "Favorites" and "Shared with you" show on the Mac as "<name> (team)".
 */
export const RESERVED_ROOT_NAMES = [MY_FILES, OLD_MY_FILES, FROM_CHATS, FAVORITES, SHARED_WITH_YOU, SKILLS_TOP] as const;

/** Why a team can't take one of them. */
export const RESERVED_ROOT_NAME_MESSAGE = "That name is kept for Otterflo's own folders: Private, Favorites, Shared with you, Skills and From chats.";

/** A person root's name in a workspace: "Private", or "My files" where a team folder took "Private" before it was kept. */
export const personRootName = (teamTookPrivate: boolean): string => (teamTookPrivate ? OLD_MY_FILES : MY_FILES);

/** Whether a team name is kept for Otterflo's own folders, compared as the storage service compares names. */
export const isReservedRootName = (name: string): boolean => RESERVED_ROOT_NAMES.some((kept) => nameKey(kept) === nameKey(name.trim()));

/**
 * What happens to someone's My files when they leave the workspace (or are removed): the one place
 * this is decided (the founder may change it; 2026-11-30).
 *
 * - `false` (now): it is archived, and nobody can open it, owners included. Joining again starts an
 *   empty My files.
 * - `true`: it is kept as it is, still reached by nobody, so an owner's recovery (or the person's
 *   return to the same files) can be built on it. Its bytes keep counting.
 */
export const KEEP_MY_FILES_OF_PEOPLE_WHO_LEAVE = false;

/** How other readers of a shared chat see a person's My files: "Alex Morgan's files". */
export const filesOf = (personName: string): string => `${personName.trim() || 'Someone'}'s files`;

/** Whether a path's first name is a person root's, by either of its names, compared as the storage service compares names. */
export const isMyFilesName = (name: string): boolean => {
  const key = nameKey(name);
  return key === nameKey(MY_FILES) || key === nameKey(OLD_MY_FILES);
};

/** Whether a workspace path is in the person's own files (`/Private` or below, or `/My files` from before), any case. */
export const isMyFilesPath = (path: string): boolean => isMyFilesName(path.replace(/^\/+/, '').split('/')[0] ?? '');

/** What a chat run's agent is told when its person let it reach their own files. */
export const MY_FILES_NOTE = `The person's own files are at /${MY_FILES} (only they can see them). Read them when the request needs them.`;

/** At most this many chats' roots in one From chats token; older chats open with their own token. */
export const FROM_CHATS_LIMIT = 100;

/**
 * From chats' folder names: each chat's title ("New chat" without one), with " (2)", " (3)"… for
 * chats of the same title, oldest first. Names compare without case, as the storage service's do.
 */
export function fromChatsFolderNames(chats: ReadonlyArray<{ chatId: string; title: string | null; createdAt: Date }>): Map<string, string> {
  const oldestFirst = [...chats].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.chatId.localeCompare(b.chatId));
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const chat of oldestFirst) {
    const base = folderName(chat.title);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    taken.add(name.toLowerCase());
    names.set(chat.chatId, name);
  }
  return names;
}

/** A chat title as a folder name: no slashes or control characters, never empty, at most 120 characters. */
function folderName(title: string | null): string {
  // eslint-disable-next-line no-control-regex
  const clean = (title ?? '').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  return clean && clean !== '.' && clean !== '..' ? clean : 'New chat';
}
