import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import type { Team } from "@/lib/api/types";
import { columnSearchQuery, type FoundColumn, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import { groupByTable, tableLabel } from "./recommended";
import { columnKey, findColumn, lineOf, setLevel, setMask, type RulesDraft } from "./rules";
import { RulesTable } from "./rules-table";
import { RelationIcon } from "./source-bits";

/** The most columns a search lists; an Inbox item's columns come whole, up to the API's 500. */
const SEARCH_LIMIT = 200;
const NOTICE_LIMIT = 500;

/** "12 columns in 3 tables", and that there are more when the list ends before them. */
export function foundWords(columns: readonly FoundColumn[], total: number, truncated: boolean): string {
  if (total === 0) return "No columns";
  const tables = groupByTable(columns).length;
  const words = `${total.toLocaleString("en-US")} ${total === 1 ? "column" : "columns"} in ${tables.toLocaleString("en-US")} ${tables === 1 ? "table" : "tables"}`;
  return truncated ? `${words}, the first ${columns.length.toLocaleString("en-US")} here` : words;
}

/**
 * Columns of every table in the place of the one that shows: those with some words in their name, or the
 * new ones an Inbox item told of (`notice`). Each has the same line as in its table, and changes go to the
 * same unsaved ones.
 */
export function FoundColumns({
  source,
  rules,
  draft,
  setDraft,
  teams,
  q,
  notice,
  onClear,
}: {
  source: Source;
  rules: SourceRules;
  draft: RulesDraft;
  setDraft: (update: (previous: RulesDraft) => RulesDraft) => void;
  teams: readonly Team[];
  q: string;
  notice: string | null;
  onClear: () => void;
}) {
  const found = useQuery({ ...columnSearchQuery(source.id, notice ? { notice, limit: NOTICE_LIMIT } : { q, limit: SEARCH_LIMIT }), placeholderData: keepPreviousData });
  const { columns, total, truncated } = found.data ?? { columns: [], total: 0, truncated: false };
  const groups = groupByTable(columns, rules.tables).map((group) => ({
    key: `${group.schema}.${group.table}`,
    heading: (
      <span className="flex min-w-0 items-center gap-1.5">
        <RelationIcon kind={group.kind} size={14} />
        <span className="min-w-0 truncate">{tableLabel(group.schema, group.table)}</span>
      </span>
    ),
    // As the rules have it, and as the search found it while those don't list it yet.
    lines: group.columns.map((column) => lineOf(column, findColumn(rules, column) ?? column, draft[columnKey(column)])),
  }));

  return (
    <>
      <div className="flex min-h-11 items-center gap-2 border-b border-line-subtle py-1.5 pr-2 pl-4">
        <span role="status" className="min-w-0 flex-1 truncate text-sm text-foreground">
          {notice ? "New columns" : `Columns with “${q}”`}
          {found.data ? <span className="text-muted-foreground"> · {foundWords(columns, total, truncated)}</span> : null}
        </span>
        <Button variant="ghost" size="sm" onClick={onClear}>
          {notice ? "Show the table" : "Clear search"}
        </Button>
      </div>
      {!found.data ? (
        found.isError ? (
          <Words>
            <span className="min-w-0 flex-1">{queryErrorText(found.error)}</span>
            <Button variant="outline" size="sm" onClick={() => void found.refetch()}>
              Try again
            </Button>
          </Words>
        ) : (
          <div aria-busy="true" aria-label="Looking for columns" className="flex flex-col gap-4 px-4 py-4">
            <Skeleton className="h-2.5 w-40" />
            <Skeleton className="h-2.5 w-56" />
            <Skeleton className="h-2.5 w-32" />
          </div>
        )
      ) : columns.length === 0 ? (
        <Words>{notice ? "These columns aren’t in the database anymore." : "No column in any table has that in its name."}</Words>
      ) : (
        <>
          {notice ? <Words>The columns an Inbox item listed, with their rules as they are now. Change any of them, then save.</Words> : null}
          <RulesTable
            label="Found columns"
            groups={groups}
            audiences={rules.audiences}
            teams={teams}
            onLevel={(line, audienceId, level) => setDraft((previous) => setLevel(previous, rules, line, audienceId, level))}
            onMask={(line, mask) => setDraft((previous) => setMask(previous, rules, line, mask))}
          />
        </>
      )}
    </>
  );
}

function Words({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-3 border-b border-line-subtle px-4 py-3 text-sm text-muted-foreground last:border-b-0">{children}</div>;
}
