import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import {
  Add01Icon,
  AgentSparkleIcon,
  ArrowRight02Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  MoreHorizontalIcon,
  ShieldCheckIcon,
  GridTableIcon,
  Layers01Icon,
  Search01Icon,
  UserIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery, teamsQuery } from "@/lib/api/queries";
import type { Member, Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import {
  rulesQuery,
  setupScriptQuery,
  usePatchRules,
  usePutAudiences,
  useTestSource,
  useUpdateSource,
  type Audience,
  type RulesTable,
  type Source,
  type SourceRules,
} from "./api";
import { AudienceDialog, type AudienceDialogState } from "./audience-dialog";
import { BulkDialog } from "./bulk-dialog";
import { ColumnSearchView } from "./column-search";
import { RecommendedDialog } from "./recommended-dialog";
import { AudienceSquares, CELL, DEFAULT_CELL, LevelControl, MaskMenu, NoRuleChip } from "./rule-controls";
import {
  audiencesInput,
  changeCount,
  columnKey,
  emptyDraft,
  moveAudience,
  rebase,
  sampleRows,
  seenByAudience,
  setLevel,
  setMask,
  setTableLevel,
  toPatch,
  whoGetsWhich,
  withDraft,
  type RulesDraft,
} from "./rules";
import { Chip, CopyButton, LEVEL_LABELS, LevelIcon, MaskedIcon } from "./source-bits";
import type { MaskingSearch } from "./search";
import { findTable } from "./table-query";
import { queryErrorText } from "./errors";

type Person = Member & { teamIds?: string[] };

/** The top bar's part while Masking is open: unsaved changes, Discard and Save. */
export function MaskingActions({ sourceId, draft, setDraft }: { sourceId: string; draft: RulesDraft; setDraft: (draft: RulesDraft) => void }) {
  const patch = usePatchRules(sourceId);
  const count = changeCount(draft);

  useEffect(() => {
    if (count === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [count]);

  return (
    <>
      {count > 0 ? (
        <span className="flex items-center gap-[5px] pr-2 text-xs text-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full bg-warning" />
          {count} unsaved {count === 1 ? "change" : "changes"}
        </span>
      ) : null}
      <Button variant="ghost" size="sm" shortcut="escape" disabled={count === 0 || patch.isPending} onClick={() => setDraft(emptyDraft)}>
        Discard
      </Button>
      <Button
        size="sm"
        shortcut="mod+s"
        disabled={count === 0}
        loading={patch.isPending}
        onClick={() =>
          patch.mutate(toPatch(draft), {
            onSuccess: (rules) => {
              setDraft(rebase(draft, rules));
              toast.success("Masking saved");
            },
            onError: (error) => toast.error(queryErrorText(error)),
          })
        }
      >
        Save masking
      </Button>
    </>
  );
}

/**
 * Masking (W38): for each column of a table, what each audience sees, and Everyone else (visible
 * columns only). Changes stay unsaved until Save. At the right, what each team gets, and the
 * optional database roles.
 */
export function MaskingTab({
  source,
  tableId,
  draft,
  setDraft,
  search,
  onSearch,
}: {
  source: Source;
  tableId: string | undefined;
  draft: RulesDraft;
  setDraft: (draft: RulesDraft | ((previous: RulesDraft) => RulesDraft)) => void;
  /** An Inbox item's columns to list, or the recommended rules to open (from Connect). */
  search: MaskingSearch;
  onSearch: (next: MaskingSearch) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const rules = useQuery(rulesQuery(source.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const members = useQuery(membersQuery(workspace.id));
  const [dialog, setDialog] = useState<AudienceDialogState | null>(null);
  const [recommending, setRecommending] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");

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

  if (rules.isPending) return <MaskingSkeleton />;
  if (rules.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-16">
        <p className="text-sm text-destructive">{queryErrorText(rules.error)}</p>
        <Button size="sm" variant="outline" onClick={() => void rules.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const data = rules.data;
  const table = findTable(data.tables, tableId) ?? data.tables[0];
  if (!table) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-16 text-center">
        <h2 className="text-md font-semibold">No tables yet</h2>
        <p className="max-w-[420px] text-xs text-muted-foreground">Test the connection under Access: the test reads the tables, and their columns show here, each hidden until you set it.</p>
      </div>
    );
  }
  const teamList = teams.data ?? [];
  const general = teamList.find((team) => team.isGeneral)?.id ?? null;
  const people = whoGetsWhich((members.data ?? []) as Person[], data.audiences, source.teamId, general);

  const searching = Boolean(search.notice) || q.length > 0;
  return (
    <div className="flex min-h-0 flex-1 gap-6 overflow-auto px-6 pt-4 pb-6">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {searching ? null : <TableHeading table={table} />}
        <div className="flex items-center gap-2">
          <InputGroup className="h-7 max-w-[320px]">
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Find columns in every table"
              placeholder="Find columns in every table"
              spellCheck={false}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (search.notice) onSearch({});
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && text) {
                  event.stopPropagation();
                  setText("");
                }
              }}
            />
          </InputGroup>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => setBulk(true)}>
            <HugeiconsIcon icon={Layers01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Set a whole table
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRecommending(true)}>
            <HugeiconsIcon icon={ShieldCheckIcon} strokeWidth={1.75} data-icon="inline-start" />
            Recommended rules
          </Button>
        </div>
        {unset > 0 && !searching ? <UnsetBar unset={unset} onRecommend={() => setRecommending(true)} /> : null}
        {searching ? (
          <ColumnSearchView
            source={source}
            rules={data}
            draft={draft}
            setDraft={setDraft}
            teams={teamList}
            q={search.notice ? "" : q}
            notice={search.notice ?? null}
            onClear={() => {
              setText("");
              setQ("");
              onSearch({});
            }}
          />
        ) : (
          <RulesGrid
            table={table}
            rules={data}
            draft={draft}
            teams={teamList}
            people={people}
            setDraft={setDraft}
            sourceId={source.id}
            onEdit={(audience) => setDialog({ mode: "edit", audience })}
          />
        )}
        <section aria-label="Who gets which view" className="flex flex-col gap-2 pt-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Who gets which view</h2>
            <span className="min-w-0 truncate text-xs text-muted-foreground">People who can read {source.folder.name}, and their agents</span>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setDialog({ mode: "add" })}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Add audience
            </Button>
          </div>
          {members.isPending ? (
            <Skeleton className="h-14 w-full rounded-lg" />
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
              {people.map(({ person, audience }) => (
                <li key={person.userId} className="flex flex-col gap-2 rounded-lg border border-border p-2.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-[8px] font-semibold">
                      {initials(person.name)}
                    </span>
                    <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-agent text-primary-foreground" title="And their agents">
                      <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} className="size-3" />
                    </span>
                    <span className="min-w-0 truncate text-xs font-medium">{person.name}</span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                    <AudienceSquares audience={audience} teams={teamList} size={12} />
                    <span className="min-w-0 truncate text-xs">{audience?.name ?? "Everyone else"}</span>
                  </div>
                </li>
              ))}
              {people.length === 0 ? <li className="text-xs text-muted-foreground">Nobody can read this folder yet.</li> : null}
            </ul>
          )}
        </section>
      </div>
      <aside className="flex w-[356px] shrink-0 flex-col gap-3">
        <WhatEachTeamSees table={table} draft={draft} audiences={data.audiences} teams={teamList} />
        <EnforceCard source={source} rules={data} />
      </aside>
      <AudienceDialog state={dialog} sourceId={source.id} audiences={data.audiences} teams={teamList} onClose={() => setDialog(null)} />
      <RecommendedDialog open={recommending} onOpenChange={setRecommending} source={source} rules={data} teams={teamList} />
      <BulkDialog open={bulk} onOpenChange={setBulk} source={source} rules={data} table={table} />
    </div>
  );
}

