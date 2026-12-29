import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowLeft01Icon, ArrowRight01Icon, CodeIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { useView } from "@/lib/theme/view";
import { rowsQuery, rulesQuery, runQuery, schemaQuery, type AudienceRef, type QueryResult, type SchemaTable, type Source } from "./api";
import { isQueryable } from "./connect";
import { DataGrid } from "./data-grid";
import { describeError, queryErrorText } from "./errors";
import { RowDialog } from "./row-dialog";
import { RunnerFixCard, useSourceRunner } from "./runner-source-bits";
import type { SourceTab } from "./search";
import { MaskedIcon, viewWords } from "./source-bits";
import { SqlBox } from "./sql-box";
import { TablePicker } from "./table-picker";
import { answerLabel, browseSql, findTable, maskedSummary, PAGE_SIZE, pageLabel, rowName, rowText, tableId } from "./table-query";

/**
 * A table's rows as this person's team gets them, a page at a time: masked columns say so, and columns
 * that are hidden from them never come back. "Write SQL" runs a query of their own, read-only, through the
 * same check. On the database's page it is a card with a list of the tables; in Files it is the whole tab,
 * and the row over it names the table (`named={false}`).
 */
export function TablesTab({
  source,
  tableId: wanted,
  manage,
  onManage,
  onTable,
  named = true,
}: {
  source: Source;
  tableId: string | undefined;
  manage: boolean;
  onManage: (tab: SourceTab) => void;
  /** Another table was picked from the list. */
  onTable?: (table: string) => void;
  named?: boolean;
}) {
  const queryable = isQueryable(source.status);
  const schema = useQuery({ ...schemaQuery(source.id), enabled: queryable });
  const rules = useQuery({ ...rulesQuery(source.id), enabled: manage && source.tables > 0 });
  const tables = schema.data?.tables ?? [];
  const table = findTable(tables, wanted) ?? (wanted ? undefined : tables[0]);
  // Only owners and admins get the rules, so only they can know what they don't see themselves.
  const ruled = manage && rules.data ? findTable(rules.data.tables, wanted ?? (table ? tableId(table) : undefined)) : undefined;

  if (!queryable) {
    // The page says over its tabs what is wrong, and what helps.
    if (named) return <p className="mx-auto w-full max-w-[760px] pt-2 text-sm text-muted-foreground">Its tables show here once its connection works.</p>;
    return <CannotBeRead source={source} manage={manage} onManage={onManage} />;
  }

  const picker = named ? <TablePicker tables={tables} value={table ? tableId(table) : wanted} onPick={(next) => onTable?.(next)} /> : null;
  if (table && schema.data) {
    const hidden = (ruled?.columns ?? []).filter((column) => !table.columns.some((seen) => seen.name === column.name)).map((column) => column.name);
    return <Browser key={tableId(table)} source={source} table={table} audience={schema.data.audience} hidden={hidden} picker={picker} framed={named} onRefused={() => void schema.refetch()} />;
  }
  const masking = (
    <Button variant="outline" onClick={() => onManage("masking")}>
      Open Masking
    </Button>
  );
  return (
    <Frame framed={named}>
      {named && tables.length > 0 ? <Bar>{picker}</Bar> : null}
      {schema.isPending ? (
        <RowsSkeleton />
      ) : schema.isError ? (
        <Notice title="The tables didn’t load" note={queryErrorText(schema.error)} action={<Button variant="outline" onClick={() => void schema.refetch()}>Try again</Button>} />
      ) : ruled ? (
        <Notice title={`${ruled.name} is hidden from you`} note={`${viewWords(schema.data.audience)}, and that has none of its columns. Masking says who sees what.`} action={masking} />
      ) : tables.length === 0 ? (
        <Notice
          title="No tables you can read"
          note={manage ? "Every column starts hidden. Masking says who sees what." : "All of its columns are hidden from you. An owner or admin can change that."}
          action={manage ? masking : undefined}
        />
      ) : (
        <Notice title="This table isn’t here" note={named ? "Pick another one from the list." : undefined} />
      )}
    </Frame>
  );
}

