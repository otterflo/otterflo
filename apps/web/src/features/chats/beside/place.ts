import { activeActivityId, type ActivityStaticData } from "@/shell/activity";
import { idFromSlug, workspaceRelativePath } from "@/lib/links";

/*
 * Which chat is on screen, and whether a page has its own part of the window beside it. The address
 * says it, and nothing else does: `?chat=` beside a page, the path on Chats. Everything that has to
 * know asks here: the chat itself, its keys, Stop, and the notices that stay quiet about the chat
 * you are looking at. The chats you had open are only remembered (../recent-chats.ts).
 */

/** A chat nobody has written in yet: `?chat=new`, or `/chats` alone. */
export const NEW_CHAT = "new";

export interface Place {
  /** The workspace's id; its name in the address where only that is known. */
  workspace: string | null;
  /** The section: an activity's id (shell/activity.ts). */
  section: string | null;
  /** The chat on screen: its id, `NEW_CHAT`, or null for none. */
  chat: string | null;
  /** The page has a part of the window. False while the chat has all of it. */
  page: boolean;
  /** This is Home's own page, or the chat that took its place. Nothing stands beside a chat here. */
  homePage?: true;
}

/** What an address says, whether it comes from what is on screen or from where a link leads. */
export interface Address {
  workspace: string | null;
  section: string | null;
  /** The path past `/w/{workspace}`. */
  path: string;
  params: Readonly<Record<string, string | undefined>>;
  search: Readonly<Record<string, unknown>>;
}

/** The chat an address names: an id, `new`, or null for anything else (`?chat=nonsense`). */
export function chatIn(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value === NEW_CHAT ? NEW_CHAT : idFromSlug(value);
}

/**
 * The place an address is. On Home's own address a chat has the width to itself, unless a tab
 * without an address of its own is open there (`homeHasTab`: a repo's file at a branch).
 */
export function placeOf(address: Address, homeHasTab: boolean): Place {
  const { workspace, section, path, params, search } = address;
  if (section === "chats") return { workspace, section, chat: idFromSlug(params.chat) ?? NEW_CHAT, page: typeof search.file === "string" && search.file !== "" };
  const chat = chatIn(search.chat);
  if (section === "files" && path === "/" && !homeHasTab) return { workspace, section, chat, page: chat === null, homePage: true };
  return { workspace, section, chat, page: true };
}

/** The parts of a route's match this reads; the router's own has more. */
interface MatchLike {
  pathname: string;
  params: unknown;
  search: unknown;
  staticData?: ActivityStaticData;
  context?: unknown;
}

/** What the matched routes say: the section, and the workspace the address resolved to (router.tsx, `resolveWorkspace`). */
export function addressOf(matches: readonly MatchLike[]): Address {
  const last = matches[matches.length - 1];
  const params = (last?.params ?? {}) as Record<string, string | undefined>;
  const gate = (last?.context as { gate?: { workspaceId?: string } } | undefined)?.gate;
  return {
    workspace: gate?.workspaceId ?? params.workspace ?? null,
    section: activeActivityId(matches),
    path: workspaceRelativePath(last?.pathname ?? "/"),
    params,
    search: (last?.search ?? {}) as Record<string, unknown>,
  };
}
