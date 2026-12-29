import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Delete02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { isOneItemFolder } from "./display-name";
import { isMyFilesRoot } from "./my-files";
import { peopleLosingShare, peopleText, sharedByMeQuery, type SharePerson } from "./shares";

/*
 * Deleting a file, folder or design asks first, the same way everywhere: from the tree's menu and
 * from the ··· in the bar above an open file. Who loses it is said: everyone in the team folder,
 * or only you in Private, and whoever you shared it with.
 */

/** For whom a deleted item goes away, as the question says it. */
export function goneFor({
  teamName,
  own,
  people,
}: {
  /** Null in a private root; empty where the folder has no name here. */
  teamName: string | null;
  /** It is in the person's own Private, not in what somebody shared with them. */
  own: boolean;
  /** Who it is shared with. */
  people: ReadonlyArray<Pick<SharePerson, "name">>;
}): string {
  if (teamName) return `for everyone in ${teamName}`;
  if (teamName === "" || !own) return "for everyone who can open it";
  return people.length > 0 ? `from Private, also for ${peopleText(people)}` : "from Private";
}

export function DeleteDialog({
  node,
  label,
  teamName,
  onClose,
  onDelete,
}: {
  node: TreeNode | null;
  /** The name shown for it (W74). */
  label: string;
  /** Null in the person's Private: nobody else sees it, but who they shared it with. */
  teamName: string | null;
  onClose: () => void;
  onDelete: (node: TreeNode) => Promise<void>;
}) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const [busy, setBusy] = useState(false);
  const mine = useQuery({ ...sharedByMeQuery(workspace.id), enabled: node !== null && teamName === null });
  const shown = useRef<{ folder: boolean; label: string; where: string } | null>(null);
  if (node) {
    const root = getNode(tree, node.rootId);
    const around = new Set(ancestorsOf(tree, node.id).map((folder) => folder.id));
    // Who has it, something in it, or a folder around it.
    const people = peopleLosingShare(mine.data, (id) => id === node.id || around.has(id) || ancestorsOf(tree, id).some((folder) => folder.id === node.id));
    // A design or a skill is one thing to people, not a folder.
    shown.current = { folder: node.kind === "folder" && !isOneItemFolder(node, tree), label, where: goneFor({ teamName, own: Boolean(root && isMyFilesRoot(root)), people }) };
  }
  // While it closes, the words stay those it had.
  const words = shown.current;
  return (
    <AlertDialog open={node !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete “{words?.label}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {words?.folder ? `The folder and everything in it go away ${words.where}.` : `It goes away ${words?.where}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={busy}
            onClick={async () => {
              if (!node) return;
              setBusy(true);
              try {
                await onDelete(node);
              } finally {
                setBusy(false);
              }
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
