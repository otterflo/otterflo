import { GridTableIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AnswerTable, SqlBlock } from "./query-result";
import { Chip, MaskedIcon, ReadOnlyChip } from "./source-bits";
import { cutNote, type DescribeStepAnswer, type QueryStepAnswer, type StepAnswer } from "./step-answer";
import { maskedSummary, rowsLabel } from "./table-query";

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

function QueryStep({ answer, forWho, compact, className }: { answer: QueryStepAnswer; forWho: string; compact: boolean; className?: string }) {
  const summary = maskedSummary(answer.result.columns, forWho);
  const cut = cutNote(answer);
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <SqlBlock sql={answer.sql} className={cn("max-h-48 whitespace-pre-wrap break-words", compact && "px-2.5 py-2 text-2xs leading-4")} />
      <div className="flex flex-wrap items-center gap-1.5">
        <ReadOnlyChip />
        <Chip tone={summary.masked ? "tint" : "muted"} icon={summary.masked ? <MaskedIcon className="size-3" /> : undefined}>
          {summary.label}
        </Chip>
        <span className="truncate pl-1 text-xs text-muted-foreground">
          {answer.result.audience.name} view · {answer.source.name}
        </span>
      </div>
      <AnswerTable result={answer.result} forWho={forWho} className={compact ? "max-h-56 overflow-y-auto" : "max-h-80 overflow-y-auto"} />
      {cut ? <p className="text-xs text-muted-foreground">{cut}. The agent got them all.</p> : null}
    </div>
  );
}

function DescribeStep({ answer, forWho, className }: { answer: DescribeStepAnswer; forWho: string; className?: string }) {
  const more = answer.tableCount - answer.tables.length;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <ReadOnlyChip />
        <span className="truncate pl-1 text-xs text-muted-foreground">
          {answer.audience.name} view · {answer.source.name}
        </span>
      </div>
      <ul className="flex flex-col rounded-md border border-border">
        {answer.tables.map((table) => (
          <li key={table.name} className="flex min-w-0 flex-col gap-1.5 border-b border-border px-2.5 py-2 last:border-b-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <HugeiconsIcon icon={GridTableIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-xs font-medium text-foreground">{table.name}</span>
              {table.rows !== null ? <span className="shrink-0 text-xs text-muted-foreground">{rowsLabel(table.rows)}</span> : null}
            </div>
            <div className="flex flex-wrap gap-1">
              {table.columns.map((column) => (
                <span
                  key={column.name}
                  className={cn(
                    "flex h-5 items-center gap-1 rounded-sm px-1.5 text-xs",
                    column.masked ? "bg-tint text-tint-foreground" : "bg-muted text-foreground",
                  )}
                >
                  {column.name}
                  {column.type ? <span className={column.masked ? "opacity-70" : "text-muted-foreground"}>{column.type}</span> : null}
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
