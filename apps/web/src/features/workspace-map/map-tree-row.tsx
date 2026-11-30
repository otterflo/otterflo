import { TreeRow } from "@otterflo/ui/components/tree";
import { HugeiconsIcon, MapIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { isMapTab, MAP_TAB_ID } from "./map-tab";

/**
 * "Map of Acme", the first row of the Files tree (W116): opens the workspace map as a tab, and is
 * selected as a file's row is, until another row is. It is no file, so it never takes part in
 * moves, renames or drops.
 */
export function MapTreeRow() {
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const selected = isMapTab(files.selectedId);
  return (
    <TreeRow
      depth={0}
      selected={selected}
      icon={<HugeiconsIcon icon={MapIcon} strokeWidth={1.5} aria-hidden />}
      tabIndex={-1}
      onClick={() => filesStore(workspace.id).openFile(MAP_TAB_ID)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        filesStore(workspace.id).openFile(MAP_TAB_ID);
      }}
    >
      Map of {workspace.name}
    </TreeRow>
  );
}
