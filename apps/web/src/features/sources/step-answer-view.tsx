import { Tag } from "@otterflo/ui/components/tag";
import { SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { AudienceRef, QueryResult } from "./api";
import { MaskedIcon, RelationIcon } from "./source-bits";
import { cutNote, type DescribeStepAnswer, type QueryStepAnswer, type StepAnswer } from "./step-answer";
import { cellText, isNumeric, maskedSummary, rowsLabel } from "./table-query";

/*
 * A chat step's database answer (W40, inside "Ran a read-only query"): the SQL as it ran, what came
 * back masked and for whom, and the rows as the run's person got them. A description lists the
 * tables and columns the agent was shown, masked ones marked. The API sends it only to readers who
 * may see the step (contracts/chat-sharing.md, "Data sources").
 */

export function StepAnswerView({
  answer,
  forWho,
  compact = false,
  className,
}: {
  answer: StepAnswer;
  /** Whom the rows were masked for: "you", or the run's person's first name. */
  forWho: string;
  /** The session panel's narrower column: a shorter table. */
  compact?: boolean;
  className?: string;
}) {
  return answer.tool === "query_source" ? (
    <QueryStep answer={answer} forWho={forWho} compact={compact} className={className} />
  ) : (
    <DescribeStep answer={answer} forWho={forWho} className={className} />
  );
}

/** Whose view the rows came in, and from which database. */
const viewOf = (audience: AudienceRef, source: { name: string }) => `${audience.id ? `${audience.name} view` : "What everyone sees"} · ${source.name}`;

function QueryStep({ answer, forWho, compact, className }: { answer: QueryStepAnswer; forWho: string; compact: boolean; className?: string }) {
  const summary = maskedSummary(answer.result.columns, forWho);
  const cut = cutNote(answer);
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <pre className={cn("max-h-48 overflow-x-auto rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-[18px] break-words whitespace-pre-wrap text-foreground", compact && "px-2.5 py-2 text-2xs leading-4")}>{answer.sql}</pre>
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag tone="gray" icon={SquareLock02Icon}>
          Read-only
        </Tag>
        <Tag tone={summary.masked ? "blue" : "gray"} icon={summary.masked ? <MaskedIcon className="size-3" /> : undefined}>
          {summary.label}
        </Tag>
        <span className="min-w-0 truncate pl-1 text-xs text-muted-foreground">{viewOf(answer.result.audience, answer.source)}</span>
      </div>
      <AnswerTable result={answer.result} forWho={forWho} className={compact ? "max-h-56 overflow-y-auto" : "max-h-80 overflow-y-auto"} />
      {cut ? <p className="text-xs text-muted-foreground">{cut}. The agent got them all.</p> : null}
    </div>
  );
}

/** The rows of an answer. It scrolls sideways when it has to, and masked columns carry the masked mark. */
function AnswerTable({ result, forWho, className }: { result: QueryResult; forWho: string; className?: string }) {
  if (result.columns.length === 0) return null;
  return (
    <div className={cn("overflow-x-auto rounded-lg border border-line-raised", className)}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="h-7 border-b border-border bg-muted">
            {result.columns.map((column, index) => (
              <th
                key={index}
                scope="col"
                className={cn("px-2.5 text-left text-xs font-medium whitespace-nowrap text-muted-foreground", column.masked && "bg-tint text-tint-foreground", isNumeric(column.type) && "text-right")}
              >
                <span className="inline-flex items-center gap-1.5">
                  {column.name ?? "?column?"}
                  {column.masked ? <MaskedIcon className="size-3" label={`Masked for ${forWho}`} /> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="h-7 border-b border-line-subtle last:border-b-0">
              {row.map((value, index) => {
                const column = result.columns[index];
                const text = cellText(value);
                return (
                  <td
                    key={index}
                    className={cn("max-w-80 truncate px-2.5 whitespace-nowrap", column?.masked || text === null ? "text-muted-foreground" : "text-foreground", isNumeric(column?.type) && "text-right tabular-nums")}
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

function DescribeStep({ answer, forWho, className }: { answer: DescribeStepAnswer; forWho: string; className?: string }) {
  const more = answer.tableCount - answer.tables.length;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag tone="gray" icon={SquareLock02Icon}>
          Read-only
        </Tag>
        <span className="min-w-0 truncate pl-1 text-xs text-muted-foreground">{viewOf(answer.audience, answer.source)}</span>
      </div>
      <ul className="flex flex-col rounded-lg border border-line-raised">
        {answer.tables.map((table) => (
          <li key={table.name} className="flex min-w-0 flex-col gap-1.5 border-b border-line-subtle px-2.5 py-2 last:border-b-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <RelationIcon size={14} />
              <span className="truncate text-xs font-medium text-foreground">{table.name}</span>
              {table.rows !== null ? <span className="shrink-0 text-xs text-muted-foreground">{rowsLabel(table.rows)}</span> : null}
            </div>
            <div className="flex flex-wrap gap-1">
              {table.columns.map((column) => (
                <span key={column.name} className={cn("flex h-5 items-center gap-1 rounded-sm px-1.5 text-xs", column.masked ? "bg-tint text-tint-foreground" : "bg-muted text-foreground")}>
                  {column.name}
                  {column.type ? <span className={column.masked ? undefined : "text-muted-foreground"}>{column.type}</span> : null}
                  {column.masked ? <MaskedIcon className="size-[11px]" label={`Masked for ${forWho}`} /> : null}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="text-xs text-muted-foreground">{more.toLocaleString("en-US")} more {more === 1 ? "table" : "tables"} not shown. The agent got them all.</p> : null}
    </div>
  );
}
