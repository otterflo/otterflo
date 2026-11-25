import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { newId, type Binding } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Textarea } from "@otterflo/ui/components/textarea";
import { CheckmarkCircle02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { runQuery, sourcesQuery } from "@/features/sources/api";
import type { DesignApi } from "../extensions";
import {
  bindingFromDraft,
  checkIsCurrent,
  draftFromBinding,
  emptyDraft,
  guessFields,
  hasErrors,
  isQueryable,
  validateDraft,
  type BindingDraft,
  type CheckedQuery,
  type FormatStyle,
} from "./binding-form";
import { labelFieldName, needsLabel, plural, REFRESH_OPTIONS, refreshLabel, SHAPE_OPTIONS, shapeLabel, type Refresh, type Shape } from "./labels";
import { SourceTile } from "./live-bits";

const STYLE_LABELS: Record<FormatStyle, string> = { number: "Number", currency: "Currency", percent: "Percent" };
const NO_LABEL = "__none";

/** A fresh binding id, unused in the manifest. */
function freeBindingId(taken: Record<string, unknown>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = newId(6);
    if (!(id in taken)) return id;
  }
  return newId(6);
}

/**
 * Binding a layer to a query (W108): a source the person can query, the SQL, a check that runs
 * it as them (columns and a row count), then the shape and fields. Saving writes the binding
 * into design.json and `data-bind` onto the layer. Editing changes every layer that shows it.
 */
