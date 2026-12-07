import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { VersionGroupLabel, VersionList, VersionRow } from "@otterflo/ui/components/version-history";
import { Cancel01Icon, HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { versionsQuery } from "../content";
import { groupVersions, versionTime } from "../history";
import { useRunLeads } from "@/features/swarms/run-leads";

/**
 * The history drawer (W05): 280 wide at the editor's right. Every version, grouped by day and by
 * who made it. Click a row, or arrow to it and press Enter, to look at that version; Rewind (on
 * hover or keyboard focus) brings it back as a new version.
 */
export function HistoryDrawer({
  storage,
  workspaceId,
  node,
  viewing,
  rewinding,
  onView,
  onRewind,
  onClose,
}: {
  storage: StorageClient;
  workspaceId: string;
  node: TreeNode;
  /** The version in view; null for the newest. */
  viewing: number | null;
  /** The version being restored, while it runs. */
  rewinding: number | null;
  onView: (version: number | null) => void;
  onRewind: (version: number) => void;
  onClose: () => void;
}) {
  const latest = node.version ?? null;
  const versions = useQuery(versionsQuery(storage, workspaceId, node.id, latest));
  // An agent another agent started says so: "OpenCode, started by Claude Code for Alex" (features/swarms).
  const leadOf = useRunLeads(useMemo(() => (versions.data ?? []).map((version) => (version.createdBy.agent ? version.createdBy.runId : null)), [versions.data]));
  const sections = useMemo(() => groupVersions(versions.data ?? [], new Date(), leadOf), [versions.data, leadOf]);
  const current = viewing ?? latest;
  // Tab reaches the row in view, or the newest when the one in view sits inside a group.
  const rows = sections.flatMap((section) => section.groups);
  const tabbable = rows.some((group) => group.version === current) ? current : (rows[0]?.version ?? null);

  return (
    <aside aria-label="Version history" className="flex w-[280px] shrink-0 flex-col border-l border-border bg-sidebar px-2">
      <div className="flex h-8 shrink-0 items-center gap-2 pl-1.5">
        <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
        <span className="flex-1 text-sm font-semibold">History</span>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Close history" onClick={onClose} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Close history</TooltipContent>
        </Tooltip>
      </div>
      <VersionList aria-label="Versions" className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto pb-3">
        {versions.isPending ? (
          <div className="flex flex-col gap-3 px-1.5 pt-3" aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex items-center gap-2">
                <Skeleton className="size-5" />
                <Skeleton className="h-2.5 w-36" />
              </div>
            ))}
          </div>
        ) : versions.isError ? (
          <p className="px-1.5 pt-3 text-xs text-muted-foreground">Couldn't load the history.</p>
        ) : (
          sections.map((section, sectionIndex) => (
            <div key={section.label} className="flex flex-col">
              <VersionGroupLabel first={sectionIndex === 0}>{section.label}</VersionGroupLabel>
              {section.groups.map((group) => {
                const isCurrent = group.version === latest;
                return (
                  <VersionRow
                    key={group.version}
                    author={group.author}
                    agent={group.agent}
                    detail={group.summary}
                    time={versionTime(group.createdAt)}
                    selected={current === group.version}
                    tabbable={tabbable === group.version}
                    onSelect={() => onView(isCurrent ? null : group.version)}
                    onRewind={isCurrent ? undefined : () => onRewind(group.version)}
                    rewinding={rewinding === group.version}
                    title={`Version ${group.version}`}
                  />
                );
              })}
            </div>
          ))
        )}
      </VersionList>
    </aside>
  );
}
