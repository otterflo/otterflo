import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ArrowDown01Icon, DatabaseIcon, HugeiconsIcon, RefreshIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { DesignApi } from "../extensions";
import { useDesignData, useRefreshData, useViewAs } from "./api";
import { clockTime, firstName, latestRefresh, liveLayersLabel } from "./labels";
import { liveLayers } from "./results";
import { useCanPreviewAs, ViewAsMenu } from "./view-as-menu";

/**
 * The live layers bar (W108): "2 live layers · refreshed 9:00 · Refresh ⇧⌘R · View as Sam".
 * Hidden when nothing in the design is bound, and while the comment tool is on.
 */
export function LiveBar({ api }: { api: DesignApi }) {
  const bindings = api.design.manifest.bindings;
  const layers = useMemo(() => (bindings ? liveLayers(api.design.artboards, bindings) : []), [api.design.artboards, bindings]);
  const used = useMemo(() => {
    const ids = new Set(layers.map((layer) => layer.bind));
    return Object.fromEntries(Object.entries(bindings ?? {}).filter(([id]) => ids.has(id)));
  }, [bindings, layers]);
  const data = useDesignData(api.design.nodeId, bindings ?? {});
  const { refresh, pending } = useRefreshData(api.design.nodeId, bindings ?? {});
  const viewAs = useViewAs(api.design.nodeId);
  const canPreview = useCanPreviewAs();

  if (layers.length === 0 || api.tool === "comment") return null;
  const refreshed = clockTime(latestRefresh((data.data?.results ?? []).filter((result) => used[result.id])));

  return (
    <div className="flex h-8 items-center gap-1.5 rounded-lg bg-popover pr-1 pl-2 text-xs text-popover-foreground shadow-floating">
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-[4px] bg-tint text-tint-foreground">
        <HugeiconsIcon icon={DatabaseIcon} strokeWidth={2} className="size-3" />
      </span>
      <span className="text-sm font-medium whitespace-nowrap text-foreground">{liveLayersLabel(layers.length)}</span>
      {refreshed ? <span className="whitespace-nowrap text-muted-foreground">refreshed {refreshed}</span> : null}
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <Button
        variant="ghost"
        size="sm"
        shortcut="shift+mod+r"
        loading={pending}
        onClick={() => void refresh(Object.keys(used))}
      >
        <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} data-icon="inline-start" />
        Refresh
      </Button>
      {canPreview ? (
        <ViewAsMenu
          nodeId={api.design.nodeId}
          align="end"
          trigger={
            <Button
              variant="ghost"
              size="sm"
              className={cn(viewAs && "bg-selected text-foreground hover:bg-selected-hover focus-visible:bg-selected-hover aria-expanded:bg-selected-hover")}
            >
              <HugeiconsIcon icon={ViewIcon} strokeWidth={2} data-icon="inline-start" />
              {viewAs ? `View as ${firstName(viewAs.name)}` : "View as"}
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" />
            </Button>
          }
        />
      ) : null}
    </div>
  );
}
