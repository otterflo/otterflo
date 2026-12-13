import type { Netlist } from "@otterflo/pcb";
import { drawSchematic, layoutSchematic, type SchematicShape } from "@otterflo/pcb/schematic";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PcbSelection } from "../model/selection";

/*
 * The Schematic view: the sheet @otterflo/pcb generates from the netlist (not an editor; it's
 * drawn again from circuit.js on every build). Pan and zoom like the board; click a part or a
 * net to select it, here and on the board.
 */

interface View {
  x: number;
  y: number;
  scale: number;
}

/** Pixels per schematic unit at 100%. */
const PX_PER_UNIT = 1.6;
const PRESETS = [0.5, 1, 2];

function fit(width: number, height: number, size: { width: number; height: number }): View {
  const pad = 48;
  const scale = Math.min((size.width - pad * 2) / width, (size.height - pad * 2 - 24) / height, PX_PER_UNIT * 2.5);
  const s = Math.max(scale, 0.2);
  return { scale: s, x: (size.width - width * s) / 2, y: Math.max(pad + 24, (size.height - height * s) / 2) };
}

export function SchematicView({ netlist, selection, onSelect }: { netlist: Netlist; selection: PcbSelection; onSelect(selection: PcbSelection): void }) {
  const sheet = useMemo(() => layoutSchematic(netlist), [netlist]);
  const shapes = useMemo(() => drawSchematic(sheet), [sheet]);
  const container = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<View | null>(null);
  const touched = useRef(false);
  const pan = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitNow = useCallback(() => {
    if (size) setView(fit(sheet.width, sheet.height, size));
  }, [size, sheet]);

  useEffect(() => {
    if (size && (!view || !touched.current)) fitNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, sheet]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      touched.current = true;
      const rect = el.getBoundingClientRect();
      const ax = event.clientX - rect.left;
      const ay = event.clientY - rect.top;
      setView((v) => {
        if (!v) return v;
        if (event.ctrlKey || event.metaKey) {
          const scale = Math.min(12, Math.max(0.1, v.scale * Math.exp(-event.deltaY * 0.01)));
          return { scale, x: ax - ((ax - v.x) / v.scale) * scale, y: ay - ((ay - v.y) / v.scale) * scale };
        }
        return { ...v, x: v.x - event.deltaX, y: v.y - event.deltaY };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomTo = (factor: number | "fit") => {
    if (!size || !view) return;
    touched.current = true;
    if (factor === "fit") return fitNow();
    const scale = factor * PX_PER_UNIT;
    const cx = size.width / 2;
    const cy = size.height / 2;
    setView({ scale, x: cx - ((cx - view.x) / view.scale) * scale, y: cy - ((cy - view.y) / view.scale) * scale });
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-sch-overlay]") || !view) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pan.current = { x: event.clientX, y: event.clientY, view, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    if (!p) return;
    const dx = event.clientX - p.x;
    const dy = event.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 3) return;
    p.moved = true;
    touched.current = true;
    setView({ ...p.view, x: p.view.x + dx, y: p.view.y + dy });
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    pan.current = null;
    if (!p || p.moved) return;
    // A click: what's under it?
    const hit = document.elementsFromPoint(event.clientX, event.clientY).find((el) => el instanceof SVGElement && (el.dataset.ref || el.dataset.net)) as SVGElement | undefined;
    if (hit?.dataset.ref) onSelect({ kind: "part", ref: hit.dataset.ref });
    else if (hit?.dataset.net) onSelect({ kind: "net", net: hit.dataset.net });
    else onSelect(null);
  };

  return (
    <div
      ref={container}
      className="relative h-full min-h-0 w-full min-w-0 cursor-default overflow-hidden bg-muted select-none [--sch-wire:#0F766E] dark:bg-sidebar dark:[--sch-wire:#5EC4B6]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (pan.current = null)}
      role="img"
      aria-label="Schematic"
    >
      {view && size ? (
        <svg className="absolute inset-0 block" width={size.width} height={size.height}>
          <g transform={`matrix(${view.scale} 0 0 ${view.scale} ${view.x} ${view.y})`}>
            <rect x={0} y={0} width={sheet.width} height={sheet.height} rx={4} className="fill-background stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <Shapes shapes={shapes} selection={selection} />
          </g>
        </svg>
      ) : null}
      <div data-sch-overlay className="absolute top-3 right-3 flex items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" aria-label="Zoom" className="bg-popover" />}>
            <span className="min-w-8 text-right tabular-nums">{view ? `${Math.round((view.scale / PX_PER_UNIT) * 100)}%` : "–"}</span>
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => zoomTo("fit")}>
                Fit
                <DropdownMenuShortcut>{formatShortcut("shift+1")}</DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {PRESETS.map((p) => (
                <DropdownMenuItem key={p} onClick={() => zoomTo(p)}>
                  {p * 100}%
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

const STROKE: Record<string, string> = {
  body: "stroke-foreground",
  pin: "stroke-foreground/70",
  wire: "stroke-(--sch-wire)",
  label: "stroke-muted-foreground",
  "no-connect": "stroke-muted-foreground",
  junction: "stroke-(--sch-wire)",
};

const Shapes = memo(function Shapes({ shapes, selection }: { shapes: SchematicShape[]; selection: PcbSelection }) {
  const selRef = selection?.kind === "part" ? selection.ref : null;
  const selNet = selection?.kind === "net" ? selection.net : null;
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      {shapes.map((s, i) => {
        const on = (selRef !== null && s.ref === selRef && s.kind !== "text") || (selNet !== null && s.net === selNet);
        const dim = selNet !== null && s.net !== selNet && (s.kind === "text" ? s.role === "label" : s.role === "wire" || s.role === "label" || s.role === "junction");
        const data = { "data-ref": s.ref, "data-net": s.ref ? undefined : s.net };
        if (s.kind === "text") {
          const selectedText = (selRef !== null && s.ref === selRef) || (selNet !== null && s.net === selNet);
          return (
            <text
              key={i}
              {...data}
              x={s.x}
              y={s.y}
              fontSize={s.size}
              fontWeight={s.weight}
              textAnchor={s.anchor}
              dominantBaseline="central"
              className={cn(
                "tabular-nums",
                selectedText ? "fill-primary" : s.role === "value" || s.role === "pin-number" || s.role === "group" ? "fill-muted-foreground" : "fill-foreground",
                dim && "opacity-40",
              )}
            >
              {s.text}
            </text>
          );
        }
        const stroke = on ? "stroke-primary" : STROKE[s.role];
        const width = s.role === "wire" || s.role === "body" ? 1.4 : 1.1;
        if (s.kind === "circle") {
          const fillClass = s.role === "junction" ? (on ? "fill-primary" : "fill-(--sch-wire)") : s.fill ? (on ? "fill-primary" : "fill-foreground") : "fill-none";
          return <circle key={i} {...data} cx={s.cx} cy={s.cy} r={s.r} strokeWidth={width} className={cn(stroke, fillClass, dim && "opacity-40")} />;
        }
        const d = s.points.map((p, j) => `${j ? "L" : "M"}${p[0]} ${p[1]}`).join("") + (s.closed ? "Z" : "");
        const fill = s.fill ? (s.role === "body" && s.points.length > 2 && !s.closed ? "fill-none" : on ? "fill-tint" : s.role === "body" ? (s.points.length === 3 ? "fill-foreground" : "fill-background") : "fill-none") : "fill-none";
        return (
          <g key={i}>
            <path {...data} d={d} strokeWidth={on ? width + 0.6 : width} className={cn(stroke, fill, dim && "opacity-40")} />
            {s.role === "wire" || s.role === "label" ? <path {...data} d={d} stroke="transparent" strokeWidth={8} fill="none" /> : null}
          </g>
        );
      })}
    </g>
  );
});
