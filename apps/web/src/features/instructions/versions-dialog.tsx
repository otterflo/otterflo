import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { ThingHistory } from "@/features/changes/thing-history";
import { storedChanges } from "@/features/guide/changes";
import { ShownChange } from "@/features/guide/shown-change";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { instructionVersionsQuery } from "./api";
import type { StoredScope } from "./types";

/**
 * What changed in the workspace's instructions, or in one's own, from Settings: the list and the change
 * that the Guide's History has, in a window.
 */
export function VersionsDialog({ open, onClose, scope, canEdit }: { open: boolean; onClose: () => void; scope: StoredScope; canEdit: boolean }) {
  const { workspace, me } = useActiveWorkspace();
  const versions = useQuery({ ...instructionVersionsQuery(workspace.id, scope), enabled: open });
  const [picked, setPicked] = useState<string | null>(null);
  const changes = useMemo(() => (versions.data ? storedChanges(scope, "the instructions", versions.data, me.user.id) : null), [versions.data, scope, me.user.id]);
  const change = changes?.find(({ key }) => key === picked) ?? changes?.[0] ?? null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[820px]">
        <DialogHeader>
          <DialogTitle>{scope === "personal" ? "Your instructions' history" : "History of the workspace's instructions"}</DialogTitle>
          <DialogDescription>Every change is kept. Bringing one back makes it the newest version.</DialogDescription>
        </DialogHeader>
        <div className="flex h-[min(480px,64dvh)] min-h-0 gap-5 max-sm:flex-col max-sm:gap-2">
          <div className="-mx-2.5 flex min-h-0 w-[300px] shrink-0 flex-col max-sm:h-2/5 max-sm:w-auto">
            <ThingHistory history={{ changes, failed: versions.isError, retry: () => void versions.refetch() }} selected={change?.key ?? null} onSelect={setPicked} />
          </div>
          <div className="@container/page min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
            {change ? <ShownChange key={change.key} change={change} onWentBack={() => setPicked(null)} canEdit={() => canEdit} /> : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
