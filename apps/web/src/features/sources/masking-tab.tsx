import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery, teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useView } from "@/lib/theme/view";
import { LEVELS, rulesQuery, type Audience, type RulesTable as TableRules, type Source, type SourceRules } from "./api";
import { AudienceDialog, type AudienceDialogState } from "./audience-dialog";
import { AudienceViews } from "./audience-views";
import { BulkDialog } from "./bulk-dialog";
import { FoundColumns } from "./column-search";
import { EnforceSection } from "./enforce-section";
import { queryErrorText } from "./errors";
import { maskingDraft, useMaskingDraft } from "./masking-draft";
import { RecommendedDialog } from "./recommended-dialog";
import { lineOf, rebase, restName, setLevel, setMask, setTableLevel, whoGetsWhich, columnKey, type PersonLike, type RulesDraft } from "./rules";
import { RulesTable, rulesWidth } from "./rules-table";
import { SampleRows } from "./sample-rows";
import type { MaskingSearch } from "./search";
import { COLUMN, LEVEL_LABELS, LevelIcon, MaskedIcon } from "./source-bits";
import { TablePicker } from "./table-picker";
import { findTable, tableId } from "./table-query";

/**
 * Masking: for each column of a table what every audience sees of it, and everyone else. Changes stay unsaved
 * until they are saved from the page's top row. Under the table: who gets which view, a made-up row as each
 * view gets it, and the database's own roles for those who want them.
 */
export function MaskingTab({
  source,
  tableId: wanted,
  search,
  onSearch,
  onTable,
}: {
  source: Source;
  tableId: string | undefined;
  /** An Inbox item's columns to list, or the recommended rules to open (from Connect). */
  search: MaskingSearch;
  onSearch: (next: MaskingSearch) => void;
  onTable: (table: string) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const rules = useQuery(rulesQuery(source.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const members = useQuery(membersQuery(workspace.id));
  const [dialog, setDialog] = useState<AudienceDialogState | null>(null);
  const [recommending, setRecommending] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");

  const { changes: draft } = useMaskingDraft(source.id);
  const setDraft = useCallback(
    (update: (previous: RulesDraft) => RulesDraft) => {
      if (rules.data) maskingDraft.set(source.id, update(maskingDraft.get(source.id).changes), rules.data);
    },
    [source.id, rules.data],
  );

  // Saved elsewhere, or an audience removed: unsaved changes keep only what still applies.
  useEffect(() => {
    if (rules.data) setDraft((previous) => rebase(previous, rules.data));
  }, [rules.data, setDraft]);

  // The search runs a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  // From Connect: offer the recommended rules once, while columns have none.
  const unset = rules.data?.unset ?? 0;
  useEffect(() => {
    if (!search.recommend || !rules.data) return;
    if (unset > 0) setRecommending(true);
    onSearch({ notice: search.notice });
  }, [search.recommend, search.notice, rules.data, unset, onSearch]);

  if (rules.isPending) return <Loading />;
  if (!rules.data) {
    return (
      <EmptyState
        title="The rules didn’t load"
        note={queryErrorText(rules.error)}
        action={
          <Button variant="outline" loading={rules.isFetching} onClick={() => void rules.refetch()}>
            Try again
          </Button>
        }
      />
    );
  }
  const data = rules.data;
  const table = findTable(data.tables, wanted) ?? data.tables[0];
  if (!table) return <EmptyState title="No tables yet" note="They show here once its connection is checked, each column hidden until you set it." />;

  const teamList = teams.data ?? [];
  const general = teamList.find((team) => team.isGeneral)?.id ?? null;
  const people = members.data ? whoGetsWhich<PersonLike>(members.data, data.audiences, source.teamId, general) : null;
  const searching = Boolean(search.notice) || q.length > 0;
  const showTable = () => {
    setText("");
    setQ("");
    onSearch({});
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <div className="flex min-w-0 flex-col gap-3">
        <div className={cn(COLUMN, "flex flex-col gap-3")}>
          <div className="flex items-center gap-2">
            <InputGroup className="h-8 min-w-0 flex-1">
              <InputGroupAddon>
                <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Find columns in every table"
                placeholder="Find columns in every table"
                autoComplete="off"
                spellCheck={false}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  if (search.notice) onSearch({});
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !text) return;
                  event.stopPropagation();
                  setText("");
                }}
              />
            </InputGroup>
            <Button variant="outline" size="lg" onClick={() => setRecommending(true)}>
              Recommended rules
            </Button>
          </div>
          {unset > 0 && !searching ? <NoRuleYet count={unset} onRecommend={() => setRecommending(true)} /> : null}
        </div>
        {/* As wide as the page's words, and wider only for more audiences than that has room for. */}
        <section aria-label={searching ? "Found columns" : `Rules for ${table.name}`} className="mx-auto w-full overflow-clip rounded-xl border border-line-raised bg-background" style={{ maxWidth: Math.max(760, rulesWidth(data.audiences.length) + 2) }}>
          {searching ? (
            <FoundColumns source={source} rules={data} draft={draft} setDraft={setDraft} teams={teamList} q={search.notice ? "" : q} notice={search.notice ?? null} onClear={showTable} />
          ) : (
            <>
              <div className="flex min-h-11 items-center gap-2 border-b border-line-subtle px-2 py-1.5">
                <TablePicker tables={data.tables} value={tableId(table)} onPick={onTable} />
                <span className="min-w-0 flex-1 truncate pl-0.5 text-xs text-muted-foreground">
                  {table.columns.length.toLocaleString("en-US")} {table.columns.length === 1 ? "column" : "columns"}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setBulk(true)}>
                  Set a whole table
                </Button>
              </div>
              <OneTable table={table} rules={data} draft={draft} setDraft={setDraft} teams={teamList} people={people} onEdit={(audience) => setDialog({ mode: "edit", audience })} />
            </>
          )}
        </section>
      </div>
      <AudienceViews
        source={source}
        audiences={data.audiences}
        teams={teamList}
        people={people}
        problem={members.data ? null : members.error}
        onRetry={() => void members.refetch()}
        onAdd={() => setDialog({ mode: "add" })}
        onEdit={(audience) => setDialog({ mode: "edit", audience })}
      />
      <SampleRows table={table} draft={draft} audiences={data.audiences} teams={teamList} map={detailed} />
      <EnforceSection source={source} rules={data} />
      <AudienceDialog state={dialog} sourceId={source.id} audiences={data.audiences} teams={teamList} onClose={() => setDialog(null)} />
      <RecommendedDialog open={recommending} onOpenChange={setRecommending} source={source} rules={data} teams={teamList} />
      <BulkDialog open={bulk} onOpenChange={setBulk} source={source} rules={data} table={table} />
    </div>
  );
}

