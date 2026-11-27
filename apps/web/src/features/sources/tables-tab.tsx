import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Textarea } from "@otterflo/ui/components/textarea";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CodeIcon,
  HugeiconsIcon,
  GridTableIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { rowsQuery, rulesQuery, runQuery, schemaQuery, type QueryResult, type SchemaTable, type Source } from "./api";
import { isQueryable } from "./connect";
import { describeError, queryErrorText } from "./errors";
import { AnswerChips, AnswerTable } from "./query-result";
import { MaskedIcon, ReadOnlyChip } from "./source-bits";
import { RunnerFixCard, useSourceRunner } from "./runner-source-bits";
import type { SourceTab } from "./search";
import { browseSql, cellText, findTable, isNumeric, PAGE_SIZE, pageLabel, rowsLabel, tableId } from "./table-query";

/**
 * Tables (W39): a table's rows as the person's audience gets them, a page at a time. Masked
 * columns carry the tint; columns hidden for them never come back. "Write SQL" runs a query of
 * their own, read-only, through the same check. Opened as a tab in Files, the table's bar shows
 * where it is (`crumbs`) instead of its name, also above a notice.
 */
export function TablesTab({
  source,
  tableId: wanted,
  manage,
  onManage,
  crumbs,
}: {
  source: Source;
  tableId: string | undefined;
  manage: boolean;
  onManage: (tab: SourceTab) => void;
  crumbs?: ReactNode;
}) {
  const barred = (node: ReactNode) =>
    crumbs ? (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4">{crumbs}</div>
        {node}
      </div>
    ) : (
      node
    );
  const queryable = isQueryable(source.status);
  const schema = useQuery({ ...schemaQuery(source.id), enabled: queryable });
  const rules = useQuery({ ...rulesQuery(source.id), enabled: manage && source.tables > 0 });
  const table = schema.data ? (findTable(schema.data.tables, wanted) ?? (wanted ? undefined : schema.data.tables[0])) : undefined;
  const ruled = rules.data ? findTable(rules.data.tables, wanted ?? (table ? tableId(table) : undefined)) : undefined;

  if (!queryable && source.runner) {
    return barred(
      <RunnerNotice source={source}>
        <Notice
          title={source.status === "untested" ? "Test the connection first" : "This database can't be queried"}
          body={
            source.status === "untested"
              ? manage
                ? "Nothing is read until a connection test passes."
                : "An owner or admin needs to test its connection first."
              : (source.statusMessage ?? "Its last connection test failed.")
          }
          action={manage ? <Button size="sm" variant="outline" onClick={() => onManage("access")}>Open Access</Button> : null}
        />
      </RunnerNotice>,
    );
  }
  if (!queryable) {
    return barred(
      <Notice
        title={source.status === "untested" ? "Test the connection first" : "This database can't be queried"}
        body={
          source.status === "untested"
            ? manage
              ? "Nothing is read until a connection test passes."
              : "An owner or admin needs to test its connection first."
            : (source.statusMessage ?? "Its last connection test failed.")
        }
        action={manage ? <Button size="sm" variant="outline" onClick={() => onManage("access")}>Open Access</Button> : null}
      />,
    );
  }
  if (schema.isPending) return barred(<GridSkeleton />);
  if (schema.isError) return barred(<Notice title="Can't read the tables" body={queryErrorText(schema.error)} action={<Button size="sm" variant="outline" onClick={() => void schema.refetch()}>Try again</Button>} />);
  if (!table) {
    if (wanted && ruled) {
      return barred(
        <Notice
          title={`${ruled.name} is hidden for you`}
          body={`Your view (${schema.data.audience.name}) has no columns of it. Owners and admins set what each audience sees under Masking.`}
          action={<Button size="sm" variant="outline" onClick={() => onManage("masking")}>Open Masking</Button>}
        />,
      );
    }
    return barred(
      <Notice
        title={schema.data.tables.length === 0 ? "No tables you can read" : "This table isn't here"}
        body={
          schema.data.tables.length === 0
            ? manage
              ? "Every column starts hidden. Choose what each audience sees under Masking."
              : "Every column is hidden for your view. Ask an owner or admin."
            : "Pick a table on the left."
        }
        action={manage && schema.data.tables.length === 0 ? <Button size="sm" variant="outline" onClick={() => onManage("masking")}>Open Masking</Button> : null}
      />,
    );
  }

  // Columns hidden for this person: owners and admins can know them from the rules.
  const hidden =
    ruled && manage
      ? ruled.columns
          .filter((column) => !table.columns.some((seen) => seen.name === column.name))
          .map((column) => column.name)
      : [];
  return <TableBrowser key={`${source.id}:${tableId(table)}`} source={source} table={table} audience={schema.data.audience.name} hidden={hidden} crumbs={crumbs} />;
}