export function BindDialog({
  api,
  artboard,
  oid,
  bindingId,
  open,
  onOpenChange,
}: {
  api: DesignApi;
  artboard: string;
  oid: string;
  /** The binding to edit; none binds the layer to a new one. */
  bindingId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const sources = useQuery({ ...sourcesQuery(workspace.id), enabled: open });
  const queryable = useMemo(() => (sources.data ?? []).filter(isQueryable), [sources.data]);
  const existing: Binding | undefined = bindingId ? api.design.manifest.bindings?.[bindingId] : undefined;

  const [draft, setDraft] = useState<BindingDraft>(() => (existing ? draftFromBinding(existing) : emptyDraft()));
  const [checked, setChecked] = useState<CheckedQuery | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  // Each opening starts from the binding as saved.
  useEffect(() => {
    if (!open) return;
    setDraft(existing ? draftFromBinding(existing) : emptyDraft());
    setChecked(null);
    setCheckError(null);
    setShowErrors(false);
  }, [open]);

  // One source the person can query: pick it for them.
  useEffect(() => {
    if (open && !draft.source && queryable.length === 1) setDraft((current) => ({ ...current, source: queryable[0]!.id }));
  }, [open, draft.source, queryable]);

  const errors = validateDraft(draft, checked);
  const current = checkIsCurrent(draft, checked) ? checked : null;
  const columns = current?.columns.map((column) => column.name).filter(Boolean) ?? (existing ? [existing.fields.value, existing.fields.label].filter((name): name is string => Boolean(name)) : []);
  const change = (patch: Partial<BindingDraft>) => setDraft((value) => ({ ...value, ...patch }));

  async function check() {
    if (!draft.source || errors.sql || errors.source) {
      setShowErrors(true);
      return;
    }
    setChecking(true);
    setCheckError(null);
    try {
      const result = await runQuery(draft.source, draft.sql.trim(), 5);
      const next: CheckedQuery = {
        source: draft.source,
        sql: draft.sql,
        columns: result.columns.map((column) => ({ name: column.name ?? "", type: column.type, masked: column.masked })),
        rows: result.rowCount,
      };
      setChecked(next);
      const names = new Set(next.columns.map((column) => column.name));
      const guess = guessFields(draft.shape, next.columns);
      setDraft((value) => ({
        ...value,
        value: value.value && names.has(value.value) ? value.value : guess.value,
        label: value.label && names.has(value.label) ? value.label : needsLabel(value.shape) ? guess.label : null,
      }));
    } catch (error) {
      setChecked(null);
      setCheckError(isApiError(error) ? error.message : "The query couldn't run. Try again.");
    } finally {
      setChecking(false);
    }
  }

  function save() {
    setShowErrors(true);
    if (hasErrors(errors)) return;
    const binding = bindingFromDraft(draft);
    const id = bindingId ?? freeBindingId(api.design.manifest.bindings ?? {});
    api.updateManifest((manifest) => ({ ...manifest, bindings: { ...manifest.bindings, [id]: binding } }));
    if (!bindingId) api.apply(artboard, [{ op: "attrs", oid, attrs: { bind: id } }]);
    onOpenChange(false);
  }

  const shown = (field: keyof typeof errors) => (showErrors ? errors[field] : undefined);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{bindingId ? "Edit the query" : "Bind to data"}</DialogTitle>
          <DialogDescription>The design keeps the query. Each person sees the values their access allows.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <Row label="Source" error={shown("source")}>
            {sources.isSuccess && queryable.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No source you can query yet.{" "}
                <Link {...at.settings("connections")} className="text-link hover:underline">
                  Connect a database
                </Link>
              </p>
            ) : (
              <Select
                value={draft.source}
                onValueChange={(value) => change({ source: value ? String(value) : null })}
                items={Object.fromEntries(queryable.map((source) => [source.id, source.name]))}
              >
                <SelectTrigger aria-label="Source" className="w-full">
                  <SelectValue placeholder={sources.isPending ? "Loading sources…" : "Pick a source"} />
                </SelectTrigger>
                <SelectContent>
                  {queryable.map((source) => (
                    <SelectItem key={source.id} value={source.id}>
                      <SourceTile kind={source.kind} />
                      <span className="truncate">{source.name}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{source.folder.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Row>

          <Row label="Query" error={shown("sql")}>
            <Textarea
              value={draft.sql}
              onChange={(event) => change({ sql: event.target.value })}
              placeholder="select plan, sum(amount) as revenue from invoices group by plan"
              spellCheck={false}
              aria-label="Query"
              rows={5}
              className="min-h-24 resize-y font-mono text-xs leading-[18px]"
            />
            <div className="flex min-h-6 items-center gap-2">
              <Button variant="outline" size="sm" loading={checking} onClick={() => void check()}>
                Check the query
              </Button>
              {current ? (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="size-3.5 text-success" />
                  {plural(current.columns.length, "column", "columns")} · {plural(current.rows, "row", "rows")}
                  {current.columns.some((column) => column.masked) ? " · some masked for you" : ""}
                </span>
              ) : checkError ? (
                <span className="text-xs text-destructive">{checkError}</span>
              ) : shown("check") ? (
                <span className="text-xs text-destructive">{errors.check}</span>
              ) : null}
            </div>
          </Row>

          <div className="grid grid-cols-2 gap-3">
            <Row label="Shape">
              <Select
                value={draft.shape}
                onValueChange={(value) => {
                  const shape = value as Shape;
                  change({ shape, label: needsLabel(shape) ? (draft.label ?? (current ? guessFields(shape, current.columns).label : null)) : draft.label });
                }}
                items={Object.fromEntries(SHAPE_OPTIONS.map((shape) => [shape, shapeLabel(shape)]))}
              >
                <SelectTrigger aria-label="Shape" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SHAPE_OPTIONS.map((shape) => (
                    <SelectItem key={shape} value={shape}>
                      {shapeLabel(shape)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
            <Row label="Refresh">
              <Select
                value={draft.refresh}
                onValueChange={(value) => change({ refresh: value as Refresh })}
                items={Object.fromEntries(REFRESH_OPTIONS.map((refresh) => [refresh, refreshLabel(refresh)]))}
              >
                <SelectTrigger aria-label="Refresh" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REFRESH_OPTIONS.map((refresh) => (
                    <SelectItem key={refresh} value={refresh}>
                      {refreshLabel(refresh)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>

            <Row label={labelFieldName(draft.shape) ?? "Labels"} error={shown("label")}>
              <ColumnSelect
                value={draft.label}
                columns={columns}
                optional={!needsLabel(draft.shape)}
                disabled={columns.length === 0}
                label="Labels column"
                onChange={(label) => change({ label })}
              />
            </Row>
            <Row label="Value" error={shown("value")}>
              <ColumnSelect value={draft.value} columns={columns} disabled={columns.length === 0} label="Value column" onChange={(value) => change({ value })} />
            </Row>

            <Row label="Format" error={shown("currency")}>
              <div className="flex items-center gap-2">
                <Select
                  value={draft.style}
                  onValueChange={(value) => change({ style: value as FormatStyle })}
                  items={STYLE_LABELS}
                >
                  <SelectTrigger aria-label="Format" className="min-w-0 flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(STYLE_LABELS) as FormatStyle[]).map((style) => (
                      <SelectItem key={style} value={style}>
                        {STYLE_LABELS[style]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {draft.style === "currency" ? (
                  <Input value={draft.currency} onChange={(event) => change({ currency: event.target.value })} aria-label="Currency" maxLength={3} className="w-16 uppercase" />
                ) : null}
              </div>
            </Row>
            <Row label="Short numbers">
              <label className="flex h-7 items-center gap-2 text-sm text-foreground">
                <Checkbox checked={draft.compact} onCheckedChange={(checkedValue) => change({ compact: Boolean(checkedValue) })} />
                1.8M, not 1,840,000
              </label>
            </Row>
          </div>

          <Row label="Title" error={shown("title")}>
            <Input value={draft.title} onChange={(event) => change({ title: event.target.value })} placeholder="Q4 revenue by plan" aria-label="Title" />
          </Row>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button shortcut="mod+enter" onClick={save} disabled={api.readOnly}>
            {bindingId ? "Save" : "Bind"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </div>
  );
}

function ColumnSelect({
  value,
  columns,
  optional,
  disabled,
  label,
  onChange,
}: {
  value: string | null;
  columns: string[];
  optional?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (value: string | null) => void;
}) {
  const options = value && !columns.includes(value) ? [value, ...columns] : columns;
  return (
    <Select
      value={value ?? (optional ? NO_LABEL : null)}
      disabled={disabled}
      onValueChange={(next) => onChange(next === NO_LABEL || next === null ? null : String(next))}
      items={{ ...(optional ? { [NO_LABEL]: "None" } : {}), ...Object.fromEntries(options.map((name) => [name, name])) }}
    >
      <SelectTrigger aria-label={label} className={cn("w-full", disabled && "text-muted-foreground")}>
        <SelectValue placeholder={disabled ? "Check the query first" : "Pick a column"} />
      </SelectTrigger>
      <SelectContent>
        {optional ? <SelectItem value={NO_LABEL}>None</SelectItem> : null}
        {options.map((name) => (
          <SelectItem key={name} value={name}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
