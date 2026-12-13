import type { Board, Box, CopperLayer, Point } from "@otterflo/pcb";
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
import { DesignToolbar, DesignToolButton } from "@otterflo/ui/components/first-light";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, Cursor01Icon, HugeiconsIcon, Route01Icon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut, formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { constrain45, dragTarget } from "../model/edits";
import { copperAt, partAt, trackAt, viaAt } from "../model/hit";
import type { PcbSelection, PcbTool } from "../model/selection";
import { fitView, gridStep, snap, toBoard, toScreen, wheelView, zoomAt, zoomPercent, PX_PER_MM, ZOOM_PRESETS, type BoardViewport, type Size } from "../model/viewport";
import { BOARD_COLORS, BoardArt, PartArt, path, type Highlight, type LayerVisibility } from "./board-art";

/*
 * The Board view's canvas (SVG, so it stays sharp at any zoom): pan with a drag on empty space,
 * two fingers or the middle button; zoom with a pinch, ⌘ and the wheel, or the zoom menu. Click a
 * part to select it and drag it to move it (snapped to the grid); R turns it, F flips it to the
 * other side. Click a track or a via to select its net. The Route tool draws a track on the
 * active layer from a pad, a via or a track: click to add corners (45° steps), click a pad of
 * the same net or press Enter to finish, V drops a via and changes layer, Esc stops.
 */

export interface TrackDraft {
  net: string;
  layer: CopperLayer;
  width: number;
  points: Point[];
}

export interface BoardCanvasProps {
  board: Board;
  layers: LayerVisibility;
  selection: PcbSelection;
  onSelect(selection: PcbSelection): void;
  tool: PcbTool;
  onTool(tool: PcbTool): void;
  activeLayer: CopperLayer;
  onActiveLayer(layer: CopperLayer): void;
  grid: number;
  snapOn: boolean;
  canEdit: boolean;
  onMove(ref: string, at: Point): void;
  onRotate(ref: string): void;
  onFlip(ref: string): void;
  onTrack(track: TrackDraft, via?: { net: string; x: number; y: number }): void;
  onUndo(): void;
  onRedo(): void;
  onCursor(point: Point | null): void;
  /** Track width for a net: the net's own, else the board's. */
  trackWidth(net: string): number;
  /** A spot to frame and mark for a moment (Locate). */
  locate: { point: Point | null; ref?: string; key: number } | null;
  /** Controls before the tools (narrow: the panel toggle). */
  leading?: ReactNode;
  /** Controls before the zoom menu (Route all). */
  actions?: ReactNode;
  /** Controls after the zoom menu (narrow: the inspector toggle). */
  trailing?: ReactNode;
  /** A notice over the canvas (routing, its result). */
  notice?: ReactNode;
}

type Gesture =
  | { kind: "pan"; startX: number; startY: number; view: BoardViewport; moved: boolean; clearOnClick: boolean }
  | { kind: "drag"; ref: string; origin: Point; from: Point; target: Point; moved: boolean; startX: number; startY: number };

const SELECT_BLUE = "#3D7BFF";

/** Everything a fit should show: the board and any part parked beside it. */
export function contentBox(board: Board): Box {
  const boxes = [board.bbox, ...board.parts.map((p) => p.bbox)];
  return boxes.reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }));
}

