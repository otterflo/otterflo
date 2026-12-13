import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { BookOpen01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare } from "../file-icon";
import { isGuideTab, teamspaceOfTab } from "../page-tabs";

/*
 * The Guide and a teamspace's page as tabs in Home's workbench (../page-tabs.ts), so the chat
 * stays beside them: the tab on the editor's bar (the Guide's book and "Guide"; the teamspace's
 * square and its name), and the page under it, loaded when one opens.
 */

const GuidePage = lazy(() => import("@/features/guide/guide-page").then((module) => ({ default: module.GuidePage })));
const TeamspacePage = lazy(() => import("@/features/home/teamspace-page").then((module) => ({ default: module.TeamspacePage })));

/** A page's tab on the editor's bar. */
export function PageFileTab({
  id,
  active,
  preview = false,
  onKeep,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** The preview tab (italic, the next single click in a tree replaces it). */
  preview?: boolean;
  /** Double-click: the tab sticks. */
  onKeep?: () => void;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const teamId = teamspaceOfTab(id);
  const teams = useQuery({ ...teamsQuery(workspace.id), enabled: teamId !== null });
  const team = teamId ? (teams.data?.find((each) => each.id === teamId) ?? null) : null;
  const guide = isGuideTab(id);
  if (!guide && !teamId) return null;
  const label = guide ? "Guide" : (team?.name ?? "Team folder");
  return (
    <FileTab
      active={active}
      preview={preview}
      onDoubleClick={onKeep}
      icon={
        guide ? (
          <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.5} className="size-3.5 shrink-0" />
        ) : (
          <TeamFolderSquare team={team} size={16} className="size-3.5 rounded-[4px]" />
        )
      }
      label={label}
      title={guide ? "Guide" : team ? `${team.name} team folder` : undefined}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${label}`}
    />
  );
}

/** The page in its tab, without a drag row of its own: the tab bar is the window's top. */
export function PageTabView({ id }: { id: string }) {
  const teamId = teamspaceOfTab(id);
  return (
    <Suspense fallback={<PageSkeleton />}>
      {isGuideTab(id) ? <GuidePage /> : teamId ? <TeamspacePage key={teamId} teamId={teamId} /> : null}
    </Suspense>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="mx-auto flex w-full max-w-[864px] flex-col gap-4 px-8 pt-12">
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
  );
}