function TableHeading({ table }: { table: RulesTable }) {
  const meta = [table.rows !== undefined ? `${table.rows.toLocaleString("en-US")} rows` : null, `${table.columns.length} ${table.columns.length === 1 ? "column" : "columns"}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex items-center gap-2">
      <HugeiconsIcon icon={GridTableIcon} strokeWidth={1.5} aria-hidden className="size-4 text-foreground" />
      <h2 className="text-md font-semibold">{table.name}</h2>
      <span className="text-xs text-muted-foreground">{meta}</span>
      <span className="flex-1" />
      <div aria-hidden className="flex items-center gap-3 text-xs text-muted-foreground">
        {(["visible", "masked", "hidden"] as const).map((level) => (
          <span key={level} className="flex items-center gap-1">
            <LevelIcon level={level} className="size-3" />
            {LEVEL_LABELS[level]}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Columns with no rule are hidden from everyone: the recommended rules set them in one go. */
function UnsetBar({ unset, onRecommend }: { unset: number; onRecommend: () => void }) {
  return (
    <div className="flex min-h-[34px] shrink-0 items-center gap-2 rounded-md bg-tint px-2.5 py-1.5">
      <MaskedIcon className="size-3.5 text-tint-foreground" />
      <span className="text-xs font-medium whitespace-nowrap text-tint-foreground">
        {unset.toLocaleString("en-US")} {unset === 1 ? "column has" : "columns have"} no rule yet
      </span>
      <span className="min-w-0 truncate text-xs text-foreground">Nobody sees {unset === 1 ? "it" : "them"} until you set {unset === 1 ? "it" : "them"}.</span>
      <span className="flex-1" />
      <Button variant="link" size="sm" className="h-5 px-1 text-xs" onClick={onRecommend}>
        Use recommended rules
      </Button>
    </div>
  );
}

function RulesGrid({
  table,
  rules,
  draft,
  teams,
  people,
  setDraft,
  sourceId,
  onEdit,
}: {
  table: RulesTable;
  rules: SourceRules;
  draft: RulesDraft;
  teams: readonly Team[];
  people: ReadonlyArray<{ audience: Audience | null }>;
  setDraft: (update: (previous: RulesDraft) => RulesDraft) => void;
  sourceId: string;
  onEdit: (audience: Audience) => void;
}) {
  const put = usePutAudiences(sourceId);
  const [removing, setRemoving] = useState<Audience | null>(null);
  const counts = useMemo(() => {
    const map = new Map<string | null, number>();
    for (const { audience } of people) map.set(audience?.id ?? null, (map.get(audience?.id ?? null) ?? 0) + 1);
    return map;
  }, [people]);
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name;

  const saveOrder = (next: Audience[]) =>
    put.mutate(audiencesInput(next), { onError: (error) => toast.error(queryErrorText(error)) });

  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <div role="table" aria-label={`Rules for ${table.name}`} className="flex min-w-max flex-col">
        <div role="row" className="flex h-12 shrink-0 items-center border-b border-border bg-sidebar pl-3">
          <div role="columnheader" className="min-w-40 flex-1 pr-3 text-xs font-medium text-muted-foreground">
            Column
          </div>
          {rules.audiences.map((audience, index) => {
            const names = audience.teamIds.map(teamName).filter(Boolean);
            const n = counts.get(audience.id) ?? 0;
            return (
              <div role="columnheader" key={audience.id} className={cn(CELL, "flex items-center gap-1 pr-2")}>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <AudienceSquares audience={audience} teams={teams} size={14} />
                    <span className="truncate text-xs font-semibold text-foreground">{audience.name}</span>
                  </div>
                  <span className="truncate text-2xs text-muted-foreground">
                    {names.length > 1 ? `${names.join(", ")} · ${n}` : `${n} ${n === 1 ? "person" : "people"}`}
                  </span>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${audience.name} options`} />}>
                    <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{table.name}</DropdownMenuLabel>
                      {(["visible", "masked", "hidden"] as const).map((level) => (
                        <DropdownMenuItem key={level} onClick={() => setDraft((previous) => setTableLevel(previous, rules, table, audience.id, level))}>
                          <LevelIcon level={level} />
                          Every column {LEVEL_LABELS[level].toLowerCase()}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={index === 0} onClick={() => saveOrder(moveAudience(rules.audiences, audience.id, -1))}>
                      Move up: more open
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={index === rules.audiences.length - 1} onClick={() => saveOrder(moveAudience(rules.audiences, audience.id, 1))}>
                      Move down: less open
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onEdit(audience)}>Edit name and teamspaces</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setRemoving(audience)}>
                      Remove audience
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
          <div role="columnheader" className={cn(DEFAULT_CELL, "flex items-center gap-1 pr-2")}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-center gap-1.5">
                <AudienceSquares audience={null} teams={teams} size={14} />
                <span className="truncate text-xs font-semibold text-foreground">Everyone else</span>
              </div>
              <span className="truncate text-2xs text-muted-foreground">Visible only · {counts.get(null) ?? 0}</span>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Everyone else options" />}>
                <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{table.name}</DropdownMenuLabel>
                  {(["visible", "hidden"] as const).map((level) => (
                    <DropdownMenuItem key={level} onClick={() => setDraft((previous) => setTableLevel(previous, rules, table, null, level))}>
                      <LevelIcon level={level} />
                      Every column {LEVEL_LABELS[level].toLowerCase()}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {table.columns.map((saved) => {
          const ref = { schema: table.schema, table: table.name, column: saved.name };
          const key = columnKey(ref);
          const changes = draft[key];
          const column = withDraft(saved, changes);
          const maskedAnywhere = Object.values(column.audiences).includes("masked");
          return (
            <div role="row" key={saved.name} className="flex h-10 shrink-0 items-center border-b border-border pl-3 last:border-b-0">
              <div role="rowheader" className="flex min-w-40 flex-1 items-center gap-2 pr-3">
                <span className="truncate text-sm font-medium" title={saved.name}>
                  {saved.name}
                </span>
                <span className="shrink-0 truncate text-xs text-muted-foreground">{saved.type}</span>
                {saved.set === false && !changes ? <NoRuleChip /> : null}
                {maskedAnywhere || saved.suggestion?.access === "masked" ? (
                  <MaskMenu
                    column={maskedAnywhere || changes?.mask || !saved.suggestion ? column : { ...column, mask: saved.suggestion.mask }}
                    changed={changes?.mask !== undefined}
                    onPick={(mask) => setDraft((previous) => setMask(previous, rules, ref, mask))}
                  />
                ) : null}
              </div>
              {rules.audiences.map((audience) => (
                <div role="cell" key={audience.id} className={cn(CELL, "flex items-center")}>
                  <LevelControl
                    label={`${saved.name} for ${audience.name}`}
                    value={column.audiences[audience.id] ?? "hidden"}
                    changed={changes?.audiences?.[audience.id] !== undefined}
                    onChange={(level) => setDraft((previous) => setLevel(previous, rules, ref, audience.id, level))}
                  />
                </div>
              ))}
              <div role="cell" className={cn(DEFAULT_CELL, "flex items-center")}>
                <LevelControl
                  label={`${saved.name} for everyone else`}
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
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its levels for every column go with it. Its people get the next audience that has one of their teams, or Everyone else.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              loading={put.isPending}
              onClick={() => {
                if (!removing) return;
                put.mutate(audiencesInput(rules.audiences.filter((audience) => audience.id !== removing.id)), {
                  onSuccess: () => {
                    toast.success(`Removed ${removing.name}`);
                    setRemoving(null);
                  },
                  onError: (error) => toast.error(queryErrorText(error)),
                });
              }}
            >
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * A tiny map of the table (W38, side): a cell per column for each audience. Under it, one made-up
 * row as each audience gets it, from the masks, with unsaved changes applied.
 */
function WhatEachTeamSees({ table, draft, audiences, teams }: { table: RulesTable; draft: RulesDraft; audiences: readonly Audience[]; teams: readonly Team[] }) {
  const rows = seenByAudience(table, draft, audiences);
  const samples = sampleRows(table, draft, audiences);
  const masked = table.columns.map((_, index) => rows.some((row) => row.levels[index] === "masked"));
  return (
    <section aria-label="What each team sees" className="flex flex-col gap-3 rounded-xl border border-border p-3.5">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">What each team sees</h2>
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">
          {table.name} · {table.columns.length} {table.columns.length === 1 ? "column" : "columns"}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <div aria-hidden className="flex h-3.5 shrink-0 items-end gap-[3px] pl-[114px]">
          {table.columns.map((column, index) => (
            <span key={column.name} className="max-w-7 min-w-0 flex-1 truncate text-center text-[10px] leading-3 font-medium text-tint-foreground">
              {masked[index] ? column.name : ""}
            </span>
          ))}
        </div>
        {rows.map((row) => {
          const audience = audiences.find((item) => item.id === row.audienceId) ?? null;
          return (
            <div key={row.audienceId ?? "default"} className="flex items-center gap-[3px]">
              <div className="flex w-[114px] shrink-0 items-center gap-1.5">
                <AudienceSquares audience={audience} teams={teams} size={12} />
                <span className="truncate text-xs">{audience?.name ?? "Everyone else"}</span>
              </div>
              {row.levels.map((level, index) => (
                <span
                  key={index}
                  title={`${table.columns[index]!.name}: ${LEVEL_LABELS[level]}`}
                  className={cn(
                    "flex h-5 max-w-7 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-[4px]",
                    level === "visible" && "bg-primary",
                    level === "masked" && "border border-tint-foreground/30 bg-tint",
                    level === "hidden" && "border border-dashed border-border-focus",
                  )}
                >
                  {level === "masked" ? (
                    <>
                      <span className="size-[3px] rounded-full bg-tint-foreground" />
                      <span className="size-[3px] rounded-full bg-tint-foreground" />
                      <span className="size-[3px] rounded-full bg-tint-foreground" />
                    </>
                  ) : null}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <div className="flex flex-col border-t border-border pt-2.5">
        <p
          className="pb-1.5 text-xs text-muted-foreground"
          title="Made-up values, masked as each audience's rules say. A person gets the first audience with one of their teams."
        >
          A sample row, as each team gets it
        </p>
        {samples.map((sample) => {
          const audience = audiences.find((item) => item.id === sample.audienceId) ?? null;
          return (
            <div key={sample.audienceId ?? "default"} className="flex h-6 min-w-0 shrink-0 items-center gap-2">
              <AudienceSquares audience={audience} teams={teams} size={12} />
              <span className="sr-only">{audience?.name ?? "Everyone else"}:</span>
              <span className="min-w-0 truncate text-xs text-foreground">
                {sample.parts.length === 0 ? (
                  <span className="text-muted-foreground">Nothing of these columns</span>
                ) : (
                  sample.parts.map((part, index) => (
                    <span key={part.column}>
                      {index > 0 ? " · " : null}
                      <span className={part.masked ? "text-tint-foreground" : undefined} title={part.masked ? `${part.column}: masked` : part.column}>
                        {part.text}
                      </span>
                    </span>
                  ))
                )}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The optional database roles and masked views (W38, side), with the script to run. */
function EnforceCard({ source, rules }: { source: Source; rules: SourceRules }) {
  const { workspace } = useActiveWorkspace();
  const update = useUpdateSource(workspace.id);
  const test = useTestSource(workspace.id);
  const script = useQuery({ ...setupScriptQuery(source.id), enabled: rules.tables.length > 0 });
  const roles = rules.audiences.length + 1;
  const firstSchema = source.schemas[0] ?? "public";
  const views = roles * rules.tables.filter((table) => table.schema === firstSchema).length;
  const database = source.enforcement === "database";
  const outOfDate = database && /out of date/.test(source.statusMessage ?? "");
  const state: { label: string; tone: "muted" | "success" | "warning" | "destructive" } = !database
    ? { label: "Off", tone: "muted" }
    : source.status === "untested"
      ? { label: "Not checked", tone: "muted" }
      : outOfDate
        ? { label: "Out of date", tone: "warning" }
        : source.status === "ready" || source.status === "warning"
          ? { label: "In place", tone: "success" }
          : { label: "Not run", tone: "destructive" };
  const lines = script.data ? script.data.trimEnd().split("\n") : [];
  const preview = lines.slice(0, 12);

  return (
    <section aria-label="Enforce in the database" className="flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
      <div className="flex items-center gap-2">
        <HugeiconsIcon icon={ShieldCheckIcon} strokeWidth={1.6} aria-hidden className="size-4 text-foreground" />
        <h2 className="text-sm font-semibold">Enforce in the database</h2>
        <Chip className="border border-border bg-transparent text-muted-foreground">Optional</Chip>
        <span className="flex-1" />
        <span className="flex items-center gap-[5px] text-xs text-muted-foreground">
          <span
            aria-hidden
            className={cn(
              "size-2.5 rounded-[3px]",
              state.tone === "muted" && "border border-dashed border-border-focus",
              state.tone === "success" && "bg-success",
              state.tone === "warning" && "bg-warning",
              state.tone === "destructive" && "bg-destructive",
            )}
          />
          {state.label}
        </span>
      </div>
      <label className="flex items-start gap-2.5 text-xs text-muted-foreground">
        <Switch
          checked={database}
          disabled={update.isPending}
          onCheckedChange={(checked) =>
            update.mutate(
              { sourceId: source.id, enforcement: checked ? "database" : "checker" },
              {
                onSuccess: () => toast.success(checked ? "Database roles on. Run the script, then Check." : "Database roles off"),
                onError: (error) => toast.error(queryErrorText(error)),
              },
            )
          }
        />
        <span>
          Each audience reads through a read-only role and masked views, under Otterflo's own column check. Switching sets the source back to untested until Check passes.
        </span>
      </label>
      <div className="flex items-center gap-1.5">
        <span className="flex h-[22px] items-center gap-1 rounded-sm bg-muted px-[7px] text-xs">
          <HugeiconsIcon icon={UserIcon} strokeWidth={2} aria-hidden className="size-3" />
          {roles} read-only {roles === 1 ? "role" : "roles"}
        </span>
        <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-border-focus" />
        <span className="flex h-[22px] items-center gap-1 rounded-sm bg-muted px-[7px] text-xs">
          <MaskedIcon className="size-3" />
          {views} masked {views === 1 ? "view" : "views"}
        </span>
      </div>
      <div className="flex flex-col overflow-hidden rounded-md border border-border bg-muted">
        <div className="flex h-[30px] shrink-0 items-center gap-1.5 border-b border-border pr-1 pl-2.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium">otterflo-setup.sql</span>
          {script.data ? <span className="text-xs text-muted-foreground">{lines.length} lines</span> : null}
          {script.data ? <CopyButton text={script.data} shortcut="shift+mod+c" className="bg-background" /> : null}
        </div>
        <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-[17px] text-foreground">
          {script.isPending ? "Writing the script" : script.isError ? queryErrorText(script.error) : preview.join("\n")}
          {lines.length > preview.length ? <span className="text-muted-foreground">{`\n-- ${lines.length - preview.length} more lines: copy the whole script`}</span> : null}
        </pre>
      </div>
      <div className="flex items-center gap-1.5">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {test.data && test.data.source.id === source.id ? (test.data.check.message ?? "Checked") : "Run it once as the database owner, and again after the rules change."}
        </span>
        <Button
          variant="ghost"
          size="sm"
          shortcut="mod+r"
          loading={test.isPending}
          onClick={() => test.mutate(source.id, { onError: (error) => toast.error(queryErrorText(error)) })}
        >
          Check
        </Button>
      </div>
    </section>
  );
}

function MaskingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the rules" className="flex flex-1 gap-6 px-6 pt-4">
      <div className="flex flex-1 flex-col gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-[34px] w-full rounded-md" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
      <Skeleton className="h-72 w-[356px] rounded-xl" />
    </div>
  );
}
