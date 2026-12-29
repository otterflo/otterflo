import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { useMounts } from "@/features/github/api";
import { mountAt } from "@/features/github/format";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { fileRole } from "./display-name";
import { TeamFolderSquare } from "./file-icon";
import { isPrivateRootId } from "./my-files";
import { NodeIcon } from "./node-icon";
import { useTeamsByRoot } from "./use-teams";

/**
 * Any folder's mark, as the tree draws it: its team's or Private's, a repo's, the icon someone
 * picked, or what the folder is (a project's, Tasks). `xs` is 14px, for chips and small lists.
 */
export function FolderMark({ folder, state, size = "sm" }: { folder: TreeNode; state: TreeState; size?: "sm" | "xs" }) {
  const { workspace } = useActiveWorkspace();
  const { byRoot } = useTeamsByRoot();
  const mounts = useMounts(workspace.id).data;
  const slot = size === "xs" ? 14 : 16;
  const className = size === "xs" ? "size-3.5" : undefined;
  if (isPrivateRootId(folder.id)) return <ColorIcon name="private" size={slot} />;
  if (folder.parentId === null) return <TeamFolderSquare team={byRoot.get(folder.id)} size={slot} />;
  if (mountAt(mounts, pathOf(state, folder.id))) return <RepoFolderIcon className={className} />;
  const role = fileRole(folder, state);
  return <ItemIcon nodeId={iconNodeId(folder, role)} size={size} fallback={<NodeIcon name={folder.name} role={role} className={className} />} />;
}
