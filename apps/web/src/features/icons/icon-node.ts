/*
 * Which node an item's icon is kept on (contracts/icons-and-design-links.md, "Where it is saved"):
 * a project's on its folder, so its folder row and its project.md row show the same one; anything
 * else on its own node. Framework-free.
 */

/** The node whose icon a row shows: a project.md's folder, else the node itself. */
export function iconNodeId(node: { id: string; parentId: string | null }, role: string): string {
  return role === "project" && node.parentId ? node.parentId : node.id;
}
