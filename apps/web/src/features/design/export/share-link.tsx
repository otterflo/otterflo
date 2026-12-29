import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Link01Icon, SquareLock02Icon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { isMyFilesRoot } from "@/features/files/my-files";
import { ShareItemDialog } from "@/features/files/share-item-dialog";
import { sharedByMeQuery, sharedWithMeQuery } from "@/features/files/shares";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode } from "@/lib/tree/tree-state";
import { whoCanOpen } from "./who-can-open";

/*
 * The first part of Share, the same for a drawing, a model and a circuit board: the address, and who can
 * open it. Those people are its folder's; one in the person's own Private they share with people here.
 */

const COPY_LINK_SHORTCUT = "mod+l";

export function ShareLink({ design, onPeople, children }: { design: { id: string; name: string }; onPeople: () => void; /** More to know, under it. */ children?: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const node = getNode(state, design.id);
  const team = node ? byRoot.get(node.rootId) : undefined;
  const root = node ? getNode(state, node.rootId) : undefined;
  const isMine = Boolean(root && isMyFilesRoot(root));
  const mine = useQuery({ ...sharedByMeQuery(workspace.id), enabled: isMine });
  const withMe = useQuery({ ...sharedWithMeQuery(workspace.id), enabled: !isMine && !team });
  const who = whoCanOpen({
    workspace: workspace.name,
    team,
    isMine,
    within: [design.id, ...ancestorsOf(state, design.id).map((folder) => folder.id)],
    mine: mine.data,
    withMe: withMe.data,
  });
  const link = urlIn(workspace.slug, at.design(design));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line-raised pr-1 pl-2">
        <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={link}>
          {link.replace(/^https?:\/\//, "")}
        </span>
        <Button
          variant="secondary"
          size="sm"
          shortcut={COPY_LINK_SHORTCUT}
          onClick={() =>
            void navigator.clipboard
              .writeText(link)
              .then(() => toast.success("Link copied"))
              .catch(() => toast.error("Couldn't copy the link"))
          }
        >
          Copy
        </Button>
      </div>
      {who ? (
        <div className="flex min-h-6 shrink-0 items-center gap-2">
          {team ? (
            <TeamFolderSquare team={team} size={16} />
          ) : (
            <HugeiconsIcon icon={isMine ? SquareLock02Icon : UserMultipleIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 text-sm text-foreground">{who.words}</span>
          {who.count ? <span className="shrink-0 text-xs text-muted-foreground">{who.count}</span> : null}
          {isMine ? (
            <Button variant="ghost" size="sm" onClick={onPeople}>
              Share with people
            </Button>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** The dialog behind "Share with people". It outlives the box it was opened from. */
export function useShareWithPeople(design: { id: string; name: string }): { ask: () => void; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  return { ask: () => setOpen(true), dialog: <ShareItemDialog node={design} open={open} onOpenChange={setOpen} /> };
}