export function BoardCanvas(props: BoardCanvasProps) {
  const { board, layers, selection, onSelect, tool, canEdit, grid, snapOn } = props;
  const container = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<BoardViewport | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [settling, setSettling] = useState<{ ref: string; offset: Point; board: Board } | null>(null);
  const [draft, setDraft] = useState<TrackDraft | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [hover, setHover] = useState<"part" | "copper" | null>(null);
  const spaceDown = useRef(false);
  const touched = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  // Size, and the first fit once there's room and a board.
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!size) return;
    setView(fitView(contentBox(latest.current.board), size));
  }, [size]);

  useEffect(() => {
    if (!size) return;
    if (!view || !touched.current) fit();
    // Refit on resizes until the person moves the view themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  // A dropped part shows where it went until the next build draws it there (or a moment passes,
  // if the write didn't go through).
  useEffect(() => {
    if (!settling) return;
    if (settling.board !== board) {
      setSettling(null);
      return;
    }
    const timer = setTimeout(() => setSettling(null), 4000);
    return () => clearTimeout(timer);
  }, [board, settling]);

  // Locate: frame the spot (or the part), keeping the zoom unless it's too far out.
  const locate = props.locate;
  useEffect(() => {
    if (!locate || !size) return;
    const part = locate.ref ? board.parts.find((p) => p.ref === locate.ref) : null;
    const point = locate.point ?? (part ? ([part.x, part.y] as Point) : null);
    if (!point) return;
    touched.current = true;
    setView((v) => {
      const scale = Math.max(v?.scale ?? PX_PER_MM, PX_PER_MM * 2);
      return { scale, x: size.width / 2 - point[0] * scale, y: size.height / 2 + point[1] * scale };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locate?.key]);

  // Wheel: a native listener, so it can stop the page from scrolling.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      touched.current = true;
      setView((v) => (v ? wheelView(v, event, [event.clientX - rect.left, event.clientY - rect.top]) : v));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Leaving the Route tool drops an unfinished track.
  useEffect(() => {
    if (tool !== "route") setDraft(null);
  }, [tool]);

  const local = (event: { clientX: number; clientY: number }): Point => {
    const rect = container.current!.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  const zoomTo = (factor: number | "in" | "out" | "fit") => {
    if (!size || !view) return;
    touched.current = true;
    if (factor === "fit") {
      fit();
      return;
    }
    const scale = factor === "in" ? view.scale * 1.25 : factor === "out" ? view.scale / 1.25 : factor * PX_PER_MM;
    setView(zoomAt(view, scale, [size.width / 2, size.height / 2]));
  };

  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** Writes the track drawn so far (with `extra` corners); with `via`, drops a via at its end and carries on on the other layer. */
  const finishDraft = useCallback((extra: Point[] = [], via = false) => {
    const d = draftRef.current;
    if (!d) return;
    const points = [...d.points, ...extra];
    const clean = points.filter((p, i) => i === 0 || p[0] !== points[i - 1]![0] || p[1] !== points[i - 1]![1]);
    const last = clean[clean.length - 1]!;
    const p = latest.current;
    if (via) {
      const next: CopperLayer = d.layer === "top" ? "bottom" : "top";
      p.onTrack({ ...d, points: clean }, { net: d.net, x: last[0], y: last[1] });
      p.onActiveLayer(next);
      setDraft({ ...d, layer: next, points: [last] });
      return;
    }
    if (clean.length >= 2) p.onTrack({ ...d, points: clean });
    setDraft(null);
  }, []);

  const slop = view ? 6 / view.scale : 0.3;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-pcb-overlay]")) return;
    container.current?.focus({ preventScroll: true });
    const at = local(event);
    const mm = toBoard(view, at);
    const pan = event.button === 1 || spaceDown.current;
    if (event.button !== 0 && !pan) return;
    if (pan) {
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture({ kind: "pan", startX: at[0], startY: at[1], view, moved: false, clearOnClick: false });
      return;
    }
    if (tool === "route" && canEdit) {
      const g = grid && snapOn ? grid : null;
      if (!draft) {
        const start = copperAt(board, mm, slop, props.activeLayer);
        if (start) setDraft({ net: start.net, layer: props.activeLayer, width: props.trackWidth(start.net), points: [start.at] });
        return;
      }
      const last = draft.points[draft.points.length - 1]!;
      const end = copperAt(board, mm, slop, draft.layer);
      if (end && end.net === draft.net && draft.points.length >= 1 && (end.at[0] !== last[0] || end.at[1] !== last[1])) {
        // Landing on the net's copper ends the track there.
        const corner = constrain45(last, end.at);
        finishDraft(corner[0] === end.at[0] && corner[1] === end.at[1] ? [end.at] : [corner, end.at]);
        return;
      }
      const next = constrain45(last, [snap(mm[0], g), snap(mm[1], g)]);
      if (next[0] !== last[0] || next[1] !== last[1]) setDraft({ ...draft, points: [...draft.points, next] });
      return;
    }
    const part = partAt(board, mm, { top: layers.top, bottom: layers.bottom });
    if (part) {
      onSelect({ kind: "part", ref: part.ref });
      if (canEdit && !part.locked) {
        event.currentTarget.setPointerCapture(event.pointerId);
        setGesture({ kind: "drag", ref: part.ref, origin: [part.x, part.y], from: mm, target: [part.x, part.y], moved: false, startX: at[0], startY: at[1] });
      }
      return;
    }
    const copper = trackAt(board, mm, slop, { top: layers.top, bottom: layers.bottom }) ?? viaAt(board, mm, slop);
    if (copper) {
      onSelect({ kind: "net", net: copper.net });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({ kind: "pan", startX: at[0], startY: at[1], view, moved: false, clearOnClick: true });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const at = local(event);
    const mm = toBoard(view, at);
    if (tool === "route") setCursor(mm);
    props.onCursor(mm);
    if (gesture?.kind === "pan") {
      const dx = at[0] - gesture.startX;
      const dy = at[1] - gesture.startY;
      if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
      touched.current = true;
      setGesture({ ...gesture, moved: true });
      setView({ ...gesture.view, x: gesture.view.x + dx, y: gesture.view.y + dy });
      return;
    }
    if (gesture?.kind === "drag") {
      if (!gesture.moved && Math.hypot(at[0] - gesture.startX, at[1] - gesture.startY) < 3) return;
      const next = dragTarget(gesture.origin, gesture.from, mm, snapOn ? grid : null);
      setGesture({ ...gesture, moved: true, target: next });
      return;
    }
    if (tool === "route") {
      setHover(copperAt(board, mm, slop, props.activeLayer) ? "copper" : null);
      return;
    }
    setHover(partAt(board, mm, { top: layers.top, bottom: layers.bottom }) ? "part" : trackAt(board, mm, slop) || viaAt(board, mm, slop) ? "copper" : null);
  };

  const onPointerUp = () => {
    if (gesture?.kind === "pan" && !gesture.moved && gesture.clearOnClick) onSelect(null);
    if (gesture?.kind === "drag" && gesture.moved) {
      const moved = gesture.target[0] !== gesture.origin[0] || gesture.target[1] !== gesture.origin[1];
      if (moved) {
        setSettling({ ref: gesture.ref, offset: [gesture.target[0] - gesture.origin[0], gesture.target[1] - gesture.origin[1]], board });
        props.onMove(gesture.ref, gesture.target);
      }
    }
    setGesture(null);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea, [role=menu]")) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const p = latest.current;
    if (key === " ") {
      spaceDown.current = true;
      event.preventDefault();
      return;
    }
    if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) p.onRedo();
      else p.onUndo();
      return;
    }
    if (mod && (key === "=" || key === "+")) {
      event.preventDefault();
      zoomTo("in");
      return;
    }
    if (mod && key === "-") {
      event.preventDefault();
      zoomTo("out");
      return;
    }
    if (mod) return;
    if (event.shiftKey && event.code === "Digit1") return zoomTo("fit");
    if (event.shiftKey && event.code === "Digit0") return zoomTo(1);
    if (key === "escape") {
      if (draft) finishDraft();
      else if (tool === "route") p.onTool("select");
      else onSelect(null);
      return;
    }
    if (tool === "route") {
      if (key === "enter") finishDraft();
      if (key === "v" && draft) finishDraft([], true);
      if (key === "l") p.onActiveLayer(p.activeLayer === "top" ? "bottom" : "top");
      return;
    }
    if (key === "x" && canEdit) {
      p.onTool("route");
      return;
    }
    if (selection?.kind === "part" && canEdit) {
      const part = board.parts.find((x) => x.ref === selection.ref);
      if (!part || part.locked) return;
      if (key === "r") p.onRotate(part.ref);
      else if (key === "f") p.onFlip(part.ref);
      else if (key.startsWith("arrow")) {
        event.preventDefault();
        const step = (grid || 0.1) * (event.shiftKey ? 10 : 1);
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowdown" ? -step : key === "arrowup" ? step : 0;
        p.onMove(part.ref, [part.x + dx, part.y + dy]);
      }
    }
  };

  const onKeyUp = (event: React.KeyboardEvent) => {
    if (event.key === " ") spaceDown.current = false;
  };

  const highlightNet = selection?.kind === "net" ? selection.net : null;
  const highlight: Highlight = useMemo(() => (highlightNet === null ? null : { kind: "net", net: highlightNet }), [highlightNet]);
  const dragging = gesture?.kind === "drag" && gesture.moved ? gesture : null;
  const ghost = dragging
    ? { ref: dragging.ref, offset: [dragging.target[0] - dragging.origin[0], dragging.target[1] - dragging.origin[1]] as Point }
    : settling && settling.board === board
      ? { ref: settling.ref, offset: settling.offset }
      : null;

  const selectedPart = selection?.kind === "part" ? board.parts.find((p) => p.ref === selection.ref) : undefined;
  const step = view ? gridStep(view.scale) : 1;

  const routePreview = useMemo(() => {
    if (!draft || !cursor) return null;
    const last = draft.points[draft.points.length - 1]!;
    const g = grid && snapOn ? grid : null;
    return constrain45(last, [snap(cursor[0], g), snap(cursor[1], g)]);
  }, [draft, cursor, grid, snapOn]);

  return (
    <div
      ref={container}
      tabIndex={0}
      aria-label="Board"
      role="application"
      className={cn(
        "relative h-full min-h-0 w-full min-w-0 overflow-hidden bg-muted outline-none select-none [--pcb-dot:rgba(14,15,18,0.13)] dark:bg-sidebar dark:[--pcb-dot:rgba(255,255,255,0.09)]",
        gesture?.kind === "pan" && gesture.moved ? "cursor-grabbing" : dragging ? "cursor-grabbing" : tool === "route" ? "cursor-crosshair" : hover === "part" ? "cursor-grab" : hover === "copper" ? "cursor-pointer" : "cursor-default",
      )}
      style={
        view
          ? {
              backgroundImage: "radial-gradient(circle, var(--pcb-dot) 1px, transparent 1.4px)",
              backgroundSize: `${step * view.scale}px ${step * view.scale}px`,
              backgroundPosition: `${view.x - (step * view.scale) / 2}px ${view.y - (step * view.scale) / 2}px`,
            }
          : undefined
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setGesture(null)}
      onPointerLeave={() => {
        setCursor(null);
        props.onCursor(null);
      }}
      onDoubleClick={() => {
        if (draft) finishDraft();
      }}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {view && size ? (
        <svg className="absolute inset-0 block" width={size.width} height={size.height} aria-hidden>
          <g transform={`matrix(${view.scale} 0 0 ${-view.scale} ${view.x} ${view.y})`}>
            <BoardArt board={board} layers={layers} highlight={highlight} hidden={ghost?.ref ?? null} />
            {ghost ? (
              <g transform={`translate(${ghost.offset[0]} ${ghost.offset[1]})`}>
                <PartArt board={board} partRef={ghost.ref} layers={layers} />
              </g>
            ) : null}
            {draft ? (
              <g opacity={0.9}>
                <path
                  d={path(routePreview ? [...draft.points, routePreview] : draft.points, false)}
                  fill="none"
                  stroke={draft.layer === "top" ? BOARD_COLORS.top : BOARD_COLORS.bottom}
                  strokeWidth={draft.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path d={path(routePreview ? [...draft.points, routePreview] : draft.points, false)} fill="none" stroke="#FFFFFF" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
            {selectedPart ? (
              <g transform={ghost?.ref === selectedPart.ref ? `translate(${ghost.offset[0]} ${ghost.offset[1]})` : undefined}>
                <path d={path(selectedPart.courtyard)} fill={SELECT_BLUE} fillOpacity={0.1} stroke={SELECT_BLUE} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
          </g>
          {selectedPart ? <Handles view={view} box={selectedPart.bbox} offset={ghost?.ref === selectedPart.ref ? ghost.offset : null} /> : null}
          <Annotations board={board} view={view} />
          {props.locate ? <LocateRing key={props.locate.key} view={view} point={props.locate.point ?? (props.locate.ref ? partCenter(board, props.locate.ref) : null)} /> : null}
        </svg>
      ) : null}
      <div data-pcb-overlay className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-1.5">
          {props.leading}
          <DesignToolbar label="Board tools" className="gap-0.5 rounded-lg p-0.5 [&>span:first-child]:sr-only">
            <KeyTooltip keys="escape" label="Select">
              <DesignToolButton size="icon" aria-label="Select" aria-pressed={tool === "select"} onClick={() => props.onTool("select")} className="aria-pressed:bg-tint aria-pressed:text-tint-foreground">
                <HugeiconsIcon icon={Cursor01Icon} strokeWidth={1.5} aria-hidden />
              </DesignToolButton>
            </KeyTooltip>
            <KeyTooltip keys="x" label="Route">
              <DesignToolButton
                size="icon"
                aria-label="Route"
                aria-keyshortcuts={ariaKeyShortcut("x")}
                aria-pressed={tool === "route"}
                disabled={!canEdit}
                onClick={() => props.onTool("route")}
                className="aria-pressed:bg-tint aria-pressed:text-tint-foreground"
              >
                <HugeiconsIcon icon={Route01Icon} strokeWidth={1.5} aria-hidden />
              </DesignToolButton>
            </KeyTooltip>
          </DesignToolbar>
        </div>
        <div className="pointer-events-auto flex items-center gap-1.5">
          {props.actions}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" aria-label="Zoom" className="bg-popover" />}>
              <span className="min-w-8 text-right tabular-nums">{view ? `${zoomPercent(view)}%` : "–"}</span>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => zoomTo("fit")}>
                  Fit
                  <DropdownMenuShortcut>{formatShortcut("shift+1")}</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => zoomTo("in")}>
                  Zoom in
                  <DropdownMenuShortcut>{formatShortcut("mod+plus")}</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => zoomTo("out")}>
                  Zoom out
                  <DropdownMenuShortcut>{formatShortcut("mod+minus")}</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {ZOOM_PRESETS.map((preset) => (
                  <DropdownMenuItem key={preset} onClick={() => zoomTo(preset)}>
                    {preset * 100}%{preset === 1 ? <DropdownMenuShortcut>{formatShortcut("shift+0")}</DropdownMenuShortcut> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {props.trailing}
        </div>
      </div>
      {props.notice ? (
        <div data-pcb-overlay className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
          <div className="pointer-events-auto">{props.notice}</div>
        </div>
      ) : null}
    </div>
  );
}

function partCenter(board: Board, ref: string): Point | null {
  const part = board.parts.find((p) => p.ref === ref);
  return part ? [part.x, part.y] : null;
}

/** The selection's corner handles, in screen pixels so they keep their size. */
function Handles({ view, box, offset }: { view: BoardViewport; box: Box; offset: Point | null }) {
  const dx = offset?.[0] ?? 0;
  const dy = offset?.[1] ?? 0;
  const corners: Point[] = [
    [box.minX + dx, box.minY + dy],
    [box.maxX + dx, box.minY + dy],
    [box.maxX + dx, box.maxY + dy],
    [box.minX + dx, box.maxY + dy],
  ];
  return (
    <g>
      {corners.map((c, i) => {
        const [x, y] = toScreen(view, c);
        return <rect key={i} x={x - 3} y={y - 3} width={6} height={6} fill="#FFFFFF" stroke={SELECT_BLUE} strokeWidth={1.25} />;
      })}
    </g>
  );
}

/** Locate's mark: a ring that pulses where the check points, on demand only. */
function LocateRing({ view, point }: { view: BoardViewport; point: Point | null }) {
  if (!point) return null;
  const [x, y] = toScreen(view, point);
  return (
    <g>
      <circle cx={x} cy={y} r={14} fill="none" stroke={SELECT_BLUE} strokeWidth={2} className="animate-pulse" />
      <circle cx={x} cy={y} r={3} fill={SELECT_BLUE} />
    </g>
  );
}

const mm = (v: number) => `${v.toFixed(2)} mm`;

/** The board's width and height in millimeters, a scale bar under it, and a label over parked parts. */
function Annotations({ board, view }: { board: Board; view: BoardViewport }) {
  const [left, top] = toScreen(view, [board.bbox.minX, board.bbox.maxY]);
  const [right, bottom] = toScreen(view, [board.bbox.maxX, board.bbox.minY]);
  const bar = [10, 5, 20, 1, 50].find((len) => len * view.scale >= 36 && len * view.scale <= 240) ?? 10;
  const barPx = bar * view.scale;
  const unplaced = board.parts.filter((p) => !p.placed);
  const parked = unplaced.length
    ? unplaced.reduce((a, p) => ({ minX: Math.min(a.minX, p.bbox.minX), maxY: Math.max(a.maxY, p.bbox.maxY) }), { minX: Infinity, maxY: -Infinity })
    : null;
  const parkedAt = parked ? toScreen(view, [parked.minX, parked.maxY]) : null;
  const text = "fill-muted-foreground text-[12px] tabular-nums";
  const line = "stroke-muted-foreground/70";
  return (
    <g>
      <g>
        <line x1={left} y1={top - 18} x2={right} y2={top - 18} className={line} strokeWidth={1} />
        <line x1={left} y1={top - 24} x2={left} y2={top - 12} className={line} strokeWidth={1} />
        <line x1={right} y1={top - 24} x2={right} y2={top - 12} className={line} strokeWidth={1} />
        <text x={(left + right) / 2} y={top - 24} textAnchor="middle" className={text}>
          {mm(board.width)}
        </text>
      </g>
      <g>
        <line x1={right + 18} y1={top} x2={right + 18} y2={bottom} className={line} strokeWidth={1} />
        <line x1={right + 12} y1={top} x2={right + 24} y2={top} className={line} strokeWidth={1} />
        <line x1={right + 12} y1={bottom} x2={right + 24} y2={bottom} className={line} strokeWidth={1} />
        <text x={right + 28} y={(top + bottom) / 2 + 4} className={text}>
          {mm(board.height)}
        </text>
      </g>
      <g>
        <line x1={left} y1={bottom + 26} x2={left + barPx} y2={bottom + 26} className={line} strokeWidth={1.5} />
        <line x1={left} y1={bottom + 21} x2={left} y2={bottom + 31} className={line} strokeWidth={1} />
        <line x1={left + barPx} y1={bottom + 21} x2={left + barPx} y2={bottom + 31} className={line} strokeWidth={1} />
        <text x={left} y={bottom + 46} className={text}>
          {bar} mm
        </text>
      </g>
      {parkedAt ? (
        <text x={parkedAt[0]} y={parkedAt[1] - 8} className={text}>
          Unplaced
        </text>
      ) : null}
    </g>
  );
}
