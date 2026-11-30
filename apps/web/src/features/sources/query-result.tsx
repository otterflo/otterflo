import type { ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { QueryResult } from "./api";
import { Chip, MaskedIcon, ReadOnlyChip } from "./source-bits";
import { answerLabel, cellText, isNumeric, maskedSummary } from "./table-query";

/*
 * A query and its answer (W40): the SQL, what came back masked for the person, and the rows.
 * Masked columns carry the tint and the masked mark in their header, and their values read gray.
 * A chat's query_source step shows the same view (step-answer-view.tsx).
 */

/** The SQL as it ran, in a gray plate. */
export function SqlBlock({ sql, className }: { sql: string; className?: string }) {
  return (
    <pre className={cn("overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-[18px] text-foreground", className)}>
      {sql}
    </pre>
  );
}

/** Read-only, what is masked for the person (`forWho`, "you" by default), and the time it took. */
export function AnswerChips({ result, extra, forWho }: { result: QueryResult; extra?: ReactNode; forWho?: string }) {
  const summary = maskedSummary(result.columns, forWho);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ReadOnlyChip />
      <Chip
        tone={summary.masked ? "tint" : "muted"}
        icon={summary.masked ? <MaskedIcon className="size-3" /> : undefined}
      >
        {summary.label}
      </Chip>
      <span className="pl-1 text-xs text-muted-foreground">
        {result.audience.name} view · {answerLabel(result.rowCount, result.truncated, result.elapsedMs)}
      </span>
      {extra}
    </div>
  );
}

/** The rows of an answer, in a framed table that scrolls sideways when it has to. */
export function AnswerTable({ result, className, forWho }: { result: QueryResult; className?: string; forWho?: string }) {
  if (result.columns.length === 0) return null;
  return (
    <div className={cn("overflow-x-auto rounded-md border border-border", className)}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="h-7 border-b border-border bg-sidebar">
            {result.columns.map((column, index) => (
              <th
                key={index}
                scope="col"
                className={cn(
                  "px-2.5 text-left text-xs font-medium whitespace-nowrap text-muted-foreground",
                  column.masked && "bg-tint text-tint-foreground",
                  isNumeric(column.type) && "text-right",
                )}
              >
                <span className="inline-flex items-center gap-1.5">
                  {column.name ?? "?column?"}
                  {column.masked ? <MaskedIcon className="size-3" label={`Masked for ${forWho ?? "you"}`} /> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="h-7 border-b border-border last:border-b-0">
              {row.map((value, index) => {
                const column = result.columns[index];
                const text = cellText(value);
                return (
                  <td
                    key={index}
                    className={cn(
                      "max-w-80 truncate px-2.5 whitespace-nowrap",
                      column?.masked || text === null ? "text-muted-foreground" : "text-foreground",
                      isNumeric(column?.type) && "text-right tabular-nums",
                    )}
                    title={text ?? undefined}
                  >
                    {text ?? "null"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rowCount === 0 ? <p className="px-2.5 py-2 text-xs text-muted-foreground">No rows.</p> : null}
    </div>
  );
}

/** The whole answer: SQL, chips and rows (W40's query detail). */
export function QueryAnswer({ sql, result, className }: { sql: string; result: QueryResult; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <SqlBlock sql={sql} />
      <AnswerChips result={result} />
      <AnswerTable result={result} />
    </div>
  );
}
