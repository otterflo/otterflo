import { getNode, pathOf, type TreeState } from "@/lib/tree/tree-state";
import { fileRole } from "@/features/files/display-name";
import { itemTitleOf, skillTitleOf } from "@/features/files/item-titles";
import { designOf, skillOf } from "@/features/files/open-node";
import type { SearchResult } from "./api";
import type { ResultGroup } from "./search-state";

/**
 * Search shows items, not their insides (as ⌘K does, features/files/search-items.ts): a file in a
 * design is the design, and a file in a skill the skill, unless the query is that file's exact
 * name (a SKILL.md result is always its skill, by its title: contracts/skills.md, "Search"); a
 * project's project.md is the project, named and placed as its folder; a memory file is its
 * place's memory ("Fernway memory"). Each item once, where its best file ranked.
 */
export function itemResults(results: readonly SearchResult[], state: TreeState, query: string): SearchResult[] {
  const exact = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const result of results) {
    const mapped = itemOf(result, state, exact);
    const key = mapped.kind === "file" && mapped.nodeId ? `node:${mapped.nodeId}` : null;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(mapped);
  }
  return out;
}

function itemOf(result: SearchResult, state: TreeState, exact: string): SearchResult {
  if (result.kind !== "file" || !result.nodeId) return result;
  const node = getNode(state, result.nodeId);
  if (!node) return result;
  const lower = node.name.toLowerCase();
  const design = designOf(state, node.id);
  if (design && design.id !== node.id && lower !== exact) {
    return { ...result, item: "design", nodeId: design.id, title: design.name, path: pathOf(state, design.id) ?? design.path };
  }
  const skill = design ? null : skillOf(state, node.id);
  if (skill && skill.id !== node.id && (lower === "skill.md" || lower !== exact)) {
    return { ...result, item: "skill", nodeId: skill.id, title: skillTitleOf(skill, state), path: pathOf(state, skill.id) ?? skill.path };
  }
  const role = fileRole(node, state);
  if (role === "project" && node.parentId) {
    const folder = getNode(state, node.parentId);
    if (folder) return { ...result, item: "project", iconNode: folder.id, title: folder.name, path: pathOf(state, folder.id) ?? folder.path };
  }
  if (role === "memory") return { ...result, item: "memory", title: itemTitleOf(node, state) };
  return result;
}

/** Every group's results as items. */
export function itemGroups(groups: readonly ResultGroup[], state: TreeState, query: string): ResultGroup[] {
  return groups.map((group) => (group.kind === "file" ? { ...group, results: itemResults(group.results, state, query) } : group));
}