/** Columns nobody has decided about are hidden from everyone: the recommended rules set them in one go. */
function NoRuleYet({ count, onRecommend }: { count: number; onRecommend: () => void }) {
  const one = count === 1;
  return (
    <p className="flex items-start gap-2 rounded-lg bg-tint px-3 py-2 text-xs text-tint-foreground">
      <MaskedIcon className="mt-0.5 size-3.5" />
      <span className="min-w-0">
        {count.toLocaleString("en-US")} {one ? "column has" : "columns have"} no rule yet. Nobody sees {one ? "it" : "them"} until {one ? "it has" : "they have"} one.{" "}
        <button type="button" onClick={onRecommend} className="rounded-sm underline underline-offset-2 outline-none hover:no-underline focus-visible:no-underline">
          Use recommended rules
        </button>
      </span>
    </p>
  );
}

function OneTable({
  table,
  rules,
  draft,
  setDraft,
  teams,
  people,
  onEdit,
}: {
  table: TableRules;
  rules: SourceRules;
  draft: RulesDraft;
  setDraft: (update: (previous: RulesDraft) => RulesDraft) => void;
  teams: readonly Team[];
  /** `null` until it is known who there is. */
  people: ReadonlyArray<{ audience: Audience | null }> | null;
  onEdit: (audience: Audience) => void;
}) {
  const lines = table.columns.map((column) => {
    const ref = { schema: table.schema, table: table.name, column: column.name };
    return lineOf(ref, column, draft[columnKey(ref)]);
  });
  const countOf = (audience: Audience | null) => {
    if (!people) return "";
    const count = people.filter((each) => (each.audience?.id ?? null) === (audience?.id ?? null)).length;
    return `${count.toLocaleString("en-US")} ${count === 1 ? "person" : "people"}`;
  };
  // Everyone else sees a column or doesn't: a mask is something an audience gets.
  const menuOf = (audience: Audience | null): ReactNode => (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>
          Every column of {table.name}, for {audience?.name ?? restName(rules.audiences).toLowerCase()}
        </DropdownMenuLabel>
        {LEVELS.filter((level) => audience || level !== "masked").map((level) => (
          <DropdownMenuItem key={level} onClick={() => setDraft((previous) => setTableLevel(previous, rules, table, audience?.id ?? null, level))}>
            <LevelIcon level={level} />
            {LEVEL_LABELS[level]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
      {audience ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onEdit(audience)}>Edit name and team folders</DropdownMenuItem>
        </>
      ) : null}
    </>
  );
  return (
    <RulesTable
      label={`Rules for ${table.name}`}
      groups={[{ key: tableId(table), lines }]}
      audiences={rules.audiences}
      teams={teams}
      countOf={countOf}
      menuOf={menuOf}
      onLevel={(line, audienceId, level) => setDraft((previous) => setLevel(previous, rules, line, audienceId, level))}
      onMask={(line, mask) => setDraft((previous) => setMask(previous, rules, line, mask))}
    />
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading the rules" className={cn(COLUMN, "flex flex-col gap-3")}>
      <Skeleton className="h-8 w-full rounded-lg" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}
