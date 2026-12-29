import { useMemo, useState, type KeyboardEvent } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { QueryResult, SchemaTable } from "./api";
import { MaskedIcon } from "./source-bits";
import { cellText, isNumeric } from "./table-query";

/** Where ↑, ↓, Home and End lead from a row. Null for every other key. */
export function rowAfter(key: string, row: number, rows: number): number | null {
  if (key === "ArrowDown") return Math.min(rows - 1, row + 1);
  if (key === "ArrowUp") return Math.max(0, row - 1);
  if (key === "Home") return 0;
  if (key === "End") return rows - 1;
  return null;
}

/**
 * The rows of a table or of an answer. It scrolls both ways inside whatever is around it, and the names of
 * the columns stay. A click opens a row, for all that doesn't fit into a cell. The keyboard has one stop
 * here, and ↑ and ↓ go from row to row.
 */
export function DataGrid({ result, table, onOpen, dimmed = false }: { result: QueryResult; /** For the types an answer leaves out. */ table?: SchemaTable; onOpen: (row: number) => void; /** While other rows are on their way. */ dimmed?: boolean }) {
  const types = useMemo(() => new Map(table?.columns.map((column) => [column.name, column.type])), [table]);
  const numeric = result.columns.map((column) => isNumeric(column.type ?? types.get(column.name ?? "")));
  const [stop, setStop] = useState(0);
  const last = Math.min(stop, result.rows.length - 1);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const next = rowAfter(event.key, last, result.rows.length);
    if (next === null || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll<HTMLElement>("[data-open-row]")[next]?.focus();
  }

  return (
    <table className={cn("w-max min-w-full border-separate border-spacing-0 text-sm transition-opacity", dimmed && "opacity-50")}>
      <thead className="sticky top-0 z-10">
        <tr>
          {result.columns.map((column, index) => (
            <th
              key={index}
              scope="col"
              title={column.type ?? types.get(column.name ?? "") ?? undefined}
              className={cn(
                "h-9 min-w-24 border-b border-border bg-muted px-4 text-left text-xs font-medium whitespace-nowrap text-muted-foreground",
                column.masked && "bg-tint text-tint-foreground",
                numeric[index] && "text-right",
              )}
            >
              <span className="inline-flex max-w-80 items-center gap-1.5">
                <span className="truncate">{column.name ?? "?column?"}</span>
                {column.masked ? <MaskedIcon className="size-3" label="Masked for you" /> : null}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody onKeyDown={onKeyDown}>
        {result.rows.map((row, index) => (
          <tr
            key={index}
            className="group/row hover:bg-accent has-[:focus-visible]:bg-accent"
            onClick={() => {
              // A drag over the words picks them, to copy.
              if (window.getSelection()?.isCollapsed === false) return;
              onOpen(index);
            }}
          >
            {row.map((value, at) => {
              const column = result.columns[at];
              const text = cellText(value);
              return (
                <td
                  key={at}
                  className={cn(
                    "relative h-9 max-w-80 truncate border-b border-line-subtle px-4 whitespace-nowrap group-last/row:border-b-0",
                    column?.masked || text === null ? "text-muted-foreground" : "text-foreground",
                    numeric[at] && "text-right tabular-nums",
                  )}
                >
                  {at === 0 ? (
                    <button
                      type="button"
                      data-open-row=""
                      tabIndex={index === last ? 0 : -1}
                      aria-label={`Open row ${(index + 1).toLocaleString("en-US")}`}
                      onFocus={() => setStop(index)}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(index);
                      }}
                      className="sr-only"
                    />
                  ) : null}
                  {text ?? "null"}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
