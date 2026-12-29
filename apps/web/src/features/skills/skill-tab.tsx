import type { TreeNode } from "@/lib/tree/tree-state";
import { SkillLoader } from "./skill-page";

/** A skill that is open in Files, beside the chat, as any file is. Its folder's id is the skill's. */
export function SkillTab({ node }: { node: TreeNode }) {
  return <SkillLoader key={node.id} skillId={node.id} name={node.name} fresh={false} inTab />;
}
