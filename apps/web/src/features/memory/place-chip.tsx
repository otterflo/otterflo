import { useQuery } from "@tanstack/react-query";
import { HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { placeLabel } from "./model";
import type { MemoryScope, Named } from "./types";

/**
 * Where a memory lives, as a small gray chip (Paper 3XKH-0's scope lane): the teamspace's square
 * and name (a project's name on its teamspace's square), "Just for you" with the lock, or the
 * workspace's square and name.
 */
export function PlaceChip({ where, className }: { where: { scope: MemoryScope; team: Named | null; project: Named | null }; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const team = where.team ? teams.data?.find((item) => item.id === where.team!.id) : undefined;
  const mark =
    where.scope === "personal" ? (
      <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
    ) : where.scope === "workspace" ? (
      <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5 rounded-[4px] text-[8px]" />
    ) : (
      <TeamFolderSquare team={team ?? { name: where.team?.name ?? "", color: "indigo" }} size={14} />
    );
  return (
    <span className={cn("flex h-5.5 max-w-full min-w-0 items-center gap-1.5 rounded-sm bg-muted pr-2 pl-1 text-xs text-foreground", where.scope === "personal" && "pl-1.5", className)}>
      {mark}
      <span className="truncate">{placeLabel(where, workspace.name)}</span>
    </span>
  );
}