function Browser({
  source,
  table,
  audience,
  hidden,
  picker,
  framed,
  onRefused,
}: {
  source: Source;
  table: SchemaTable;
  audience: AudienceRef;
  hidden: readonly string[];
  picker: ReactNode;
  framed: boolean;
  /** What this person may see of it has changed since the table was read. */
  onRefused: () => void;
}) {
  const detailed = useView() === "detailed";
  const [page, setPage] = useState(0);
  const [writing, setWriting] = useState(false);
  const [written, setWritten] = useState<string | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [asked, setAsked] = useState<{ label: string; id?: string; text?: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const writeButton = useRef<HTMLButtonElement>(null);
  const run = useMutation({ mutationFn: (sql: string) => runQuery(source.id, sql, 100) });
  const start = (options: { page: number; pageSize?: number }) => browseSql(table, { ...options, schemas: source.schemas, enforcement: source.enforcement });
  const rows = useQuery({ ...rowsQuery(source.id, start({ page }), PAGE_SIZE), placeholderData: keepPreviousData });

  const answer = writing ? run.data : undefined;
  const result = answer ?? rows.data;
  const loading = !answer && rows.isPlaceholderData;

  // Another page starts at its top.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [result]);
  // The check refuses a column that was there a moment ago: someone hid it meanwhile.
  const refused = rows.isError && describeError(rows.error).kind === "check" ? rows.error : null;
  useEffect(() => {
    if (refused) onRefused();
    // Once for each refusal, and not again when the page is drawn anew.
  }, [refused]);

  const about = { kind: "table", id: `${source.id}/${tableId(table)}`, label: table.name } as const;
  usePageAbout(framed ? { ...about, placeholder: "Ask about this table" } : null, framed ? source.folder.rootId : null);
  usePointedAt(asked && { ...about, label: asked.label, parts: [{ kind: "row", ...asked }], placeholder: "Ask about this row", onClear: () => setAsked(null) });

  const place = (row: number) => (answer ? 0 : page * PAGE_SIZE) + row + 1;
  const named = (row: number) => (answer ? { name: `Row ${place(row)} of the answer`, key: null } : rowName(table, result?.columns ?? [], result?.rows[row] ?? [], place(row)));
  function ask(row: number) {
    const { name, key } = named(row);
    // The agent looks a row up by its key. One without gets its values along, as this person sees them.
    setAsked({ label: name, ...(key && /^\S{1,100}$/.test(key) ? { id: key } : { text: rowText(result?.columns ?? [], result?.rows[row] ?? []) }) });
    setOpened(null);
    bringChat();
  }
  function close() {
    setWriting(false);
    run.reset();
    writeButton.current?.focus();
  }

  return (
    <Frame framed={framed}>
      <Bar>
        {picker}
        <span className="min-w-0 flex-1 truncate pl-0.5 text-xs text-muted-foreground">
          {table.columns.length} {table.columns.length === 1 ? "column" : "columns"}
        </span>
        <Button ref={writeButton} variant="ghost" size="sm" className="aria-pressed:bg-selected" aria-pressed={writing} onClick={() => (writing ? close() : setWriting(true))}>
          <HugeiconsIcon icon={CodeIcon} strokeWidth={1.75} data-icon="inline-start" />
          Write SQL
        </Button>
      </Bar>
      {writing ? <SqlBox sql={written ?? start({ page: 0, pageSize: 20 })} onSql={setWritten} run={run} onClose={close} /> : null}
      <ViewNote audience={audience} masked={table.columns.filter((column) => column.access === "masked").map((column) => column.name)} hidden={hidden} />
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain">
        {result ? (
          <>
            <DataGrid result={result} table={answer ? undefined : table} onOpen={setOpened} dimmed={loading || run.isPending} />
            {result.rowCount === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{page > 0 && !answer ? "No more rows." : "No rows."}</p> : null}
          </>
        ) : rows.isPending ? (
          <RowsSkeleton />
        ) : (
          <Notice
            title={refused ? "This table can’t be read as it is" : "The rows didn’t load"}
            note={queryErrorText(rows.error)}
            action={<Button variant="outline" loading={rows.isFetching} onClick={() => void rows.refetch()}>Try again</Button>}
          />
        )}
      </div>
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line-subtle px-2 py-1.5 text-xs text-muted-foreground">
        {answer ? (
          <>
            <span className="px-2 text-foreground">{answerLabel(answer.rowCount, answer.truncated, answer.elapsedMs)}</span>
            <span className="ml-auto min-w-0 truncate px-2">{maskedSummary(answer.columns).label}</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-0.5">
              <Button variant="ghost" size="icon-sm" aria-label="Rows before these" disabled={page === 0 || rows.isFetching} onClick={() => setPage(page - 1)}>
                <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Rows after these" disabled={!rows.data || rows.data.rowCount < PAGE_SIZE || rows.isFetching} onClick={() => setPage(page + 1)}>
                <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} />
              </Button>
            </span>
            <span role="status">{rows.data && !loading ? pageLabel(page, PAGE_SIZE, rows.data.rowCount, table.rows) : rows.isError ? "" : "Loading"}</span>
            {rows.isError && rows.data ? <span className="min-w-0 truncate text-destructive">{queryErrorText(rows.error)}</span> : null}
            {detailed && rows.data && !loading ? <span className="ml-auto px-2">{Math.round(rows.data.elapsedMs).toLocaleString("en-US")} ms</span> : null}
          </>
        )}
      </div>
      {result ? <RowDialog result={result} row={opened} nameOf={(row) => named(row).name} onRow={setOpened} onClose={() => setOpened(null)} onAsk={ask} /> : null}
    </Frame>
  );
}