function TableBrowser({
  source,
  table,
  audience,
  hidden,
  crumbs,
}: {
  source: Source;
  table: SchemaTable;
  audience: string;
  hidden: string[];
  crumbs?: ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [sqlOpen, setSqlOpen] = useState(false);
  const sql = browseSql(table, { page, schemas: source.schemas, enforcement: source.enforcement });
  const rows = useQuery({ ...rowsQuery(source.id, sql, PAGE_SIZE), placeholderData: keepPreviousData });
  const masked = table.columns.filter((column) => column.access === "masked");
  const result = rows.data;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4">
        {crumbs ?? (
          <>
            <HugeiconsIcon icon={GridTableIcon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">{table.name}</span>
          </>
        )}
        {crumbs ? <span className="flex-1" /> : null}
        <span className="shrink-0 text-xs text-muted-foreground">
          {[rowsLabel(table.rows), `${table.columns.length} ${table.columns.length === 1 ? "column" : "columns"} for you`].filter(Boolean).join(" · ")}
        </span>
        {crumbs ? null : <span className="flex-1" />}
        <Button variant={sqlOpen ? "secondary" : "ghost"} size="sm" aria-pressed={sqlOpen} onClick={() => setSqlOpen((open) => !open)}>
          <HugeiconsIcon icon={CodeIcon} strokeWidth={1.75} data-icon="inline-start" />
          Write SQL
        </Button>
      </div>
      {masked.length > 0 || hidden.length > 0 ? (
        <div className="flex h-[34px] shrink-0 items-center gap-2 overflow-hidden border-b border-border bg-tint px-4">
          <MaskedIcon className="size-[15px] text-tint-foreground" />
          <span className="text-xs font-semibold whitespace-nowrap text-tint-foreground">Masked for you</span>
          {masked.map((column) => (
            <span key={column.name} className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-background px-1.5 text-xs font-medium text-foreground">
              <MaskedIcon className="size-[11px]" />
              {column.name}
            </span>
          ))}
          {hidden.map((name) => (
            <span key={name} className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-background px-1.5 text-xs font-medium text-foreground">
              <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={2} aria-hidden className="size-[11px]" />
              {name} hidden
            </span>
          ))}
          <span className="truncate text-xs text-muted-foreground">{audience} view</span>
        </div>
      ) : null}
      {sqlOpen ? <SqlRunner source={source} initial={browseSql(table, { page: 0, pageSize: 20, schemas: source.schemas, enforcement: source.enforcement })} onClose={() => setSqlOpen(false)} /> : null}
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.isPending ? (
          <GridSkeleton />
        ) : rows.isError && !result ? (
          <Notice
            title={describeError(rows.error).kind === "check" ? "This table can't be read as it is" : "The rows didn't load"}
            body={queryErrorText(rows.error)}
            action={describeError(rows.error).retry ? <Button size="sm" variant="outline" onClick={() => void rows.refetch()}>Try again</Button> : null}
          />
        ) : result ? (
          <DataGrid result={result} table={table} />
        ) : null}
      </div>
      <div className="flex h-8 shrink-0 items-center gap-2.5 border-t border-border bg-sidebar px-4">
        <span className="text-xs text-foreground">{result ? pageLabel(page, PAGE_SIZE, result.rowCount, table.rows) : "Loading rows"}</span>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label="Previous rows" disabled={page === 0 || rows.isFetching} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next rows"
            disabled={!result || result.rowCount < PAGE_SIZE || rows.isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} />
          </Button>
        </div>
        {rows.isError && result ? <span className="truncate text-xs text-destructive">{queryErrorText(rows.error)}</span> : null}
        <span className="flex-1" />
        <ReadOnlyChip />
        {result ? <span className="text-xs text-muted-foreground">Query {Math.round(result.elapsedMs)} ms</span> : null}
      </div>
    </div>
  );
}

