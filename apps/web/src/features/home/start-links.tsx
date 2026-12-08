import { useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { openNewDesign } from "@/features/design/new-design/store";
import { NEW_PAGE_NAME } from "@/features/files/display-name";
import { freeName } from "@/features/files/tree-ops";
import { useCanWrite } from "@/features/files/use-teams";
import { useFileActions } from "@/features/files/use-file-actions";
import { tasksUi } from "@/features/tasks/tasks-ui";

/*
 * "Or start a Doc · Design · Task · Folder | Upload" under the ask box (3QSS-0), and "Or start in
 * Sales …" on a teamspace's page (3SGX-0): each makes the thing in the folder the page is about (the
 * person's Private folder on Home, the teamspace's folder on its page) and opens it.
 */

const link =
  "rounded-sm text-[13px] leading-[18px] font-medium text-foreground outline-none hover:text-primary focus-visible:text-primary disabled:pointer-events-none disabled:text-muted-foreground";

export function StartLinks({ lead, folderId, teamId, className }: { lead: string; folderId: string | null; teamId?: string | null; className?: string }) {
  const state = useTreeState();
  const actions = useFileActions();
  const canWrite = useCanWrite();
  const upload = useRef<HTMLInputElement>(null);
  const folder = folderId ? getNode(state, folderId) : undefined;
  const writable = Boolean(folder) && canWrite(folder!.rootId);
  const guard = (run: (parentId: string) => void) => () => {
    if (!folderId || !folder) return;
    if (!writable) {
      toast.error("You can read this folder, not change it.");
      return;
    }
    run(folderId);
  };

  return (
    <nav aria-label="Start something" className={cn("flex flex-wrap items-center justify-center gap-x-3.5 gap-y-2", className)}>
      <span className="text-[13px] leading-[18px] text-muted-foreground">{lead}</span>
      <button type="button" className={link} disabled={!folder} onClick={guard((parentId) => void actions.create(parentId, freeName(state, parentId, NEW_PAGE_NAME), "file"))}>
        Doc
      </button>
      <button type="button" className={link} disabled={!folder} onClick={guard((parentId) => openNewDesign(parentId))}>
        Design
      </button>
      <button type="button" className={link} onClick={() => tasksUi.openQuickCreate(teamId ? { teamId } : {})}>
        Task
      </button>
      <button type="button" className={link} disabled={!folder} onClick={guard((parentId) => void actions.create(parentId, freeName(state, parentId, "New folder"), "folder"))}>
        Folder
      </button>
      <span aria-hidden className="h-3.5 w-px bg-border" />
      <button type="button" className={cn(link)} disabled={!folder} onClick={guard(() => upload.current?.click())}>
        Upload
      </button>
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!folderId || picked.length === 0) return;
          void actions.upload(folderId, picked).then((nodes) => {
            if (nodes[0]) actions.open(nodes[0].id);
          });
        }}
      />
    </nav>
  );
}
