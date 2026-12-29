import type { TreeNode, TreeState } from "@/lib/tree/tree-state";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { useTaskFiles } from "@/features/tasks/task-files";
import { fileRole, isOneItemFolder } from "./display-name";
import { FolderMark } from "./folder-mark";
import { NodeIcon } from "./node-icon";

/**
 * What something in the tree is, 16px, as its row there draws it: the icon someone picked for it, else
 * its kind's. A task shows its status, a repo's or a project's folder the repo or the project.
 */
export function ThingIcon({ node, state }: { node: TreeNode; state: TreeState }) {
  const taskFiles = useTaskFiles();
  if (node.kind === "folder" && !isOneItemFolder(node, state)) return <FolderMark folder={node} state={state} />;
  const role = fileRole(node, state);
  return (
    <ItemIcon
      nodeId={iconNodeId(node, role)}
      fallback={<NodeIcon nodeId={node.id} name={node.name} mediaType={node.mediaType} role={role} status={role === "task" ? taskFiles.taskOf(node)?.status : null} />}
    />
  );
}
