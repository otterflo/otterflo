import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { InformationCircleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { bulkDryRunQuery, MASKS, useApplyBulk, type Mask, type RulesTable, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import { bulkInput, bulkText, tableLabel, type BulkChoice, type BulkForm } from "./recommended";
import { MASK_LABELS, restName } from "./rules";
import { LEVEL_LABELS } from "./source-bits";

const KEEP = "keep";

/**
 * Sets a whole table or schema (contracts/data-sources.md, "Bulk rules"): one level per audience,
 * and a mask, for every column of the open table or of its schema. A dry run says how many columns
 * it sets first; columns that look like secrets stay out of a change that would show them, unless
 * the admin says otherwise. Saved at once, like the recommended rules.
 */
export function BulkDialog({
  open,
  onOpenChange,
  source,
  rules,
  table,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: Source;
  rules: SourceRules;
  table: RulesTable;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {open ? <BulkBody key={`${table.schema}.${table.name}`} source={source} rules={rules} table={table} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function BulkBody({ source, rules, table, onDone }: { source: Source; rules: SourceRules; table: RulesTable; onDone: () => void }) {
  const [form, setForm] = useState<BulkForm>({ schema: table.schema, table: table.name, levels: {}, mask: "keep", includeSecrets: false });
  const input = bulkInput(form);
  const dryRun = useQuery({ ...bulkDryRunQuery(source.id, input ?? { schema: form.schema }), enabled: input !== null, placeholderData: keepPreviousData });
  const apply = useApplyBulk(source.id);
  const inSchema = rules.tables.filter((other) => other.schema === table.schema).length;
  const setLevel = (id: string, choice: BulkChoice) => setForm((previous) => ({ ...previous, levels: { ...previous.levels, [id]: choice } }));
  const result = input ? dryRun.data : undefined;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Set a whole table</DialogTitle>
        <DialogDescription>One level for each audience, and a mask, for every column at once. Audiences you leave as they are keep their levels.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <RadioGroup
          aria-label="Which columns"
          value={form.table ? "table" : "schema"}
          onValueChange={(value) => setForm((previous) => ({ ...previous, table: value === "table" ? table.name : null }))}
          className="gap-2"
        >
          <label className="flex items-center gap-2.5 text-sm">
            <RadioGroupItem value="table" />
            <span>
              Every column of {tableLabel(table.schema, table.name)}
              <span className="text-muted-foreground"> · {table.columns.length}</span>
            </span>
          </label>
          <label className="flex items-center gap-2.5 text-sm">
            <RadioGroupItem value="schema" />
            <span>
              Every table in {table.schema}
              <span className="text-muted-foreground"> · {inSchema}</span>
            </span>
          </label>
        </RadioGroup>
        <div className="flex flex-col gap-2 rounded-xl border border-line-raised p-3">
          {rules.audiences.map((audience) => (
            <LevelRow
              key={audience.id}
              label={audience.name}
              value={form.levels[audience.id] ?? KEEP}
              levels={["visible", "masked", "hidden"]}
              onChange={(choice) => setLevel(audience.id, choice)}
            />
          ))}
          <LevelRow label={restName(rules.audiences)} value={form.levels.default ?? KEEP} levels={["visible", "hidden"]} onChange={(choice) => setLevel("default", choice)} />
          <div className="flex items-center gap-2 border-t border-line-subtle pt-2">
            <span id="bulk-mask" className="w-36 shrink-0 truncate text-xs text-muted-foreground">
              Mask
            </span>
            <Select value={form.mask} onValueChange={(value) => setForm((previous) => ({ ...previous, mask: (value as Mask | "keep") ?? "keep" }))}>
              <SelectTrigger aria-labelledby="bulk-mask" className="w-56">
                <SelectValue>{(value: string) => (value === KEEP ? "Keep each column’s" : MASK_LABELS[value as Mask])}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP}>Keep each column’s</SelectItem>
                {MASKS.map((mask) => (
                  <SelectItem key={mask} value={mask}>
                    {MASK_LABELS[mask]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <label className="flex items-start gap-2.5 text-xs text-muted-foreground">
          <Checkbox checked={form.includeSecrets} onCheckedChange={(checked) => setForm((previous) => ({ ...previous, includeSecrets: checked === true }))} />
          <span>
            <span className="text-foreground">Include columns that look like secrets</span>. Off, passwords, tokens and keys stay as they are unless this change hides them.
          </span>
        </label>
        <div className="flex min-h-9 items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            {!input ? (
              <span className="text-muted-foreground">Pick a level or a mask to see what changes.</span>
            ) : dryRun.isError && !result ? (
              <span className="text-destructive">{queryErrorText(dryRun.error)}</span>
            ) : result ? (
              <>
                <span className="font-medium">{bulkText(result)}</span>
                {result.skipped.length ? (
                  <span className="block truncate text-muted-foreground" title={result.skipped.map((column) => `${tableLabel(column.schema, column.table)}.${column.column}`).join("\n")}>
                    {result.skipped
                      .slice(0, 6)
                      .map((column) => column.column)
                      .join(", ")}
                    {result.skipped.length > 6 ? `, and ${result.skipped.length - 6} more` : ""}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-muted-foreground">Working it out</span>
            )}
          </span>
          {input && dryRun.isFetching ? <Spinner className="size-3.5" /> : null}
        </div>
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button
          shortcut="mod+enter"
          disabled={!input || !result || result.columns === 0 || dryRun.isFetching}
          loading={apply.isPending}
          onClick={() => {
            if (!input) return;
            apply.mutate(input, {
              onSuccess: (applied) => {
                toast.success("Rules saved", { description: bulkText(applied) });
                onDone();
              },
              onError: (error) => toast.error(queryErrorText(error)),
            });
          }}
        >
          Apply
        </Button>
      </DialogFooter>
    </>
  );
}

function LevelRow({ label, value, levels, onChange }: { label: string; value: BulkChoice; levels: ReadonlyArray<"visible" | "masked" | "hidden">; onChange: (choice: BulkChoice) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <span id={id} className="w-36 shrink-0 truncate text-xs">
        {label}
      </span>
      <Select value={value} onValueChange={(next) => onChange((next as BulkChoice) ?? KEEP)}>
        <SelectTrigger aria-labelledby={id} className="w-56">
          <SelectValue>{(current: string) => (current === KEEP ? "Leave as it is" : LEVEL_LABELS[current as "visible"])}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={KEEP}>Leave as it is</SelectItem>
          {levels.map((level) => (
            <SelectItem key={level} value={level}>
              {LEVEL_LABELS[level]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
