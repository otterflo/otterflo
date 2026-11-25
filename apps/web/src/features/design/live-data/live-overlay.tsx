import { useMemo } from "react";
import { DatabaseIcon, HugeiconsIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import type { DesignApi } from "../extensions";
import { useDesignData, useViewAs } from "./api";
import { previewAudienceName } from "./audiences";
import { liveLayers } from "./results";

/*
 * The canvas's live data marks (W108), drawn over one artboard in its px and kept the same size
 * on screen at every zoom: a badge at the top-right corner of each bound layer, and "Viewing as
 * Sam Taylor · Support" above an artboard with live layers while someone previews as another
 * person (the bar says so too, so it's left out where it would crowd the artboard's title).
 */
export function LiveOverlay({ api, artboard }: { api: DesignApi; artboard: string }) {
  const viewAs = useViewAs(api.design.nodeId);
  const board = api.design.artboards.find((item) => item.id === artboard);
  const bindings = api.design.manifest.bindings;
  const layers = useMemo(() => (board && bindings ? liveLayers([board], bindings) : []), [board, bindings]);
  const data = useDesignData(api.design.nodeId, bindings ?? {});
  if (!board || layers.length === 0) return null;
  const audience = viewAs ? previewAudienceName(data.data?.audiences, layers.map((layer) => layer.bind)) : null;

  const scale = 1 / Math.max(api.zoom, 0.02);
  const selected = new Set(api.selection.artboard === artboard ? api.selection.oids : []);
  const width = board.tree.width ?? api.measure(artboard, board.tree.root.oid)?.width ?? null;

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {layers.map((layer) => {
        if (!layer.oid) return null;
        const box = api.measure(artboard, layer.oid);
        if (!box) return null;
        return (
          <div
            key={layer.oid}
            className="absolute origin-top-left"
            style={{ left: box.x + box.width, top: box.y, transform: `scale(${scale})` }}
          >
            <span
              className={
                "absolute -top-[6px] -left-[10px] flex size-4 items-center justify-center rounded-full border-[1.5px] border-white bg-primary text-primary-foreground shadow-sm " +
                (selected.has(layer.oid) ? "ring-2 ring-primary/30" : "")
              }
            >
              <HugeiconsIcon icon={DatabaseIcon} strokeWidth={2.5} className="size-[9px]" />
            </span>
          </div>
        );
      })}
      {/* Only where it fits beside the artboard's own title, on artboards that show live values. */}
      {viewAs && width !== null && width * api.zoom >= 420 ? (
        <div className="absolute origin-top-left" style={{ left: width, top: 0, transform: `scale(${scale}) translate(-100%, calc(-100% - 6px))` }}>
          <span className="flex items-center gap-[5px] text-2xs whitespace-nowrap">
            <HugeiconsIcon icon={ViewIcon} strokeWidth={2} className="size-3 text-tint-foreground" />
            <span className="font-medium text-tint-foreground">Viewing as {viewAs.name}</span>
            {audience ? <span className="text-muted-foreground">{audience}</span> : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}
