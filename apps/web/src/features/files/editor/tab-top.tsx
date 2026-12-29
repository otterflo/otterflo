import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { useOwnTeams } from "@/features/side-panel/team-filter";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { TeamFolderSquare } from "../file-icon";
import { tabTitle } from "../files-about";
import { isGuideTab, teamspaceOfTab } from "../page-tabs";
import { FileTop } from "./file-bar";

/**
 * The row on top of what is open and isn't in the tree: the Guide, a team folder's page, a pull
 * request, a turn's changes. Also above a file while the tree loads, and above one that is gone.
 */
export function TabTop({ id, actions }: { id: string | null; actions?: ReactNode }) {
  const tree = useTreeState();
  const teamId = teamspaceOfTab(id);
  const teams = useOwnTeams().data ?? [];
  const label = (id && tabTitle(id, { tree, teams })) || (tree.loaded ? "File" : "");
  const icon = isGuideTab(id) ? <ColorIcon name={ROLE_DRAWINGS.memory} /> : teamId ? <TeamFolderSquare team={teams.find((team) => team.id === teamId)} /> : undefined;
  return <FileTop id={id} places={label ? [{ icon, label }] : []} actions={actions} />;
}
