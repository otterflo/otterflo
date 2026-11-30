import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { GridTableIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { recommendedDryRunQuery, useApplyRecommended, type RecommendedColumn, type RecommendedResult, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import {
  countedLevel,
  countsText,
  groupByTable,
  listedColumns,
  overrideLevel,
  overrideMask,
  overridesInput,
  resetOverride,
  tableLabel,
  type Overrides,
} from "./recommended";
import { columnKey } from "./rules";
import { AudienceSquares, CELL, DEFAULT_CELL, LevelControl, MaskMenu } from "./rule-controls";
import { LEVEL_LABELS, LevelIcon } from "./source-bits";

/**
 * Use recommended rules (contracts/data-sources.md, "Recommended rules"): the API's name rules for
 * every column with no rule (or every column, replacing what is set), shown as a dry run first:
 * the counts, each audience's, and the columns that end up masked or hidden, by table. Any of
 * them can change before Apply; each change runs the dry run again, so the counts stay true.
 */
export function RecommendedDialog({
  open,
  onOpenChange,
  source,
  rules,
  teams,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: Source;
  rules: SourceRules;
  teams: readonly Team[];
}) {
  // Each opening starts again from the recommendation: the dialog stays mounted while it closes.
  const [opened, setOpened] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpened((n) => n + 1);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[920px]">
        {open || opened > 0 ? <RecommendedBody key={opened} source={source} rules={rules} teams={teams} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RecommendedBody({ source, rules, teams, onDone }: { source: Source; rules: SourceRules; teams: readonly Team[]; onDone: () => void }) {
  const unset = rules.unset ?? 0;
  const [replace, setReplace] = useState(unset === 0);
  const [overrides, setOverrides] = useState<Overrides>({});
  const seen = useRef(new Map<string, RecommendedColumn>());
  const input = { ...(replace ? { replace: true } : {}), ...(Object.keys(overrides).length ? { overrides: overridesInput(overrides) } : {}) };
  const dryRun = useQuery({ ...recommendedDryRunQuery(source.id, input), placeholderData: keepPreviousData });
  const apply = useApplyRecommended(source.id);

  const result = dryRun.data;
  if (result) for (const column of result.columns) if (!seen.current.has(columnKey(column))) seen.current.set(columnKey(column), column);
  const rows = result ? listedColumns(result.columns, seen.current, overrides) : [];
  const audienceIds = rules.audiences.map((audience) => audience.id);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Use recommended rules</DialogTitle>
        <DialogDescription>
          By column name: secrets are hidden from everyone, personal data is masked for your audiences and hidden from everyone else, and the rest is visible. Change any
          column before you apply. Values are never read.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={replace}
            onCheckedChange={(checked) => {
              setReplace(checked === true);
              // A change to a column the new scope doesn't set would be refused.
              setOverrides({});
            }}
          />
          <span className="text-foreground">Replace rules already set</span>
          <span>
            {replace ? "Every column gets the recommendation." : `Only the ${unset.toLocaleString("en-US")} ${unset === 1 ? "column" : "columns"} with no rule; the rest stay as they are.`}
          </span>
        </label>
        {dryRun.isError && !result ? (
          <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2.5 text-xs">
            <span className="min-w-0 flex-1 text-destructive">{queryErrorText(dryRun.error)}</span>
            <Button variant="outline" size="sm" onClick={() => void dryRun.refetch()}>
              Try again
            </Button>
          </div>
        ) : !result ? (
          <Skeleton className="h-[220px] w-full rounded-xl" />
        ) : (
          <>
            <Summary result={result} rules={rules} teams={teams} updating={dryRun.isFetching} />
            {result.counts.columns === 0 ? (
              <p className="rounded-md bg-muted px-3 py-2.5 text-xs text-muted-foreground">
                Every column has a rule already. Tick Replace rules already set to give every column the recommendation.
              </p>
            ) : rows.length === 0 ? (
              <p className="rounded-md bg-muted px-3 py-2.5 text-xs text-muted-foreground">No column looks like a secret or personal data: every one of them becomes visible.</p>
            ) : (
              <ColumnList
                rows={rows}
                rules={rules}
                teams={teams}
                audienceIds={audienceIds}
                overrides={overrides}
                setOverrides={setOverrides}
                truncated={result.truncated}
              />
            )}
          </>
        )}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button
          shortcut="mod+enter"
          disabled={!result || result.counts.columns === 0 || dryRun.isFetching}
          loading={apply.isPending}
          onClick={() =>
            apply.mutate(input, {
              onSuccess: (applied) => {
                toast.success("Recommended rules applied", { description: countsText(applied.counts) });
                onDone();
              },
              onError: (error) => toast.error(queryErrorText(error)),
            })
          }
        >
          {result && result.counts.columns > 0 ? `Apply to ${result.counts.columns.toLocaleString("en-US")} ${result.counts.columns === 1 ? "column" : "columns"}` : "Apply"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** "412 visible · 38 masked · 9 hidden", then each audience's, Everyone else last. */
function Summary({ result, rules, teams, updating }: { result: RecommendedResult; rules: SourceRules; teams: readonly Team[]; updating: boolean }) {
  return (
    <section aria-label="What it sets" className="flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
      <div className="flex items-center gap-3">
        {(["visible", "masked", "hidden"] as const).map((level) => (
          <span key={level} className="flex items-center gap-1.5">
            <span className={cn("flex size-6 items-center justify-center rounded-md", level === "masked" ? "bg-tint text-tint-foreground" : "bg-muted text-foreground")}>
              <LevelIcon level={level} className="size-3.5" />
            </span>
            <span className="text-md font-semibold tabular-nums">{result.counts[level].toLocaleString("en-US")}</span>
            <span className="text-xs text-muted-foreground">{LEVEL_LABELS[level].toLowerCase()}</span>
          </span>
        ))}
        <span className="flex-1" />
        {updating ? <Spinner className="size-3.5 text-muted-foreground" /> : null}
        <span className="text-xs text-muted-foreground">
          of {result.counts.columns.toLocaleString("en-US")} {result.counts.columns === 1 ? "column" : "columns"}
        </span>
      </div>
      <ul className="flex flex-col gap-1 border-t border-border pt-2.5">
        {result.audiences.map((row) => {
          const audience = row.id ? (rules.audiences.find((item) => item.id === row.id) ?? null) : null;
          return (
            <li key={row.id ?? "default"} className="flex h-5 items-center gap-2 text-xs">
              <AudienceSquares audience={audience} teams={teams} size={12} />
              <span className="w-36 shrink-0 truncate">{row.id ? row.name : "Everyone else"}</span>
              <span className="text-muted-foreground tabular-nums">{countsText(row)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The masked and hidden columns, by table, each with its levels and mask. */
function ColumnList({
  rows,
  rules,
  teams,
  audienceIds,
  overrides,
  setOverrides,
  truncated,
}: {
  rows: Array<RecommendedColumn & { key: string }>;
  rules: SourceRules;
  teams: readonly Team[];
  audienceIds: readonly string[];
  overrides: Overrides;
  setOverrides: (update: (previous: Overrides) => Overrides) => void;
  truncated: boolean;
}) {
  const groups = groupByTable(rows);
  return (
    <section aria-label="Masked and hidden columns" className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-2 pl-1">
        <h3 className="text-sm font-semibold">Masked and hidden columns</h3>
        <span className="text-xs text-muted-foreground">
          {rows.length.toLocaleString("en-US")} in {groups.length} {groups.length === 1 ? "table" : "tables"}
          {truncated ? " · the first 5,000" : ""}
        </span>
      </div>
      <div className="max-h-[340px] overflow-auto rounded-xl border border-border">
        <div role="table" aria-label="Masked and hidden columns" className="flex min-w-max flex-col">
          <div role="row" className="sticky top-0 z-10 flex h-9 shrink-0 items-center border-b border-border bg-sidebar pl-3">
            <div role="columnheader" className="w-[260px] shrink-0 pr-3 text-xs font-medium text-muted-foreground">
              Column
            </div>
            {rules.audiences.map((audience) => (
              <div role="columnheader" key={audience.id} className={cn(CELL, "flex min-w-0 items-center gap-1.5 pr-2")}>
                <AudienceSquares audience={audience} teams={teams} size={12} />
                <span className="truncate text-xs font-semibold">{audience.name}</span>
              </div>
            ))}
            <div role="columnheader" className={cn(DEFAULT_CELL, "flex items-center gap-1.5 pr-2")}>
              <AudienceSquares audience={null} teams={teams} size={12} />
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
                <span className="text-xs text-muted-foreground">{group.columns.length}</span>
              </div>
              {group.columns.map((row) => {
                const changed = overrides[row.key];
                const level = countedLevel(row, audienceIds);
                return (
                  <div role="row" key={row.key} className="flex h-10 shrink-0 items-center border-b border-border pl-3 last:border-b-0">
                    <div role="rowheader" className="flex w-[260px] shrink-0 items-center gap-2 pr-3">
                      <div className="flex min-w-0 flex-col">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-medium" title={row.column}>
                            {row.column}
                          </span>
                          <span className="shrink-0 truncate text-xs text-muted-foreground">{row.type}</span>
                        </span>
                        <span className="truncate text-2xs text-muted-foreground">{changed ? `Changed by you · ${LEVEL_LABELS[level].toLowerCase()}` : (row.reason ?? "Changed by you")}</span>
                      </div>
                      <span className="flex-1" />
                      {level === "masked" ? (
                        <MaskMenu column={{ name: row.column, mask: row.mask }} changed={changed?.mask !== undefined} onPick={(mask) => setOverrides((previous) => overrideMask(previous, row, mask))} />
                      ) : null}
                      {changed ? (
                        <Button variant="link" size="sm" className="h-5 px-0 text-2xs" onClick={() => setOverrides((previous) => resetOverride(previous, row))}>
                          Reset
                        </Button>
                      ) : null}
                    </div>
                    {rules.audiences.map((audience) => (
                      <div role="cell" key={audience.id} className={cn(CELL, "flex items-center")}>
                        <LevelControl
                          label={`${row.column} for ${audience.name}`}
                          value={row.audiences[audience.id] ?? "hidden"}
                          changed={changed?.audiences?.[audience.id] !== undefined}
                          onChange={(next) => setOverrides((previous) => overrideLevel(previous, row, audience.id, next))}
                        />
                      </div>
                    ))}
                    <div role="cell" className={cn(DEFAULT_CELL, "flex items-center")}>
                      <LevelControl
                        label={`${row.column} for everyone else`}
                        value={row.default}
                        levels={["visible", "hidden"]}
                        changed={changed?.default !== undefined}
                        onChange={(next) => setOverrides((previous) => overrideLevel(previous, row, null, next))}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
