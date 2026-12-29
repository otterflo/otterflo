import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { PanelRow } from "@otterflo/ui/components/panel-row";
import { HistoryIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { MyFilesSquare } from "@/features/files/from-chats";
import { MY_FILES } from "@/features/files/my-files";
import { ActivitySidePanel, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { PRIVATE, useHistoryFilter, whoLink, type HistoryWho } from "./address";
import { hasPrivateQuery } from "./api";

const WHO: ReadonlyArray<{ who: HistoryWho; label: string; icon: PartIcon }> = [
  { who: "everyone", label: "Everyone", icon: HistoryIcon },
  { who: "people", label: "People", icon: UserMultipleIcon },
  { who: "agents", label: "Agents", icon: <OtterFace size={18} /> },
];

const SECTIONS: readonly SidePanelSection[] = [{ id: "teamspaces", label: "Team Folders", Body: Folders, useVisible: useHasTeamFolders }];

/** What History shows: whose changes, and in which folder. */
export function HistorySidePanel() {
  const { filter } = useHistoryFilter();
  return (
    <ActivitySidePanel
      activity="history"
      title={<span className="truncate">History</span>}
      pinned={
        <PinnedRows>
          {WHO.map(({ who, label, icon }) => (
            <PinnedRow key={who} label={label} icon={icon} selected={filter.who === who} render={<Link {...whoLink(who)} activeOptions={{ exact: true, includeSearch: true }} />} />
          ))}
        </PinnedRows>
      }
      sections={SECTIONS}
    />
  );
}

/** Every folder's changes, or one team's. And the person's own, once there are some. */
function Folders() {
  const { workspace } = useActiveWorkspace();
  const { teams } = useHistoryFilter();
  const isPrivate = teams.chosen === PRIVATE;
  const { data: hasPrivate = false } = useQuery(hasPrivateQuery(workspace.id));
  return (
    <>
      <TeamFolders filter={teams} all="All folders" />
      {hasPrivate || isPrivate ? (
        <div className="px-2 pt-1">
          <PanelRow label={MY_FILES} icon={<MyFilesSquare size={16} />} selected={isPrivate} render={<Link {...teams.link(PRIVATE)} />} className="rounded-[9px] pl-7 [--row-gap:7px]" />
        </div>
      ) : null}
    </>
  );
}
