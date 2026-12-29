import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import type { Team } from "@/lib/api/types";
import { LEVELS, recommendedDryRunQuery, useApplyRecommended, type RecommendedColumn, type RecommendedResult, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import { countsText, groupByTable, listedColumns, overrideLevel, overrideMask, overridesInput, resetOverride, tableLabel, type Overrides } from "./recommended";
import { columnKey } from "./rules";
import { RulesTable } from "./rules-table";
import { LEVEL_LABELS, LevelIcon, RelationIcon } from "./source-bits";

const many = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "column" : "columns"}`;

/**
 * The recommended rules, by the names of columns: what they would set is shown before they set anything. The
 * columns that end up masked or hidden are listed by table, and each can be changed first. Every change asks
 * again what would be set, so the counts are always true.
 */
export function RecommendedDialog({ open, onOpenChange, source, rules, teams }: { open: boolean; onOpenChange: (open: boolean) => void; source: Source; rules: SourceRules; teams: readonly Team[] }) {
  // Each opening starts again from the recommendation: the dialog stays mounted while it closes.
  const [opened, setOpened] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpened((n) => n + 1);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[820px]">{open || opened > 0 ? <Recommended key={opened} source={source} rules={rules} teams={teams} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function Recommended({ source, rules, teams, onDone }: { source: Source; rules: SourceRules; teams: readonly Team[]; onDone: () => void }) {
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
  const sets = result?.counts.columns ?? 0;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Use recommended rules</DialogTitle>
        <DialogDescription>
          Secrets are hidden from everyone. Personal data is masked for your audiences and hidden from everyone else. The rest is visible. Only the names of columns are read, never a value.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3">
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={replace}
            onCheckedChange={(checked) => {
              setReplace(checked === true);
              // A change to a column that isn't set this time would be refused.
              setOverrides({});
            }}
          />
          <span>
            Replace rules that are set already
            <span className="block text-xs text-muted-foreground">{replace ? "Every column gets the recommendation." : `Only the ${many(unset)} without a rule. The others stay as they are.`}</span>
          </span>
        </label>
        {!result ? (
          dryRun.isError ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-muted-foreground">
              <span className="min-w-0 flex-1">{queryErrorText(dryRun.error)}</span>
              <Button variant="outline" size="sm" onClick={() => void dryRun.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <Skeleton className="h-56 w-full rounded-xl" />
          )
        ) : sets === 0 ? (
          <p className="text-sm text-muted-foreground">Every column has a rule already. To give each the recommended one, replace the rules that are set.</p>
        ) : (
          <>
            <Counts result={result} asking={dryRun.isFetching} />
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No column looks like a secret or like personal data: all of them become visible.</p>
            ) : (
              <Columns rows={rows} result={result} rules={rules} teams={teams} overrides={overrides} setOverrides={setOverrides} />
            )}
          </>
        )}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button
          shortcut="mod+enter"
          disabled={sets === 0 || dryRun.isFetching}
          loading={apply.isPending}
          onClick={() =>
            apply.mutate(input, {
              onSuccess: (applied) => {
                toast.success("Recommended rules applied", { description: countsText(applied.counts) });
                onDone();
              },
              onError: (error) => toast.error("The rules aren’t applied", { description: queryErrorText(error) }),
            })
          }
        >
          {sets > 0 ? `Apply to ${many(sets)}` : "Apply"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** "412 visible, 38 masked, 9 hidden": what it sets, each column counted once. */
function Counts({ result, asking }: { result: RecommendedResult; asking: boolean }) {
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {LEVELS.map((level) => (
        <span key={level} className="flex items-center gap-1.5">
          <LevelIcon level={level} className="text-muted-foreground" />
          <span>
            {result.counts[level].toLocaleString("en-US")} <span className="text-muted-foreground">{LEVEL_LABELS[level].toLowerCase()}</span>
          </span>
        </span>
      ))}
      {asking ? <Spinner className="size-3.5 text-muted-foreground" /> : null}
    </p>
  );
}

/** The columns that end up masked or hidden for someone, by table. */
function Columns({
  rows,
  result,
  rules,
  teams,
  overrides,
  setOverrides,
}: {
  rows: Array<RecommendedColumn & { key: string }>;
  result: RecommendedResult;
  rules: SourceRules;
  teams: readonly Team[];
  overrides: Overrides;
  setOverrides: (update: (previous: Overrides) => Overrides) => void;
}) {
  const groups = groupByTable(rows, rules.tables).map((group) => ({
    key: `${group.schema}.${group.table}`,
    heading: (
      <span className="flex min-w-0 items-center gap-1.5">
        <RelationIcon kind={group.kind} size={14} />
        <span className="min-w-0 truncate">{tableLabel(group.schema, group.table)}</span>
        <span className="font-normal text-muted-foreground">{group.columns.length.toLocaleString("en-US")}</span>
      </span>
    ),
    lines: group.columns.map((row) => {
      const changes = overrides[row.key];
      return { ...row, changes, note: changes ? "Changed by you" : (row.reason ?? row.type), onReset: changes ? () => setOverrides((previous) => resetOverride(previous, row)) : undefined };
    }),
  }));
  /** What each gets of all the columns it sets, under its name. */
  const countOf = (audience: { id: string } | null) => {
    const theirs = result.audiences.find((each) => each.id === (audience?.id ?? null));
    if (!theirs) return "";
    return [theirs.masked ? `${theirs.masked.toLocaleString("en-US")} masked` : null, theirs.hidden ? `${theirs.hidden.toLocaleString("en-US")} hidden` : null].filter(Boolean).join(", ") || "All visible";
  };
  return (
    <section aria-label="Masked and hidden columns" className="min-w-0 overflow-hidden rounded-xl border border-line-raised">
      <RulesTable
        label="Masked and hidden columns"
        height={340}
        groups={groups}
        audiences={rules.audiences}
        teams={teams}
        countOf={countOf}
        onLevel={(line, audienceId, level) => setOverrides((previous) => overrideLevel(previous, line, audienceId, level))}
        onMask={(line, mask) => setOverrides((previous) => overrideMask(previous, line, mask))}
      />
      {result.truncated ? <p className="border-t border-line-subtle px-4 py-2 text-xs text-muted-foreground">These are the first 5,000. The others are set too.</p> : null}
    </section>
  );
}
