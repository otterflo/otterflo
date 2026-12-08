import { getNode, pathOf, type FileEntry, type TreeState } from "@/lib/tree/tree-state";
import { fileRole } from "./display-name";
import { designOf } from "./open-node";

/**
 * What a search lists for the files it finds (⌘K, Search): items, not their insides. A file in a
 * design is the design (its design.json, index.html, artboards), unless the query is that file's
 * exact name; a project's project.md is the project. Each item once, where its first file ranked.
 */
export interface SearchItem {
  /** The node to open: the design, or the file itself (a project's project.md opens its page). */
  node: FileEntry["node"];
  path: string;
  /** "design" for a design, "project" for a project's page, else the file's own role. */
  kind: "design" | "project" | "file";
  /** The name to show: the design's, the project's folder's, or null for the file's own. */
  name: string | null;
}

export function searchItems(entries: readonly FileEntry[], state: TreeState, query: string): SearchItem[] {
  const exact = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: SearchItem[] = [];
  for (const entry of entries) {
    const item = itemOf(entry, state, exact);
    if (seen.has(item.node.id)) continue;
    seen.add(item.node.id);
    out.push(item);
  }
  return out;
}

function itemOf(entry: FileEntry, state: TreeState, exact: string): SearchItem {
  const design = designOf(state, entry.node.id);
  if (design && design.id !== entry.node.id && entry.node.name.toLowerCase() !== exact) {
    return { node: design, path: pathOf(state, design.id) ?? design.path, kind: "design", name: design.name };
  }
  if (fileRole(entry.node, state) === "project" && entry.node.parentId) {
    const folder = getNode(state, entry.node.parentId);
    return { node: entry.node, path: entry.path, kind: "project", name: folder?.name ?? null };
  }
  return { node: entry.node, path: entry.path, kind: "file", name: null };
}
