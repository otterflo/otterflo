import { idFromSlug } from "@/lib/links";
import { childrenOf, nodeAtPath, sameName, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Which links in an agent's answer are this workspace's items (lib/links.ts has every address).
 * The MCP tools give each task, file, folder, design, project, chat, routine, database, table and
 * app account a `url` (apps/api/src/common/lib/app-links.ts), and agents are told to link what
 * they mention with it; a chat answer then shows each as a card or a chip (./chat-items.tsx).
 * Plain functions, so the tests need no DOM.
 */

/** An item a link points at, by what the address names: ids, never names. */
export type ItemRef =
  | { kind: "task"; taskId: string }
  | { kind: "project"; projectId: string }
  /** A file or a folder: the tree tells a design, a project's folder and a task's file apart. */
  | { kind: "node"; nodeId: string }
  | { kind: "chat"; chatId: string }
  | { kind: "routine"; routineId: string }
  /** A plugin: a database's page in Plugins. */
  | { kind: "database"; sourceId: string }
  /** A plugin: an app account's page in Plugins (in Settings › Plugins before 2026-12-06). */
  | { kind: "account"; accountId: string }
  | { kind: "table"; sourceId: string; tableId: string };

/** Where links count as the workspace's: the app's origin, and the workspace's slug in `/w/{slug}`. */
export interface LinkPlace {
  origin: string;
  slug: string;
}

/** At most this many cards and chips in one answer; the rest stay as they were written. */
export const MAX_ITEMS = 20;

/** A task's readable ID: `MKT-12` (a team key of 2 to 5 letters, as the API reads them). */
const TASK_ID = /^[A-Za-z]{2,5}-[0-9]{1,9}$/;

export const isTaskId = (value: string) => TASK_ID.test(value);

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** The item a workspace page shows, from the parts of its path after `/w/{slug}`; null for any other page. */
export function itemFromPath(parts: readonly string[]): ItemRef | null {
  const [first, second, third, fourth] = parts;
  switch (first) {
    case "tasks":
      // `/tasks/MKT-12` and `/tasks/MKT-12/{title}`; `/tasks/all`, `/tasks/projects` and `/tasks/teams/…` are lists.
      return second && isTaskId(second) && parts.length <= 3 ? { kind: "task", taskId: second.toUpperCase() } : null;
    case "projects":
      return withId(second, parts.length === 2, (projectId) => ({ kind: "project", projectId }));
    case "files":
      // `/files/{name}-{id}`, and a design's old preview address, `/files/{name}-{id}/preview`.
      return withId(second, parts.length === 2 || (parts.length === 3 && third === "preview"), (nodeId) => ({ kind: "node", nodeId }));
    // A design open in Design (`/design/{name}-{id}`); `/design` alone is the list.
    case "design":
      return withId(second, parts.length === 2, (nodeId) => ({ kind: "node", nodeId }));
    case "chats":
      return withId(second, parts.length === 2, (chatId) => ({ kind: "chat", chatId }));
    case "routines":
      // `/routines/{name}-{id}` and its `/edit`; `/routines/paused`, `/teams/…` and `/new` have no id.
      return withId(second, parts.length === 2 || (parts.length === 3 && third === "edit"), (routineId) => ({ kind: "routine", routineId }));
    case "plugins":
      // `/plugins/accounts/{handle}-{id}`: an app account; `/plugins/{name}-{id}`: a database.
      if (second === "accounts") return withId(third, parts.length === 3, (accountId) => ({ kind: "account", accountId }));
      return withId(second, parts.length === 2, (sourceId) => ({ kind: "database", sourceId }));
    case "tables":
      return withId(second, parts.length === 3 && Boolean(third), (sourceId) => ({ kind: "table", sourceId, tableId: third! }));
    case "settings":
      // An account's old address, in links from before 2026-12-06.
      return second === "plugins" && third === "accounts" ? withId(fourth, parts.length === 4, (accountId) => ({ kind: "account", accountId })) : null;
    default:
      return null;
  }
}

function withId(part: string | undefined, shaped: boolean, make: (id: string) => ItemRef): ItemRef | null {
  if (!shaped) return null;
  const id = idFromSlug(part);
  return id ? make(id) : null;
}

/**
 * The item a link points at, when it is a page of this workspace in this app: the same origin
 * (or a path), `/w/{slug}` of the current workspace, and an item's page. Links to another
 * workspace, another site or any other page are null: they stay links.
 */
export function itemFromHref(href: string | null | undefined, place: LinkPlace): ItemRef | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, place.origin);
  } catch {
    return null;
  }
  if (url.origin !== place.origin) return null;
  const parts = url.pathname.split("/").filter(Boolean).map(decode);
  if (parts[0] !== "w" || parts[1] !== place.slug) return null;
  return itemFromPath(parts.slice(2));
}

