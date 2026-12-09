import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { TreeNode } from "@/lib/tree/tree-state";
import { SkillLoader } from "./skill-page";

/**
 * A skill in a tab of Home's workbench (the founder, 2026-12-08: "how come when I am editing
 * skills, the chat disappears?"): the skill folder's tab shows its page, so the chat stays beside
 * it as it does beside any file, on either side, resized, swapped, kept by Home. The folder's id
 * is the skill's (contracts/skills.md, "The index").
 */
export function SkillTab({ node }: { node: TreeNode }) {
  const { workspace } = useActiveWorkspace();
  return <SkillLoader key={node.id} workspaceId={workspace.id} workspaceName={workspace.name} skillId={node.id} fresh={false} inTab />;
}
