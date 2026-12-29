import { naturalCompare, type Board, type CopperLayer, type Netlist } from "@otterflo/pcb";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, ViewIcon, ViewOffSlashIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useMemo, useRef } from "react";
import type { PcbSelection } from "../model/selection";
import { BOARD_COLORS, type LayerVisibility } from "./board-art";

/*
 * The Board view's left panel: Layers (a swatch, the name, an eye; a copper row is also the layer
 * the Route tool draws on) and Components (the reference in a fixed column, then the value; the
 * selection follows the board).
 */

const LAYERS: { key: keyof LayerVisibility; label: string; color: string; copper?: CopperLayer }[] = [
  { key: "top", label: "Front copper", color: BOARD_COLORS.top, copper: "top" },
  { key: "bottom", label: "Back copper", color: BOARD_COLORS.bottom, copper: "bottom" },
  { key: "silk", label: "Silkscreen", color: "#B9BEC7" },
  { key: "outline", label: "Outline", color: BOARD_COLORS.outline },
  { key: "ratsnest", label: "Ratsnest", color: BOARD_COLORS.ratsnest },
];

function Heading({ title, count }: { title: string; count: string }) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between px-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}

export function LayersSection({
  board,
  layers,
  onLayers,
  activeLayer,
  onActiveLayer,
}: {
  board: Board;
  layers: LayerVisibility;
  onLayers(next: LayerVisibility): void;
  activeLayer: CopperLayer;
  onActiveLayer(layer: CopperLayer): void;
}) {
  return (
    <section aria-label="Layers" className="flex shrink-0 flex-col pb-2">
      <Heading title="Layers" count={`${board.layers} copper`} />
      <ul className="flex flex-col gap-px px-2">
        {LAYERS.map((layer) => {
          const on = layers[layer.key];
          const active = layer.copper === activeLayer;
          return (
            <li
              key={layer.key}
              className={cn("group/layer flex h-8 items-center gap-2.5 rounded-md pr-0.5 pl-2", active ? "bg-selected text-foreground has-[>button:first-child:focus-visible]:bg-selected-hover" : "hover:bg-accent has-[>button:first-child:focus-visible]:bg-accent")}
            >
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left text-sm outline-none disabled:cursor-default"
                disabled={!layer.copper}
                aria-pressed={layer.copper ? active : undefined}
                title={layer.copper ? "Draw tracks on this layer" : undefined}
                onClick={() => layer.copper && onActiveLayer(layer.copper)}
              >
                <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: layer.color, opacity: on ? 1 : 0.35 }} />
                <span className={cn("truncate", !on && "text-muted-foreground")}>{layer.label}</span>
              </button>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${on ? "Hide" : "Show"} ${layer.label.toLowerCase()}`}
                      aria-pressed={!on}
                      onClick={() => onLayers({ ...layers, [layer.key]: !on })}
                      className={cn(on && "opacity-0 group-hover/layer:opacity-100 focus-visible:opacity-100", active && "hover:bg-background/40")}
                    />
                  }
                >
                  <HugeiconsIcon icon={on ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.5} aria-hidden />
                </TooltipTrigger>
                <TooltipContent>{on ? "Hide" : "Show"}</TooltipContent>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ComponentsSection({ board, netlist, selection, onSelect }: { board: Board; netlist: Netlist; selection: PcbSelection; onSelect(selection: PcbSelection): void }) {
  const parts = useMemo(() => {
    const info = new Map(netlist.parts.map((p) => [p.ref, p]));
    return board.parts
      .map((p) => ({ ref: p.ref, placed: p.placed, label: p.value || info.get(p.ref)?.description || p.footprint }))
      .sort((a, b) => naturalCompare(a.ref, b.ref));
  }, [board, netlist]);
  const selectedRef = selection?.kind === "part" ? selection.ref : null;
  const list = useRef<HTMLUListElement | null>(null);

  // Keep the selected row in sight when the board selects it.
  useEffect(() => {
    if (!selectedRef) return;
    list.current?.querySelector(`[data-ref="${CSS.escape(selectedRef)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedRef]);

  return (
    <section aria-label="Components" className="flex min-h-0 flex-1 flex-col border-t border-border">
      <Heading title="Components" count={String(parts.length)} />
      <ul ref={list} className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-3">
        {parts.map((p) => {
          const selected = p.ref === selectedRef;
          return (
            <li key={p.ref} data-ref={p.ref}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(selected ? null : { kind: "part", ref: p.ref })}
                className={cn("flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none", selected ? "bg-selected text-foreground" : "hover:bg-accent focus-visible:bg-accent")}
              >
                <span className={cn("w-12 shrink-0 truncate text-xs tabular-nums", selected ? "" : "text-muted-foreground")}>{p.ref}</span>
                <span className="min-w-0 flex-1 truncate">{p.label}</span>
                {!p.placed ? <span className="shrink-0 text-xs text-muted-foreground">Unplaced</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
