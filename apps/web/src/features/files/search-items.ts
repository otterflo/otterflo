import { getNode, pathOf, type FileEntry, type TreeState } from "@/lib/tree/tree-state";
import { fileRole } from "./display-name";
import { itemTitleOf, skillTitleOf } from "./item-titles";
import { designOf, skillOf } from "./open-node";

/**
 * What a search lists for the files it finds (⌘K, Search): items, not their insides. A file in a
 * design is the design (its design.json, index.html, artboards), and a file in a skill the skill,
 * unless the query is that file's exact name (a SKILL.md is always its skill); a project's
 * project.md is the project, and a memory file its place's memory ("Fernway memory"). Each item
 * once, where its first file ranked.
 */
export interface SearchItem {
  /** The node to open: the design, the skill, or the file itself (a project's project.md opens its page). */
  node: FileEntry["node"];
  path: string;
  /** "design", "skill", "project" for a project's page, "memory" for a memory file, else the file's own role. */
  kind: "design" | "skill" | "project" | "memory" | "file";
  /** The name to show: the design's, the skill's title, the project's folder's, a memory's place, or null for the file's own. */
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
  const lower = entry.node.name.toLowerCase();
  const design = designOf(state, entry.node.id);
  if (design && design.id !== entry.node.id && lower !== exact) {
    return { node: design, path: pathOf(state, design.id) ?? design.path, kind: "design", name: design.name };
  }
  const skill = design ? null : skillOf(state, entry.node.id);
  if (skill && skill.id !== entry.node.id && (lower === "skill.md" || lower !== exact)) {
    return { node: skill, path: pathOf(state, skill.id) ?? skill.path, kind: "skill", name: skillTitleOf(skill, state) };
  }
  const role = fileRole(entry.node, state);
  if (role === "project" && entry.node.parentId) {
    const folder = getNode(state, entry.node.parentId);
    return { node: entry.node, path: entry.path, kind: "project", name: folder?.name ?? null };
  }
  if (role === "memory") return { node: entry.node, path: entry.path, kind: "memory", name: itemTitleOf(entry.node, state) };
  return { node: entry.node, path: entry.path, kind: "file", name: null };
}

