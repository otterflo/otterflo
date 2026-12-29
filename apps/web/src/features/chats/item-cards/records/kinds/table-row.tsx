import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { rowsQuery, schemaQuery, type SchemaTable, type Source, sourcesQuery } from "@/features/sources/api";
import { browseSql, cellText, findTable, isNumeric, PAGE_SIZE } from "@/features/sources/table-query";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { tableFacts } from "../../item-views";
import { tableTrailing } from "../record-facts";
import { RecordInset, RecordPanel } from "../record-panel";
import { RecordRow, RecordRowSkeleton } from "../record-row";
import type { RecordKindProps } from "./common";

/*
 * A database table's row: its name, its database, how many rows it has. Open: the agent's note, its
 * first rows as a small table, read as the table's own page reads its first page (the same query, as
 * the person's audience), Open table.
 */

/** How many rows the glance shows. */
const GLANCE_ROWS = 3;

/** How many columns: the first few, so each stays readable. */
const GLANCE_COLUMNS = 4;

export function TableRecord({ sourceId, tableId, rowId, note, fallback }: RecordKindProps & { sourceId: string; tableId: string }) {
  const items = useItems();
  const opening = useOpening();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  const schema = useQuery({ ...schemaQuery(sourceId), ...ONCE, enabled: Boolean(sources.data?.some((candidate) => candidate.id === sourceId)) });
  if (sources.isPending) return <RecordRowSkeleton />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return <>{fallback}</>;
  const table = schema.data ? findTable(schema.data.tables, tableId) : undefined;
  const facts = tableFacts(tableId, source.name);
  const go = opening({ kind: "table", source, tableId });
  const trailing = tableTrailing(table?.rows);
  return (
    <RecordRow
      id={rowId}
      kind="table"
      href={go.href}
      onGo={go.onOpen}
      icon={<WorkspaceIcon kind="table" />}
      title={facts.title}
      suffix={source.name}
      trailing={trailing}
      tooltip={[facts.title, source.name, trailing?.text].filter(Boolean).join(" · ")}
    >
      <RecordPanel note={note} primary={{ label: "Open table", ...go }} meta={table ? `${table.columns.length} ${table.columns.length === 1 ? "column" : "columns"}` : null}>
        {table ? <FirstRows source={source} table={table} /> : null}
      </RecordPanel>
    </RecordRow>
  );
}

function FirstRows({ source, table }: { source: Source; table: SchemaTable }): ReactNode {
  const sql = browseSql(table, { page: 0, schemas: source.schemas, enforcement: source.enforcement });
  const rows = useQuery({ ...rowsQuery(source.id, sql, PAGE_SIZE), ...ONCE });
  if (!rows.data || !rows.data.rows.length) return null;
  const columns = rows.data.columns.slice(0, GLANCE_COLUMNS);
  return (
    <RecordInset>
      <table className="w-full table-fixed border-collapse text-[12px] leading-4">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index} title={column.name ?? undefined} className={cn("h-8 truncate px-2.5 font-normal text-muted-foreground", isNumeric(column.type) ? "text-right" : "text-left")}>
                {column.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.data.rows.slice(0, GLANCE_ROWS).map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-line-subtle">
              {columns.map((column, index) => {
                const text = cellText(row[index]);
                return (
                  <td key={index} title={text ?? undefined} className={cn("h-8 truncate px-2.5 tabular-nums", isNumeric(column.type) ? "text-right" : "text-left", text === null ? "text-muted-foreground" : "text-foreground")}>
                    {text ?? "null"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </RecordInset>
  );
}