/** The app path of a link that names an item: what the router goes to (no origin). */
export function pathOfHref(href: string, origin: string): string {
  try {
    const url = new URL(href, origin);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}

// Fallbacks for agents that don't link ----------------------------------------------------

/** Task keys in running text: `MKT-1`, upper case, not inside a longer word or key. */
const TASK_KEYS = /(?<![\w-])([A-Z]{2,5})-([0-9]{1,9})(?![\w-])/g;

/**
 * Where running text names a task by its key whose prefix is one of the workspace's teams'
 * (`prefixes`, upper case). Whether each is a task the person can see is asked later.
 */
export function taskKeysIn(text: string, prefixes: ReadonlySet<string>): Array<{ start: number; end: number; key: string }> {
  if (!prefixes.size) return [];
  const found: Array<{ start: number; end: number; key: string }> = [];
  for (const match of text.matchAll(TASK_KEYS)) {
    if (!prefixes.has(match[1]!)) continue;
    found.push({ start: match.index, end: match.index + match[0].length, key: `${match[1]}-${Number(match[2])}` });
  }
  return found;
}

/** Inline code that is one task key of the workspace's, such as `MKT-1`: the key, else null. */
export function taskKeyOf(text: string, prefixes: ReadonlySet<string>): string | null {
  const keys = taskKeysIn(text.trim(), prefixes);
  return keys.length === 1 && keys[0]!.start === 0 && keys[0]!.end === text.trim().length ? keys[0]!.key : null;
}

/**
 * Inline code that may be a workspace path: `/Marketing/Tasks/MKT-1 Find….md`, `/Marketing/campaigns`.
 * The path with no trailing slash, or null. Whether it is a node the person can see is the tree's call.
 */
export function workspacePathOf(text: string): string | null {
  const path = text.trim().replace(/\/+$/, "");
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 1024 || /[\r\n]/.test(path)) return null;
  const parts = path.split("/").slice(1);
  return parts.length && parts.every((part) => part.length > 0 && part !== "." && part !== "..") ? path : null;
}

/** Where a path may start in running text: a slash that doesn't continue a word, a web address or another path. */
const PATH_START = /(?<![\p{L}\p{N}\p{M}/:.~_-])\/(?=[^\s/])/gu;

/** What may follow a name in a path: the text's end, a slash, or anything that isn't more of a name (a sentence's full stop too). */
const NAME_END = /^(?:$|\/|[^\p{L}\p{N}\p{M}_.-]|\.(?![\p{L}\p{N}]))/u;

/** The person's own root answers to both of its names (lib/tree/tree-state.ts, nodeAtPath). */
const PRIVATE_NAMES = ["Private", "My files"];

/**
 * Where running text names a file or a folder by its workspace path: `/Marketing/SEO/report.md`.
 * The tree says where each name ends, so names with spaces work and a path that isn't there stays
 * text. A path needs two names here: `/pricing` alone is more often a web page than a team folder.
 */
export function pathsIn(text: string, tree: TreeState): Array<{ start: number; end: number; node: TreeNode; path: string }> {
  if (!tree.loaded || !text.includes("/")) return [];
  const found: Array<{ start: number; end: number; node: TreeNode; path: string }> = [];
  let after = 0;
  for (const match of text.matchAll(PATH_START)) {
    if (match.index < after) continue;
    let end = match.index;
    let node: TreeNode | null = null;
    let depth = 0;
    while (text[end] === "/") {
      const next = longestName(text, end + 1, tree, node?.id ?? null);
      // Nothing by that name: a slash that ends the path ("/Marketing/SEO/ holds…"), or a path that isn't there.
      if (!next) {
        if (node && NAME_END.test(text.slice(end + 1)) && text[end + 1] !== "/") end += 1;
        else node = null;
        break;
      }
      node = next.node;
      end = next.end;
      depth += 1;
    }
    if (!node || depth < 2) continue;
    found.push({ start: match.index, end, node, path: text.slice(match.index, end).replace(/\/$/, "") });
    after = end;
  }
  return found;
}

/** The child of a folder whose name the text has at `at`: the longest one that ends there (`plan.md` before `plan`). */
function longestName(text: string, at: number, tree: TreeState, parentId: string | null): { node: TreeNode; end: number } | null {
  const names = childrenOf(tree, parentId).map((node) => ({ name: node.name, node }));
  if (parentId === null) {
    for (const name of PRIVATE_NAMES) {
      const node = nodeAtPath(tree, `/${name}`);
      if (node) names.push({ name, node });
    }
  }
  let best: { node: TreeNode; end: number } | null = null;
  for (const { name, node } of names) {
    const end = at + name.length;
    if ((best && end <= best.end) || !sameName(text.slice(at, end), name) || !NAME_END.test(text.slice(end))) continue;
    best = { node, end };
  }
  return best;
}

// Clicks ----------------------------------------------------------------------------------

/** What a click on an item says about where to open it. */
export interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/**
 * Whether a click opens the item here, with the router: a plain main-button click. ⌘ or Ctrl
 * (a new tab), Shift (a new window), Alt (download) and other buttons are the browser's.
 */
export function opensHere(event: ClickLike): boolean {
  return event.button === 0 && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
