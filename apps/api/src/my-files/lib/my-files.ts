/*
 * My files and From chats (contracts/product-api.md, "My files and From chats"): each person's own
 * private root in a workspace, named "My files" for everyone, and the view of the chats' files they
 * can read. Framework-free.
 */

/** Every person root's name, so its paths are `/My files/…` for its person, their clients and their runs. */
export const MY_FILES = 'My files';

/** The view inside My files of the chats' files a person can read. */
export const FROM_CHATS = 'From chats';

/** Where what others shared with a person is, for them (contracts/person-shares.md). */
export const SHARED_WITH_YOU_FOLDER = 'Shared with you';

/** Names a team folder can't take (any case): they are everyone's own. */
export const RESERVED_ROOT_NAMES = [MY_FILES, FROM_CHATS, SHARED_WITH_YOU_FOLDER] as const;

/** Whether a team name is kept for everyone's own files. */
export const isReservedRootName = (name: string): boolean =>
  RESERVED_ROOT_NAMES.some((kept) => kept.normalize('NFC').toLowerCase() === name.trim().normalize('NFC').toLowerCase());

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

/** Whether a workspace path is in My files (`/My files` or below), any case. */
export const isMyFilesPath = (path: string): boolean => {
  const first = path.replace(/^\/+/, '').split('/')[0] ?? '';
  return first.normalize('NFC').toLowerCase() === MY_FILES.toLowerCase();
};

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
