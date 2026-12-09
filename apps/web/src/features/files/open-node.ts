import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode, isSkillNode } from "./display-name";

/*
 * What a node opens as: a design, or any file inside one, opens as its design (contracts/design.md,
 * "Where a design opens"). Where it opens, Files or Design, depends on where the person is
 * (shell/open-item.ts).
 */

/** The design a node is, or sits inside (its nearest design folder); null for anything else. */
export function designOf(state: TreeState, nodeId: string): TreeNode | null {
  const seen = new Set<string>();
  let node = getNode(state, nodeId);
  while (node && !seen.has(node.id)) {
    if (isDesignNode(node, state)) return node;
    seen.add(node.id);
    node = node.parentId ? getNode(state, node.parentId) : undefined;
  }
  return null;
}

/**
 * The skill a node is, or sits inside (its nearest skill folder: one holding SKILL.md); null for
 * anything else. Lists that show items, not their insides, show a skill's files as the skill.
 */
export function skillOf(state: TreeState, nodeId: string): TreeNode | null {
  const seen = new Set<string>();
  let node = getNode(state, nodeId);
  while (node && !seen.has(node.id)) {
    if (isSkillNode(node, state)) return node;
    seen.add(node.id);
    node = node.parentId ? getNode(state, node.parentId) : undefined;
  }
  return null;
}
