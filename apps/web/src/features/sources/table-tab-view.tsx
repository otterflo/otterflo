import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { ArrowRight01Icon, HugeiconsIcon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { sourceQuery, sourcesQuery } from "./api";
import { DatabaseTile } from "./source-bits";
import { parseTableTab, tableName } from "./table-tab";
import { TablesTab } from "./tables-tab";

/*
 * A database table as a tab in Files (W39): the table as the person's audience sees it, the
 * Tables tab's content under a bar that says where it is (team folder › database › table).
 * Read-only: nothing to save, so it never asks before closing.
 */

/** The tab on the editor's bar: the database mark, the table's name and a lock. */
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
      icon={<DatabaseTile size={16} className="size-3.5 rounded-[4px]" />}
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
  const tab = parseTableTab(id);
  const source = useQuery({ ...sourceQuery(tab?.sourceId ?? ""), enabled: Boolean(tab) });
  const teams = useQuery(teamsQuery(workspace.id));
  if (!tab) return null;
  if (source.isPending) return <div aria-busy="true" aria-label="Loading the table" className="flex-1" />;
  if (source.isError) {
    const gone = isApiError(source.error, "not_found") || isApiError(source.error, "forbidden");
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-16 text-center">
        <h2 className="text-md font-semibold">{gone ? "This table isn't here" : "Can't open this table"}</h2>
        <p className="max-w-96 text-xs text-muted-foreground">{gone ? "Its database was removed, or it's in a folder you can't open." : source.error.message}</p>
      </div>
    );
  }
  const data = source.data;
  const team = teams.data?.find((item) => item.id === data.teamId);
  const crumbs = (
    <span className="flex min-w-0 items-center gap-1.5">
      <TeamFolderSquare team={team ?? { color: "indigo" }} size={14} />
      <span className="truncate text-xs text-muted-foreground">{data.folder.name}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate text-xs text-muted-foreground">{data.name}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate text-xs font-medium text-foreground">{tableName(tab.tableId)}</span>
    </span>
  );
  return (
    <TablesTab
      source={data}
      tableId={tab.tableId}
      manage={workspace.role !== "member"}
      crumbs={crumbs}
      onManage={(next) =>
        void navigate({ ...at.database(data), search: { table: tab.tableId, ...(next === "tables" ? {} : { tab: next }) } })
      }
    />
  );
}