/** A card on the database's page, as high as the page leaves it room for; all of the tab in Files. */
function Frame({ framed, children }: { framed: boolean; children: ReactNode }) {
  return (
    <section aria-label="Rows" className={cn("flex min-w-0 flex-col overflow-hidden", framed ? "flex-[1_0_440px] rounded-xl border border-line-raised bg-background" : "@container/page min-h-0 flex-1")}>
      {children}
    </section>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-line-subtle py-1.5 pr-2 pl-2">{children}</div>;
}

/** So many names stand in the note before "more". */
const NAMED = 4;

/** Which view of the table this is, and what is masked in it. Owners and admins also read what is hidden from them. */
function ViewNote({ audience, masked, hidden }: { audience: AudienceRef; masked: readonly string[]; hidden: readonly string[] }) {
  const [all, setAll] = useState(false);
  if (!masked.length && !hidden.length) return null;
  const some = (names: readonly string[]) => (all || names.length <= NAMED + 1 ? names.join(", ") : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`);
  const long = masked.length > NAMED + 1 || hidden.length > NAMED + 1;
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-line-subtle bg-tint px-4 py-2 text-xs text-tint-foreground">
      <MaskedIcon className="mt-0.5 size-3.5" />
      <p className={cn("min-w-0 flex-1 wrap-anywhere", all && "max-h-28 overflow-y-auto")}>
        {viewWords(audience)}.{masked.length ? ` Masked: ${some(masked)}.` : null}
        {hidden.length ? ` Hidden: ${some(hidden)}.` : null}
      </p>
      {long ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="shrink-0 rounded-sm outline-none hover:underline focus-visible:underline">
          {all ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

function Notice({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return <EmptyState title={title} note={note} action={action} />;
}

/** In Files, a table of a database that can't be used now. */
function CannotBeRead({ source, manage, onManage }: { source: Source; manage: boolean; onManage: (tab: SourceTab) => void }) {
  const { state } = useSourceRunner(source);
  if (state === "removed" || state === "offline") {
    return (
      <div className="flex flex-1 items-start justify-center overflow-y-auto px-6 pt-16 pb-10">
        <RunnerFixCard source={source} />
      </div>
    );
  }
  const untested = source.status === "untested";
  return (
    <Notice
      title={untested ? "Its connection isn’t checked yet" : "This database can’t be used now"}
      note={untested ? (manage ? "Nothing is read until it is." : "An owner or admin has to check it first.") : (source.statusMessage ?? "Its last check didn’t pass.")}
      action={
        manage ? (
          <Button variant="outline" onClick={() => onManage("access")}>
            Open Access
          </Button>
        ) : undefined
      }
    />
  );
}

function RowsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading rows" className="flex flex-col">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex h-9 shrink-0 items-center gap-8 border-b border-line-subtle px-4">
          <Skeleton className="h-2.5 w-10" />
          <Skeleton className="h-2.5 w-32" />
          <Skeleton className="h-2.5 w-40" />
          <Skeleton className="h-2.5 w-24" />
        </div>
      ))}
    </div>
  );
}
