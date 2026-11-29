import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { GridTableIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { columnSearchQuery, type FoundColumn, type RulesColumn, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import { groupByTable, tableLabel } from "./recommended";
import { columnKey, findColumn, setLevel, setMask, withDraft, type RulesDraft } from "./rules";
import { AudienceSquares, CELL, DEFAULT_CELL, LevelControl, MaskMenu, NoRuleChip } from "./rule-controls";

/** The most columns a search lists; an Inbox item's columns come whole, up to the API's 500. */
const SEARCH_LIMIT = 200;
const NOTICE_LIMIT = 500;

/**
 * Columns across every table (contracts/data-sources.md, "Column search"): those whose name
 * contains `q`, or an Inbox item's new columns (`notice`), with their type, whether they have a
 * rule, and the same controls as the table's grid. Changes go into Masking's unsaved changes, and
 * Save in the top bar saves them with the rest.
 */
export function ColumnSearchView({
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
  const params = notice ? { notice, limit: NOTICE_LIMIT } : { q, limit: SEARCH_LIMIT };
  const found = useQuery({ ...columnSearchQuery(source.id, params), placeholderData: keepPreviousData });

  const heading = notice ? "New columns" : `Columns named like “${q}”`;
  const meta = found.data
    ? found.data.total === 0
      ? "None"
      : `${found.data.total.toLocaleString("en-US")} ${found.data.total === 1 ? "column" : "columns"} in ${groupByTable(found.data.columns).length} ${groupByTable(found.data.columns).length === 1 ? "table" : "tables"}${found.data.truncated ? ` · the first ${found.data.columns.length}` : ""}`
    : "";

  return (
    <section aria-label={heading} className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-md font-semibold">{heading}</h2>
        <span className="text-xs text-muted-foreground">{meta}</span>
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={onClear}>
          {notice ? "Show the table" : "Clear search"}
        </Button>
      </div>
      {notice ? <p className="text-xs text-muted-foreground">The columns an Inbox item listed, with their rules as they are now. Change any of them, then save.</p> : null}
      {found.isError && !found.data ? (
        <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2.5 text-xs">
          <span className="min-w-0 flex-1 text-destructive">{queryErrorText(found.error)}</span>
          <Button variant="outline" size="sm" onClick={() => void found.refetch()}>
            Try again
          </Button>
        </div>
      ) : !found.data ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : found.data.columns.length === 0 ? (
        <p className="rounded-md bg-muted px-3 py-2.5 text-xs text-muted-foreground">{notice ? "These columns aren't in the database any more." : "No column in any table has that in its name."}</p>
      ) : (
        <FoundGrid columns={found.data.columns} rules={rules} draft={draft} setDraft={setDraft} teams={teams} />
      )}
    </section>
  );
}

/** A found column as Masking has it, with unsaved changes; the search's own copy when the rules don't list it yet. */
function current(found: FoundColumn, rules: SourceRules, draft: RulesDraft): { column: RulesColumn; known: boolean } {
  const ref = { schema: found.schema, table: found.table, column: found.column };
  const saved = findColumn(rules, ref);
  if (saved) return { column: withDraft(saved, draft[columnKey(ref)]), known: true };
  const { column, ...rest } = found;
  return { column: { ...rest, name: column }, known: false };
}

function FoundGrid({
  columns,
  rules,
  draft,
  setDraft,
  teams,
}: {
  columns: readonly FoundColumn[];
  rules: SourceRules;
  draft: RulesDraft;
  setDraft: (update: (previous: RulesDraft) => RulesDraft) => void;
  teams: readonly Team[];
}) {
  const groups = groupByTable(columns);
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <div role="table" aria-label="Found columns" className="flex min-w-max flex-col">
        <div role="row" className="flex h-9 shrink-0 items-center border-b border-border bg-sidebar pl-3">
          <div role="columnheader" className="min-w-40 flex-1 pr-3 text-xs font-medium text-muted-foreground">
            Column
          </div>
          {rules.audiences.map((audience) => (
            <div role="columnheader" key={audience.id} className={cn(CELL, "flex min-w-0 items-center gap-1.5 pr-2")}>
              <AudienceSquares audience={audience} teams={teams} size={14} />
              <span className="truncate text-xs font-semibold">{audience.name}</span>
            </div>
          ))}
          <div role="columnheader" className={cn(DEFAULT_CELL, "flex items-center gap-1.5 pr-2")}>
            <AudienceSquares audience={null} teams={teams} size={14} />
            <span className="truncate text-xs font-semibold">Everyone else</span>
          </div>
        </div>
        {groups.map((group) => (
          <div key={`${group.schema}.${group.table}`} role="rowgroup" className="flex flex-col">
            <div role="row" className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-muted/40 pl-3">
              <HugeiconsIcon icon={GridTableIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
              <span role="rowheader" className="text-xs font-medium">
                {tableLabel(group.schema, group.table)}
              </span>
            </div>
            {group.columns.map((found) => {
              const ref = { schema: found.schema, table: found.table, column: found.column };
              const changes = draft[columnKey(ref)];
              const { column, known } = current(found, rules, draft);
              const maskedAnywhere = Object.values(column.audiences).includes("masked");
              const set = known ? findColumn(rules, ref)?.set !== false : found.set;
              return (
                <div role="row" key={found.column} className="flex h-10 shrink-0 items-center border-b border-border pl-3 last:border-b-0">
                  <div role="rowheader" className="flex min-w-40 flex-1 items-center gap-2 pr-3">
                    <span className="truncate text-sm font-medium" title={found.column}>
                      {found.column}
                    </span>
                    <span className="shrink-0 truncate text-xs text-muted-foreground">{found.type}</span>
                    {!set && !changes ? <NoRuleChip /> : null}
                    {maskedAnywhere || found.suggestion?.access === "masked" ? (
                      <MaskMenu
                        column={maskedAnywhere || changes?.mask || !found.suggestion ? column : { ...column, mask: found.suggestion.mask }}
                        changed={changes?.mask !== undefined}
                        onPick={(mask) => setDraft((previous) => setMask(previous, rules, ref, mask))}
                      />
                    ) : null}
                  </div>
                  {rules.audiences.map((audience) => (
                    <div role="cell" key={audience.id} className={cn(CELL, "flex items-center")}>
                      <LevelControl
                        label={`${found.column} for ${audience.name}`}
                        value={column.audiences[audience.id] ?? "hidden"}
                        changed={changes?.audiences?.[audience.id] !== undefined}
                        onChange={(level) => setDraft((previous) => setLevel(previous, rules, ref, audience.id, level))}
                      />
                    </div>
                  ))}
                  <div role="cell" className={cn(DEFAULT_CELL, "flex items-center")}>
                    <LevelControl
                      label={`${found.column} for everyone else`}
                      value={column.default}
                      levels={["visible", "hidden"]}
                      changed={changes?.default !== undefined}
                      onChange={(level) => setDraft((previous) => setLevel(previous, rules, ref, null, level))}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