/** The rows: a 28px header on the sidebar gray, lines between columns, masked columns tinted. */
function DataGrid({ result, table }: { result: QueryResult; table: SchemaTable }) {
  const types = useMemo(() => new Map(table.columns.map((column) => [column.name, column.type])), [table.columns]);
  return (
    <table className="w-max min-w-full border-collapse text-sm">
      <thead className="sticky top-0 z-10">
        <tr className="h-7 bg-sidebar shadow-[inset_0_-1px_0_var(--color-border)]">
          {result.columns.map((column, index) => (
            <th
              key={index}
              scope="col"
              className={cn(
                "min-w-24 border-r border-border px-2.5 text-left text-xs font-medium whitespace-nowrap text-muted-foreground last:border-r-0",
                column.masked && "bg-tint text-tint-foreground",
                isNumeric(column.type ?? types.get(column.name ?? "")) && "text-right",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                {column.name}
                {column.masked ? <MaskedIcon className="size-3" label="Masked for you" /> : null}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {result.rows.map((row, rowIndex) => (
          <tr key={rowIndex} className="h-7 border-b border-border hover:bg-accent">
            {row.map((value, index) => {
              const column = result.columns[index];
              const text = cellText(value);
              return (
                <td
                  key={index}
                  title={column?.masked ? "Masked for you" : (text ?? undefined)}
                  className={cn(
                    "max-w-80 truncate border-r border-border px-2.5 whitespace-nowrap last:border-r-0",
                    column?.masked || text === null ? "text-muted-foreground" : "text-foreground",
                    isNumeric(column?.type) && "text-right tabular-nums",
                  )}
                >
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

/** A query of the person's own: ⌘↵ runs it read-only, as their audience. */
function SqlRunner({ source, initial, onClose }: { source: Source; initial: string; onClose: () => void }) {
  const [sql, setSql] = useState(initial);
  const run = useMutation({ mutationFn: (text: string) => runQuery(source.id, text, 100) });
  useEffect(() => run.reset(), [source.id]);
  return (
    <ShortcutScope className="flex max-h-[55%] shrink-0 flex-col gap-2 overflow-auto border-b border-border bg-background px-4 py-3">
      <Textarea
        value={sql}
        onChange={(event) => setSql(event.target.value)}
        aria-label="SQL"
        spellCheck={false}
        rows={5}
        className="min-h-24 font-mono text-xs leading-[18px]"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      />
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          One SELECT, read-only. Name the columns you want; masked ones can only be selected as they are.
        </p>
        <Button variant="ghost" size="sm" shortcut="escape" onClick={onClose}>
          Close
        </Button>
        <Button size="sm" shortcut="mod+enter" loading={run.isPending} disabled={!sql.trim()} onClick={() => run.mutate(sql)}>
          Run
        </Button>
      </div>
      {run.isError ? <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{queryErrorText(run.error)}</p> : null}
      {run.data ? (
        <div className="flex flex-col gap-2">
          <AnswerChips result={run.data} />
          <AnswerTable result={run.data} />
        </div>
      ) : null}
    </ShortcutScope>
  );
}

function Notice({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-16 text-center">
      <h2 className="text-md font-semibold">{title}</h2>
      <p className="max-w-[420px] text-xs text-muted-foreground">{body}</p>
      {action}
    </div>
  );
}

function GridSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading rows" className="flex flex-col">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex h-7 items-center gap-6 border-b border-border px-4">
          <Skeleton className="h-2.5 w-10" />
          <Skeleton className="h-2.5 w-32" />
          <Skeleton className="h-2.5 w-40" />
          <Skeleton className="h-2.5 w-24" />
        </div>
      ))}
    </div>
  );
}

/** A database whose runner was removed or is offline (W103): the fix, in place of the notice. */
function RunnerNotice({ source, children }: { source: Source; children: ReactNode }) {
  const { state } = useSourceRunner(source);
  if (state !== "removed" && state !== "offline") return <>{children}</>;
  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto px-6 pt-16 pb-10">
      <RunnerFixCard source={source} />
    </div>
  );
}
