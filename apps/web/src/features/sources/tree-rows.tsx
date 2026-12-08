import { useQuery } from "@tanstack/react-query";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { usePreviewTabs } from "@/features/files/preview-tabs";
import { sourcesQuery } from "./api";
import { SourceRows } from "./side-panel";
import { parseTableTab, tableTabId } from "./table-tab";

/**
 * The databases mounted in a team folder, at the top of the folder in the Files explorer (W39):
 * each opens into its tables, and a table opens as a tab in Files, as the person's audience sees
 * it. Read-only, so they never take part in moves, renames or drops.
 */
export function TeamSourceRows({ rootId, depth }: { rootId: string; depth: number }) {
  const { workspace } = useActiveWorkspace();
  const sources = useQuery(sourcesQuery(workspace.id));
  const files = useFilesState(workspace.id);
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.${workspace.id}.files.sources-open`, [], isStringArray);
  // A single click opens a table in the preview tab (features/files/tabs.ts).
  const [previewTabs] = usePreviewTabs();
  const here = (sources.data ?? []).filter((source) => source.folder.rootId === rootId);
  if (here.length === 0) return null;
  const open = parseTableTab(files.tabs.active);
  return (
    <>
      {here.map((source) => (
        <SourceRows
          key={source.id}
          source={source}
          depth={depth}
          manage={false}
          expanded={expanded.includes(source.id)}
          selected={false}
          selectedTable={open?.sourceId === source.id ? open.tableId : null}
          focusable={false}
          onToggle={() =>
            setExpanded((previous) => (previous.includes(source.id) ? previous.filter((id) => id !== source.id) : [...previous, source.id]))
          }
          onOpenTable={(table) => filesStore(workspace.id).openFile(tableTabId(source.id, table), { preview: previewTabs })}
        />
      ))}
    </>
  );
}
