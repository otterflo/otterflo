import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { versionsQuery } from "../content";
import { versionTime } from "../history";
import { authorWithLead } from "@/features/swarms/activity";
import { useRunLeads } from "@/features/swarms/run-leads";

/** Looking at an older version: who made it, and the way back. */
export function ViewingVersion({
  node,
  storage,
  workspaceId,
  version,
  className,
  onBack,
  onRewind,
}: {
  node: TreeNode;
  storage: StorageClient;
  workspaceId: string;
  version: number;
  className?: string;
  onBack: () => void;
  onRewind: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const versions = useQuery(versionsQuery(storage, workspaceId, node.id, node.version ?? null));
  const info = versions.data?.find((item) => item.version === version);
  const leadOf = useRunLeads([info?.createdBy.agent ? info.createdBy.runId : null]);
  return (
    <div className={cn("flex h-9 shrink-0 items-center gap-2 border-y border-border bg-muted/50", className)}>
      <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Version {version}</span>
        {info ? ` · ${authorWithLead(info.createdBy, leadOf(info.createdBy.runId))} · ${versionTime(info.createdAt)}` : null}
      </span>
      <Button size="sm" variant="ghost" onClick={onBack}>
        Back to latest
      </Button>
      <Button
        size="sm"
        variant="outline"
        shortcut="mod+backspace"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          await onRewind();
          setBusy(false);
        }}
      >
        Rewind to this
      </Button>
    </div>
  );
}
