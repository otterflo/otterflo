import { useQuery } from "@tanstack/react-query";
import type { KeyboardEvent } from "react";
import { TreeReadOnly, TreeRow } from "@otterflo/ui/components/tree";
import { GridTableIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { rulesQuery, schemaQuery, type Source } from "./api";
import { isQueryable } from "./connect";
import { maskedCount } from "./rules";
import { DatabaseTile, MaskedIcon, StatusDot } from "./source-bits";
import { UnreachableBadge } from "./runner-source-bits";
import { tableId } from "./table-query";

/** Connect Postgres (W37), in the Plugins activity. */
export const CONNECT = () => at.connectPostgres();

/** The tables of a source as a list for the tree: every table for its managers, the caller's view for others. */
export function useSourceTables(source: Source, enabled: boolean, manage: boolean) {
  const rules = useQuery({ ...rulesQuery(source.id), enabled: enabled && manage && source.tables > 0 });
  const schema = useQuery({ ...schemaQuery(source.id), enabled: enabled && !manage && source.tables > 0 });
  if (manage) {
    return {
      loading: rules.isPending && rules.fetchStatus !== "idle",
      error: rules.error,
      tables: (rules.data?.tables ?? []).map((table) => ({ schema: table.schema, name: table.name, masked: maskedCount(table) })),
    };
  }
  return {
    loading: schema.isPending && schema.fetchStatus !== "idle",
    error: schema.error,
    tables: (schema.data?.tables ?? []).map((table) => ({
      schema: table.schema,
      name: table.name,
      masked: table.columns.filter((column) => column.access === "masked").length,
    })),
  };
}

/** Moves focus between the tree's rows with the arrow keys; Enter and Space open. */
export function onTreeKeys(event: KeyboardEvent<HTMLElement>) {
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-tree-row]"));
  const index = rows.indexOf(document.activeElement as HTMLElement);
  if (index === -1) return;
  const move = (to: number) => {
    event.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  };
  if (event.key === "ArrowDown") move(index + 1);
  else if (event.key === "ArrowUp") move(index - 1);
  else if (event.key === "Home") move(0);
  else if (event.key === "End") move(rows.length - 1);
  else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    rows[index]?.click();
  } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    const row = rows[index]!;
    const expanded = row.getAttribute("aria-expanded");
    if (expanded === null) return;
    event.preventDefault();
    if ((event.key === "ArrowRight") !== (expanded === "true")) row.querySelector<HTMLElement>("[data-slot=tree-chevron]")?.click();
  }
}

/**
 * A source and, when open, its tables: in the Plugins panel at depth 0, and in its team
 * folder in the Files explorer at depth 1 (W39).
 */
export function SourceRows({
  source,
  depth,
  manage,
  expanded,
  selected,
  selectedTable,
  focusable,
  onToggle,
  onOpen,
  onOpenTable,
}: {
  source: Source;
  depth: number;
  manage: boolean;
  expanded: boolean;
  selected: boolean;
  selectedTable: string | null;
  focusable: boolean;
  onToggle: () => void;
  /** Opens the database's page. Without it, a click opens and closes the row, as for a folder. */
  onOpen?: () => void;
  onOpenTable: (table: string) => void;
}) {
  const tables = useSourceTables(source, expanded, manage);
  const queryable = isQueryable(source.status);
  return (
    <>
      <TreeRow
        data-tree-row=""
        depth={depth}
        strong
        expanded={expanded}
        selected={selected}
        tabIndex={focusable ? 0 : -1}
        icon={<DatabaseTile size={16} />}
        trailing={
          queryable ? (
            <TreeReadOnly label="Read-only" />
          ) : source.runner && source.status === "unreachable" ? (
            // W103: a database whose runner is gone or can't reach it.
            <UnreachableBadge compact />
          ) : (
            <StatusDot status={source.status} />
          )
        }
        onToggle={onToggle}
        onClick={() => {
          if (!onOpen) return onToggle();
          if (!expanded) onToggle();
          onOpen();
        }}
        title={queryable ? `${source.name} · read-only` : `${source.name} · ${source.statusMessage ?? "not ready"}`}
      >
        {source.name}
      </TreeRow>
      {expanded ? (
        tables.loading ? (
          <TreeRow depth={depth + 1} aria-busy="true" className="text-muted-foreground">
            Reading tables
          </TreeRow>
        ) : tables.tables.length === 0 ? (
          <TreeRow depth={depth + 1} className="text-xs text-muted-foreground">
            {source.tables === 0 ? (manage ? "Test the connection to read its tables" : "No tables yet") : tables.error ? "Can't load the tables" : "No tables you can read"}
          </TreeRow>
        ) : (
          tables.tables.map((table) => {
            const id = tableId(table);
            const isSelected = selectedTable === id;
            return (
              <TreeRow
                key={id}
                data-tree-row=""
                depth={depth + 1}
                selected={isSelected}
                tabIndex={-1}
                icon={<HugeiconsIcon icon={GridTableIcon} strokeWidth={1.5} />}
                trailing={
                  table.masked > 0 ? (
                    <span
                      title={`${table.masked} masked ${table.masked === 1 ? "column" : "columns"}`}
                      className={cn(
                        "flex h-4 items-center gap-[3px] rounded-[4px] px-1 text-2xs font-semibold",
                        isSelected ? "bg-background text-tint-foreground" : "bg-accent text-muted-foreground",
                      )}
                    >
                      <MaskedIcon className="size-2.5" />
                      {table.masked}
                    </span>
                  ) : null
                }
                className="[&_[data-slot=tree-trailing]]:w-7 [&_[data-slot=tree-trailing]]:justify-end"
                onClick={() => onOpenTable(id)}
              >
                {table.schema === (source.schemas[0] ?? "public") ? table.name : `${table.schema}.${table.name}`}
              </TreeRow>
            );
          })
        )
      ) : null}
    </>
  );
}
