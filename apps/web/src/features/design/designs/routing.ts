import { at, designParam, idFromSlug, workspaceRelativePath, workspaceSlugOf, type Target } from "@/lib/links";
import type { TrailEntry } from "@/lib/navigation-trail";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import { designOf } from "@/features/files/open-node";
import { designFiles } from "../model/design-files";
import { isBrandKit } from "./brand-kits";

/*
 * A design's address in Design (contracts/web-addresses.md; contracts/design.md, "Where a design
 * opens"): where a Design address belongs, and the way back, the page this tab came from (read
 * from its trail, lib/navigation-trail.ts) and what to call it on the back button. Plain
 * functions, so the tests need no router.
 */

/**
 * Where a Design address belongs once the tree is loaded (contracts/web-addresses.md,
 * "Redirects"): null when it shows its design or its brand kit as it is; else the address to replace
 * it with. A file inside a design opens its design, any other node its file address, and a name that
 * is out of date is put right. An id the tree doesn't have stays (the page says so).
 */
export function designRedirect(state: TreeState, param: string | undefined): Target | null {
  const id = idFromSlug(param);
  const node = id ? getNode(state, id) : undefined;
  if (!node) return null;
  const design = designOf(state, node.id) ?? (isBrandKit(state, node.id) ? node : undefined);
  if (!design) return at.file(node);
  if (design.id !== node.id || param !== designParam(design)) return at.design(design);
  return null;
}

/** What a design's address can ask for beside the design. */
export interface DesignSearch {
  /** The artboard to show, by its id or its file's node id. It leaves the address once it shows. */
  artboard?: string;
}

export function validateDesignSearch(search: Record<string, unknown>): DesignSearch {
  return { artboard: typeof search.artboard === "string" && /^[A-Za-z0-9-]{1,64}$/.test(search.artboard) ? search.artboard : undefined };
}

/** The artboard's file a Design address names, when it leads to the design around it; else null. */
export function artboardIn(state: TreeState, param: string | undefined): string | null {
  const id = idFromSlug(param);
  const node = id ? getNode(state, id) : undefined;
  if (!node || node.kind !== "file") return null;
  const design = designOf(state, node.id);
  return design && designFiles(state, design.id).artboards.some((artboard) => artboard.node.id === node.id) ? node.id : null;
}

export type OriginKind =
  | "files"
  | "chat"
  | "chats"
  | "search"
  | "inbox"
  | "task"
  | "work"
  | "project"
  | "design"
  | "designs"
  | "routines"
  | "plugins"
  | "settings"
  | "page";

export interface DesignOrigin {
  /** Where the back button goes: a path with its query, as the tab showed it. */
  href: string;
  kind: OriginKind;
  /** The button's words: "Files", "Search", "MKT-12". */
  label: string;
  /** The item that page shows, when its address names one: a chat's or another design's id. */
  id?: string;
}

/** A task's readable ID, as addresses carry it: `MKT-12`. */
const TASK_ID = /^[A-Za-z]{2,5}-[0-9]{1,9}$/;

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** What a page inside a workspace is (`rest` is its path after `/w/{slug}`), for the back button. */
export function placeOf(rest: string): Omit<DesignOrigin, "href"> {
  const [first, second] = rest.split("/").filter(Boolean).map(safeDecode);
  switch (first) {
    case undefined:
    case "files":
    case "tables":
    case "map":
      return { kind: "files", label: "Home" };
    case "chats": {
      const id = idFromSlug(second);
      return id ? { kind: "chat", label: "Chat", id } : { kind: "chats", label: "Chats" };
    }
    case "search":
      return { kind: "search", label: "Search" };
    case "inbox":
      return { kind: "inbox", label: "Inbox" };
    case "tasks":
      return second && TASK_ID.test(second) ? { kind: "task", label: second.toUpperCase() } : { kind: "work", label: "Tasks" };
    case "projects":
      return { kind: "project", label: "Project" };
    case "design": {
      const id = idFromSlug(second);
      return id ? { kind: "design", label: "Design", id } : { kind: "designs", label: "Designs" };
    }
    case "routines":
      return { kind: "routines", label: "Routines" };
    case "plugins":
      return { kind: "plugins", label: "Plugins" };
    case "settings":
      return { kind: "settings", label: "Settings" };
    default:
      return { kind: "page", label: "Back" };
  }
}

/**
 * Where a design's back button goes: the newest page in the tab's trail that isn't this design in
 * Design (its address under any name, `isThisDesign`). Files showing it counts: Open in Designs
 * goes back to the design in Files. Null when that page is outside the workspace or there is
 * none: the design came from a link from outside, and the button goes to every design instead.
 */
export function designOrigin(
  trail: readonly TrailEntry[],
  here: { workspaceSlug: string; isThisDesign: (nodeId: string) => boolean },
): DesignOrigin | null {
  for (let index = trail.length - 1; index >= 0; index--) {
    const entry = trail[index]!;
    if (workspaceSlugOf(entry.pathname) !== here.workspaceSlug) return null;
    const rest = workspaceRelativePath(entry.pathname);
    const parts = rest.split("/").filter(Boolean);
    if (parts.length === 2 && parts[0] === "design") {
      const id = idFromSlug(safeDecode(parts[1]!));
      if (id && here.isThisDesign(id)) continue;
    }
    return { href: entry.href, ...placeOf(rest) };
  }
  return null;
}
