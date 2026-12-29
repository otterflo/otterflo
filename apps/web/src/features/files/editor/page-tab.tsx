import { Suspense } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { lazyPart } from "@/lib/lazy-part";
import { useOwnTeams } from "@/features/side-panel/team-filter";
import { TeamFolderSquare } from "../file-icon";
import { isGuideTab, teamspaceOfTab } from "../page-tabs";
import { TabTop } from "./tab-top";

/*
 * The Guide and a team folder's page, open in Files (../page-tabs.ts) so the chat stays beside them:
 * their row in the list of open files, and the page itself, loaded when one opens.
 */

const GuidePage = lazyPart(() => import("@/features/guide/guide-page").then((module) => ({ default: module.GuidePage })));
const TeamspacePage = lazyPart(() => import("@/features/home/teamspace-page").then((module) => ({ default: module.TeamspacePage })));

/** A page's row in the list of open files. */
export function PageFileTab({
  id,
  active,
  preview = false,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** Opened by a single click, so the next one in a tree replaces it. */
  preview?: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const teamId = teamspaceOfTab(id);
  // One this person can't open stays without its name.
  const team = useOwnTeams().data?.find((each) => each.id === teamId) ?? null;
  const guide = isGuideTab(id);
  if (!guide && !teamId) return null;
  const label = guide ? "Guide" : (team?.name ?? "Team folder");
  return (
    <FileTab
      active={active}
      preview={preview}
      icon={guide ? <ColorIcon name={ROLE_DRAWINGS.memory} /> : <TeamFolderSquare team={team} />}
      label={label}
      title={guide ? "Guide" : team ? `${team.name} team folder` : undefined}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${label}`}
    />
  );
}

/** The page. Each draws its row on top itself, and this one until it has loaded. */
export function PageTabView({ id }: { id: string }) {
  const teamId = teamspaceOfTab(id);
  return (
    <Suspense
      fallback={
        <>
          <TabTop id={id} />
          <PageSkeleton />
        </>
      }
    >
      {isGuideTab(id) ? <GuidePage /> : teamId ? <TeamspacePage key={teamId} teamId={teamId} /> : null}
    </Suspense>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="mx-auto flex w-full max-w-[816px] flex-col gap-3 px-12 pt-6">
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-3.5 w-80 max-w-full" />
    </div>
  );
}
