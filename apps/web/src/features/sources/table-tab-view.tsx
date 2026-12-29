import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { HugeiconsIcon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { MissingPage } from "@/features/empty/missing-page";
import { FileTop, useFolderPlaces } from "@/features/files/editor/file-bar";
import { DidNotLoad } from "@/features/tools/tool-page";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { sourceQuery, sourcesQuery } from "./api";
import { RelationIcon } from "./source-bits";
import { parseTableTab, tableName } from "./table-tab";
import { TablesTab } from "./tables-tab";

/*
 * A database table that opens in Files: the table as the person's audience sees it, the Tables tab's
 * content under the row that says where it is (team folder › database › table). Read-only: nothing to
 * save, so it never asks before closing.
 */

/** Its row among the open files: the table icon, name and read-only lock. */
export function TableFileTab({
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
  const { workspace } = useActiveWorkspace();
  const sources = useQuery(sourcesQuery(workspace.id));
  const tab = parseTableTab(id);
  if (!tab) return null;
  const source = sources.data?.find((item) => item.id === tab.sourceId);
  const name = tableName(tab.tableId);
  return (
    <FileTab
      active={active}
      preview={preview}
      onDoubleClick={onKeep}
      icon={<RelationIcon size={14} />}
      label={name}
      title={source ? `${source.folder.name} › ${source.name} › ${name}` : name}
      signal={<HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.75} aria-label="Read-only" className="size-3 text-muted-foreground" />}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${name}`}
    />
  );
}

/** The open table: its place, then its rows as the person's audience gets them. */
export function TableTabView({ id }: { id: string }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const tree = useTreeState();
  const tab = parseTableTab(id);
  const source = useQuery({ ...sourceQuery(tab?.sourceId ?? ""), enabled: Boolean(tab) });
  const data = source.data;
  const folders = useFolderPlaces(getNode(tree, data?.folder.rootId ?? ""));
  if (!tab) return null;
  const table = { icon: <RelationIcon />, label: tableName(tab.tableId) };
  const top = (
    <FileTop
      id={id}
      places={
        data
          ? [
              ...(folders.length ? folders : [{ label: data.folder.name }]),
              { label: data.name, onClick: () => void navigate({ ...at.database(data) }) },
              table,
            ]
          : [table]
      }
    />
  );
  if (source.isError && !data) {
    const gone = isApiError(source.error, "not_found") || isApiError(source.error, "forbidden");
    return (
      <>
        {top}
        {gone ? (
          <MissingPage name={table.label} />
        ) : (
          <DidNotLoad icon={<RelationIcon size={48} />} title="This table didn’t load" error={source.error} onRetry={() => void source.refetch()} />
        )}
      </>
    );
  }
  return (
    <>
      {top}
      {data ? (
        <TablesTab
          source={data}
          tableId={tab.tableId}
          manage={workspace.role !== "member"}
          named={false}
          onManage={(next) =>
            void navigate({ ...at.database(data), search: { table: tab.tableId, ...(next === "tables" ? {} : { tab: next }) } })
          }
        />
      ) : (
        <div aria-busy="true" aria-label="Loading the table" className="flex-1" />
      )}
    </>
  );
}
