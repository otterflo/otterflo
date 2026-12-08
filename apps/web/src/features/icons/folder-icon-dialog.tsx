import { toast } from "@otterflo/ui/components/sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { IconPickerPanel } from "./icon-picker";
import { useNodeIcon, useSetIcon } from "./queries";

/**
 * A folder's icon (a tree row's menu › Change icon…): the picker in a small dialog, since a plain
 * folder has no page header of its own. The icon is kept like any item's (contracts/icons-and-design-links.md).
 */
export function FolderIconDialog({ folder, onClose }: { folder: { id: string; name: string } | null; onClose: () => void }) {
  return (
    <Dialog open={folder !== null} onOpenChange={(open) => !open && onClose()}>
      {folder ? <FolderIconPicker folder={folder} onClose={onClose} /> : null}
    </Dialog>
  );
}

function FolderIconPicker({ folder, onClose }: { folder: { id: string; name: string }; onClose: () => void }) {
  const value = useNodeIcon(folder.id);
  const set = useSetIcon();
  return (
    <DialogContent className="sm:max-w-[360px]">
      <DialogHeader>
        <DialogTitle>Icon for {folder.name}</DialogTitle>
      </DialogHeader>
      <IconPickerPanel
        value={value}
        onPick={(icon) => {
          set.mutate({ nodeId: folder.id, icon }, { onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't change the icon.") });
          onClose();
        }}
      />
    </DialogContent>
  );
}
