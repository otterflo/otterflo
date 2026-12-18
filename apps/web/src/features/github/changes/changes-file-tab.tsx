import { FileTab } from "@otterflo/ui/components/file-tabs";

/** A `changes:` tab in the editor's tab bar (features/files/page-tabs.ts), as a repo file's is. */
// stream D fills this in (specs/git-changes.md)
export function ChangesFileTab({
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
  return <FileTab active={active} preview={preview} onDoubleClick={onKeep} label="Changes" onSelect={onSelect} onClose={onClose} closeLabel="Close Changes" />;
}
