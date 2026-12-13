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
import type { TreeNode } from "@/lib/tree/tree-state";

/*
 * Deleting a file, folder or design asks first, the same way everywhere: from the tree's menu and
 * from the ··· in the bar above an open file. Who loses it is said: everyone in the team folder,
 * or only you in Private.
 */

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
  /** Null in the person's Private: nobody else sees it. */
  teamName: string | null;
  onClose: () => void;
  onDelete: (node: TreeNode) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const shown = useRef<{ node: TreeNode; label: string; teamName: string | null } | null>(null);
  if (node) shown.current = { node, label, teamName };
  const current = node ?? shown.current?.node ?? null;
  // While it closes, the words stay those it opened with.
  const where = (shown.current?.teamName ?? null) === null ? "from Private" : `for everyone in ${shown.current!.teamName}`;
  return (
    <AlertDialog open={node !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete “{node ? label : shown.current?.label}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {current?.kind === "folder" ? `The folder and everything in it go away ${where}.` : `It goes away ${where}.`}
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
