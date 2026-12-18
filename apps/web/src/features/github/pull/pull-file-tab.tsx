import { FileTab } from "@otterflo/ui/components/file-tabs";
import { parsePullTab } from "@/features/files/page-tabs";

/** A `pull:` tab in the editor's tab bar (features/files/page-tabs.ts): "acme/api #318" once built. */
// stream R fills this in (specs/pull-request-review.md)
export function PullFileTab({
  id,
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
  const label = `#${parsePullTab(id)?.number ?? ""}`;
  return <FileTab active={active} preview={preview} onDoubleClick={onKeep} label={label} onSelect={onSelect} onClose={onClose} closeLabel={`Close ${label}`} />;
}
