import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import type { Binding, BindingResult } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  RefreshIcon,
  RepeatIcon,
  Tick02Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { sourcesQuery, type Source } from "@/features/sources/api";
import { DatabaseTile } from "@/features/sources/source-bits";
import { PersonMark } from "@/features/tasks/task-bits";
import type { DesignApi } from "../extensions";
import { useDesignData, useRefreshData, useViewAs } from "./api";
import { audienceRows, audiencesFor, type Access } from "./audiences";
import { BindDialog } from "./bind-dialog";
import { labelFieldName, lastRunLabel, REFRESH_OPTIONS, refreshLabel, type Refresh } from "./labels";
import { MaskedIcon, sourceKindLabel, useSelectedLayer } from "./live-bits";
import { liveState } from "./results";
import { useCanPreviewAs, ViewAsMenu } from "./view-as-menu";

/**
 * The inspector's Data section (W108). For a bound layer: its source and query, fields, refresh
 * and last run, the Live dot, who sees values, and Preview as for owners and admins. For a layer
 * that isn't bound: a way to bind it to a new query.
 */
export function DataSection({ api }: { api: DesignApi }) {
  const layer = useSelectedLayer(api);
  const [dialog, setDialog] = useState<{ bindingId: string | null } | null>(null);
  if (!layer) return null;
  const bindingId = layer.node.bind;
  const binding = bindingId ? api.design.manifest.bindings?.[bindingId] : undefined;

  return (
    <>
      {bindingId && binding ? (
        <BoundData
          api={api}
          bindingId={bindingId}
          binding={binding}
          onEdit={() => setDialog({ bindingId })}
          onUnbind={() => api.apply(layer.artboard, [{ op: "attrs", oid: layer.node.oid, attrs: { bind: null } }])}
        />
      ) : (
        <Block>
          <div className="flex h-6 items-center">
            <SectionTitle className="flex-1">Live data</SectionTitle>
            {!api.readOnly ? (
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Bind to data" onClick={() => setDialog({ bindingId: null })} />}>
                  <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipContent>Bind to data</TooltipContent>
              </Tooltip>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {bindingId ? "This layer's query is gone from the design. Bind it again to show values." : "Show a number, chart or table from a database. It stays live."}
          </p>
        </Block>
      )}
      {dialog ? (
        <BindDialog
          api={api}
          artboard={layer.artboard}
          oid={layer.node.oid}
          bindingId={dialog.bindingId}
          open
          onOpenChange={(open) => !open && setDialog(null)}
        />
      ) : null}
    </>
  );
}

function BoundData({
  api,
  bindingId,
  binding,
  onEdit,
  onUnbind,
}: {
  api: DesignApi;
  bindingId: string;
  binding: Binding;
  onEdit: () => void;
  onUnbind: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const bindings = api.design.manifest.bindings ?? {};
  const data = useDesignData(api.design.nodeId, bindings);
  const { refresh, pending } = useRefreshData(api.design.nodeId, bindings);
  const sources = useQuery(sourcesQuery(workspace.id));
  const source = sources.data?.find((item) => item.id === binding.source);
  const result = data.data?.results.find((item) => item.id === bindingId);
  const live = liveState(result, data.isPending);
  const audiences = audienceRows(audiencesFor(data.data?.audiences, bindingId));
  const viewAs = useViewAs(api.design.nodeId);
  const canPreview = useCanPreviewAs();
  const labelName = labelFieldName(binding.shape);

  const setRefresh = (refreshValue: Refresh) =>
    api.updateManifest((manifest) => {
      const current = manifest.bindings?.[bindingId];
      return current ? { ...manifest, bindings: { ...manifest.bindings, [bindingId]: { ...current, refresh: refreshValue } } } : manifest;
    });

  return (
    <>
      <Block>
        <div className="flex h-6 items-center gap-1">
          <SectionTitle className="flex-1">Data</SectionTitle>
          <LiveDot tone={live.tone} label={live.label} />
          {!api.readOnly ? (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />} />}>
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipContent>More</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={onEdit}>
                  <HugeiconsIcon icon={PencilEdit01Icon} strokeWidth={1.5} />
                  Edit the query
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onUnbind}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
                  Unbind this layer
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onEdit}
          disabled={api.readOnly}
          className="flex h-7 shrink-0 items-center gap-2 rounded-sm bg-muted px-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none"
        >
          <DatabaseTile />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{source?.name ?? "A source you can't open"}</span>
          {source ? <span className="shrink-0 text-2xs text-muted-foreground">{sourceKindLabel(source.kind)}</span> : null}
          {!api.readOnly ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 shrink-0 text-muted-foreground" /> : null}
        </button>

        {binding.title ? (
          <div className="flex h-6 shrink-0 items-center gap-2 rounded-sm bg-muted px-2">
            <span className="w-[34px] shrink-0 text-2xs text-muted-foreground">Query</span>
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{binding.title}</span>
          </div>
        ) : null}

        <pre className="max-h-40 overflow-auto rounded-sm border border-border bg-muted/40 px-2.5 py-2 font-mono text-[10.5px] leading-[15px] whitespace-pre-wrap text-foreground">
          {binding.sql}
        </pre>

        <div className="flex gap-2">
          {labelName && binding.fields.label ? <FieldChip name={labelName} value={binding.fields.label} /> : null}
          <FieldChip name="Value" value={binding.fields.value} />
        </div>
      </Block>

      <Block>
        <SectionTitle>Refresh</SectionTitle>
        <div className="flex items-center gap-2">
          <Select
            value={binding.refresh ?? "manual"}
            disabled={api.readOnly}
            onValueChange={(value) => setRefresh(value as Refresh)}
            items={Object.fromEntries(REFRESH_OPTIONS.map((option) => [option, refreshLabel(option)]))}
          >
            <SelectTrigger size="sm" aria-label="Refresh" className="min-w-0 flex-1 border-transparent bg-muted">
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />
              <SelectValue className="flex-1" />
            </SelectTrigger>
            <SelectContent>
              {REFRESH_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {refreshLabel(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="outline" size="icon-sm" aria-label="Refresh now" loading={pending} onClick={() => void refresh([bindingId])} />}
            >
              <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Refresh now</TooltipContent>
          </Tooltip>
        </div>
        <LastRun result={result} loading={data.isPending} error={data.error} />
      </Block>

      <Block>
        <SectionTitle>Who sees values</SectionTitle>
        {audiences.length === 0 ? (
          <p className="text-xs text-muted-foreground">{data.isPending ? "Reading the source's rules…" : "Only people its rules allow."}</p>
        ) : (
          audiences.map((row) => (
            <div key={row.key} className="flex h-6 shrink-0 items-center gap-2">
              <AccessIcon access={row.access} />
              <span className={cn("min-w-0 flex-1 truncate text-xs", row.access === "masked" ? "text-tint-foreground" : row.access === "hidden" ? "text-muted-foreground" : "text-foreground")}>
                {row.label}
              </span>
              {row.yours ? <span className="shrink-0 rounded-[4px] bg-muted px-1 text-2xs text-muted-foreground">You</span> : null}
              <span className="shrink-0 text-xs text-muted-foreground">{row.people}</span>
            </div>
          ))
        )}
        {canPreview ? (
          <ViewAsMenu
            nodeId={api.design.nodeId}
            trigger={
              <button
                type="button"
                className="flex h-6 shrink-0 items-center gap-1.5 rounded-sm bg-tint px-2 text-left text-tint-foreground outline-none transition-colors hover:bg-tint-hover focus-visible:bg-tint-hover aria-expanded:bg-tint-hover"
              >
                <span className="text-2xs">Preview as</span>
                {viewAs ? <PersonMark name={viewAs.name} className="[&_[data-slot=avatar-fallback]]:bg-background" /> : null}
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{viewAs?.name ?? "Yourself"}</span>
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 shrink-0" />
              </button>
            }
          />
        ) : null}
        {source ? <RulesLink source={source} /> : null}
      </Block>
    </>
  );
}

function LastRun({ result, loading, error }: { result: BindingResult | undefined; loading: boolean; error: unknown }) {
  if (!result) {
    return <p className="text-xs text-muted-foreground">{loading ? "Running the query…" : error ? "Couldn't read the values. Try Refresh." : "Not run yet"}</p>;
  }
  if (result.status === "error") return <p className="text-xs text-destructive">{result.error ?? "The query failed."}</p>;
  if (result.status === "hidden") {
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <MaskedIcon className="mt-px size-3 text-tint-foreground" />
        Hidden for you{result.error ? `: ${result.error}` : ""}
      </p>
    );
  }
  const label = lastRunLabel(result);
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-3 shrink-0 text-success" />
      {label}
    </p>
  );
}

function RulesLink({ source }: { source: Source }) {
  return (
    <Link {...at.database(source)} className="w-fit text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
      Rules from {source.name}
    </Link>
  );
}

function AccessIcon({ access }: { access: Access }) {
  if (access === "masked") return <MaskedIcon className="text-tint-foreground" />;
  return (
    <HugeiconsIcon
      icon={access === "visible" ? ViewIcon : ViewOffSlashIcon}
      strokeWidth={1.5}
      aria-hidden
      className={cn("size-3.5 shrink-0", access === "visible" ? "text-foreground" : "text-muted-foreground")}
    />
  );
}

function LiveDot({ tone, label }: { tone: "live" | "masked" | "muted" | "error"; label: string }) {
  const color = tone === "live" ? "text-success" : tone === "masked" ? "text-tint-foreground" : tone === "error" ? "text-destructive" : "text-muted-foreground";
  return (
    <span className={cn("flex items-center gap-1 text-2xs", color)}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

function FieldChip({ name, value }: { name: string; value: string }) {
  return (
    <span className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-sm bg-muted px-2">
      <span className="shrink-0 text-2xs text-muted-foreground">{name}</span>
      <span className="truncate text-xs text-foreground">{value}</span>
    </span>
  );
}

function Block({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5">{children}</div>;
}

function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-xs font-semibold text-foreground", className)}>{children}</span>;
}
