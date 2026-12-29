import { serializeLayout, type Board, type Check, type CopperLayer, type Layout, type Netlist, type PcbStats, type Point } from "@otterflo/pcb";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, HugeiconsIcon, Layers01Icon, Route02Icon, SlidersHorizontalIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { checkSpot } from "../model/checks";
import { createCursor } from "../model/cursor";
import { addTrack, flip, movePart, readLayout, rotate, setBoardSetup, setPlacement } from "../model/edits";
import type { PcbSelection, PcbTool } from "../model/selection";
import type { KindRunner } from "../../registry";
import { useFold } from "../../use-fold";
import type { PcbSession } from "../use-pcb";
import type { LayerVisibility } from "./board-art";
import { BoardCanvas } from "./board-canvas";
import { BoardStatus } from "./board-status";
import { ChecksStrip } from "./checks-strip";
import { Inspector } from "./inspector";
import { ComponentsSection, LayersSection } from "./side-panel";

/*
 * The Board view (Paper "PCB · Board"): Layers and Components on the left, the board in the
 * middle with its tools, Design checks and the status bar under it, the inspector on the right.
 * Beside a chat, and anywhere under 860px, both panels fold behind buttons on the canvas.
 */

/** What the router answers (@otterflo/pcb's runtime `route`). */
interface RouteAnswer {
  layout: Layout;
  text?: string;
  routed: number;
  failed: unknown[];
  ms: number;
  timedOut: boolean;
}

type Notice = { kind: "routing"; started: number; connections: number } | { kind: "routed"; routed: number; failed: number; ms: number; timedOut: boolean } | { kind: "error"; message: string };

export interface BoardViewProps {
  board: Board;
  netlist: Netlist;
  checks: Check[];
  stats: PcbStats;
  session: PcbSession;
  runner: KindRunner;
  canEdit: boolean;
  narrow: boolean;
  selection: PcbSelection;
  onSelect(selection: PcbSelection): void;
}

export function BoardView({ board, netlist, checks, stats, session, runner, canEdit, narrow: says, selection, onSelect }: BoardViewProps) {
  const [root, narrow] = useFold(says);
  const [layers, setLayers] = useState<LayerVisibility>({ top: true, bottom: true, silk: true, outline: true, ratsnest: true });
  const [tool, setTool] = useState<PcbTool>("select");
  const [activeLayer, setActiveLayer] = useState<CopperLayer>("top");
  const [grid, setGrid] = useState(0.25);
  const [snapOn, setSnapOn] = useState(true);
  const [cursor] = useState(createCursor);
  const [locate, setLocate] = useState<{ point: Point | null; ref?: string; key: number } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [panel, setPanel] = useState<"left" | "right" | null>(null);
  const [now, setNow] = useState(Date.now());

  const layout = useMemo(() => readLayout(session.layoutText), [session.layoutText]);
  const setup = useMemo(() => {
    const outline = layout?.board.outline;
    const sized = outline && !Array.isArray(outline) ? outline : null;
    return {
      width: sized ? sized.width : null,
      height: sized ? sized.height : null,
      thickness: layout?.board.thickness ?? board.thickness,
      clearance: layout?.rules.clearance ?? board.rules.clearance,
      trackWidth: layout?.rules.trackWidth ?? board.rules.trackWidth,
      layers: board.layers,
    };
  }, [layout, board]);

  // Locate's mark fades after a moment.
  useEffect(() => {
    if (!locate) return;
    const timer = setTimeout(() => setLocate(null), 2400);
    return () => clearTimeout(timer);
  }, [locate]);

  // A finished route's notice goes after a while; the routing one ticks.
  useEffect(() => {
    if (!notice) return;
    if (notice.kind === "routing") {
      const timer = setInterval(() => setNow(Date.now()), 250);
      return () => clearInterval(timer);
    }
    const timer = setTimeout(() => setNotice(null), 12_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const editLayout = (next: string | null) => void session.commitLayout(next);
  const grid0 = snapOn ? grid : null;

  const routeAll = async () => {
    setNotice({ kind: "routing", started: Date.now(), connections: stats.unrouted });
    try {
      const answer = await runner.run<RouteAnswer>("route", { files: session.files });
      await session.commitLayout(answer.text ?? serializeLayout(answer.layout));
      setNotice({ kind: "routed", routed: answer.routed, failed: answer.failed.length, ms: answer.ms, timedOut: answer.timedOut });
    } catch (e) {
      setNotice({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const onLocate = (check: Check) => {
    const spot = checkSpot(check, board);
    if (!spot) return;
    if (spot.ref) onSelect({ kind: "part", ref: spot.ref });
    else if (spot.net) onSelect({ kind: "net", net: spot.net });
    setLocate({ point: spot.point, ref: spot.ref, key: Date.now() });
  };

  const left = (
    <>
      <LayersSection board={board} layers={layers} onLayers={setLayers} activeLayer={activeLayer} onActiveLayer={setActiveLayer} />
      <ComponentsSection board={board} netlist={netlist} selection={selection} onSelect={onSelect} />
    </>
  );
  const inspector = (
    <Inspector
      board={board}
      netlist={netlist}
      selection={selection}
      onSelect={onSelect}
      canEdit={canEdit}
      setup={setup}
      onPlacement={(ref, change, place) => editLayout(setPlacement(session.layoutText, ref, change, place))}
      onRotate={(ref) => editLayout(rotate(session.layoutText, ref))}
      onFlip={(ref) => editLayout(flip(session.layoutText, ref))}
      onSetup={(change) => editLayout(setBoardSetup(session.layoutText, change))}
    />
  );

  const routing = notice?.kind === "routing";
  const actions = canEdit ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="outline" className="bg-popover" loading={routing} disabled={!layout} onClick={() => void routeAll()}>
            {routing ? null : <HugeiconsIcon icon={Route02Icon} strokeWidth={1.5} data-icon="inline-start" aria-hidden />}
            Route all
          </Button>
        }
      />
      <TooltipContent>{stats.unrouted ? `Route the ${stats.unrouted} missing connections` : "Every connection is routed: Route all redoes the unlocked tracks"}</TooltipContent>
    </Tooltip>
  ) : null;

  // R, F and ⌘Z work from the panels too (the canvas handles its own keys).
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('[role="application"], input, textarea, select, [role="menu"], [role="listbox"], [contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    const mod = event.metaKey || event.ctrlKey;
    if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) session.redo();
      else session.undo();
      return;
    }
    if (mod || event.altKey || !canEdit || selection?.kind !== "part") return;
    const part = board.parts.find((p) => p.ref === selection.ref);
    if (!part || part.locked) return;
    if (key === "r") editLayout(rotate(session.layoutText, part.ref));
    else if (key === "f") editLayout(flip(session.layoutText, part.ref));
  };

  return (
    <div ref={root} className="flex h-full min-h-0 w-full min-w-0" onKeyDown={onKeyDown}>
      {!narrow ? <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-sidebar">{left}</aside> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <BoardCanvas
            board={board}
            layers={layers}
            selection={selection}
            onSelect={onSelect}
            tool={tool}
            onTool={setTool}
            activeLayer={activeLayer}
            onActiveLayer={setActiveLayer}
            grid={grid}
            snapOn={snapOn}
            canEdit={canEdit && !!layout}
            onMove={(ref, at) => editLayout(movePart(session.layoutText, ref, at, grid0))}
            onRotate={(ref) => editLayout(rotate(session.layoutText, ref))}
            onFlip={(ref) => editLayout(flip(session.layoutText, ref))}
            onTrack={(track, via) => editLayout(addTrack(session.layoutText, { ...track, width: track.width === board.rules.trackWidth ? undefined : track.width }, via))}
            onUndo={session.undo}
            onRedo={session.redo}
            onCursor={cursor.set}
            trackWidth={(net) => board.rules.netWidths[net] ?? board.rules.trackWidth}
            locate={locate}
            leading={narrow ? <PanelToggle label="Layers and components" icon={Layers01Icon} open={panel === "left"} onClick={() => setPanel(panel === "left" ? null : "left")} /> : null}
            actions={actions}
            trailing={narrow ? <PanelToggle label="Inspector" icon={SlidersHorizontalIcon} open={panel === "right"} onClick={() => setPanel(panel === "right" ? null : "right")} /> : null}
            notice={notice ? <RouteNotice notice={notice} now={now} onUndo={() => { session.undo(); setNotice(null); }} onClose={() => setNotice(null)} /> : session.writeError ? <WriteError message={session.writeError} /> : null}
          />
          {narrow && panel ? (
            <div
              data-pcb-overlay
              className={cn(
                "absolute top-14 flex max-h-[calc(100%-68px)] w-64 max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-floating",
                panel === "left" ? "left-3" : "right-3",
              )}
            >
              {panel === "left" ? left : <div className="min-h-0 flex-1 overflow-y-auto">{inspector}</div>}
            </div>
          ) : null}
        </div>
        <ChecksStrip checks={checks} stats={stats} building={session.building} canLocate={(c) => !!checkSpot(c, board)} onLocate={onLocate} />
        <BoardStatus cursor={cursor} grid={grid} onGrid={setGrid} snapOn={snapOn} onSnap={setSnapOn} activeLayer={activeLayer} onActiveLayer={setActiveLayer} />
      </div>
      {!narrow ? <aside className="w-[268px] shrink-0 overflow-y-auto border-l border-border bg-background">{inspector}</aside> : null}
    </div>
  );
}

function PanelToggle({ label, icon, open, onClick }: { label: string; icon: IconSvgElement; open: boolean; onClick(): void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="icon" className="bg-popover" aria-label={label} aria-expanded={open} onClick={onClick} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Pill({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "error" }) {
  return (
    <div role="status" className={cn("flex h-9 max-w-full items-center gap-2 rounded-lg bg-popover pr-1 pl-3 text-sm text-popover-foreground shadow-floating", tone === "error" && "text-destructive")}>
      {children}
    </div>
  );
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function RouteNotice({ notice, now, onUndo, onClose }: { notice: Notice; now: number; onUndo(): void; onClose(): void }) {
  if (notice.kind === "routing") {
    return (
      <Pill>
        <Spinner variant="current" className="size-3.5" aria-hidden />
        <span className="tabular-nums">
          Routing {notice.connections} connection{notice.connections === 1 ? "" : "s"}… {seconds(Math.max(0, now - notice.started))}
        </span>
        <span className="w-2" />
      </Pill>
    );
  }
  const close = (
    <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={onClose}>
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} aria-hidden />
    </Button>
  );
  if (notice.kind === "error") {
    return (
      <Pill tone="error">
        <span className="truncate">Couldn't route: {notice.message}</span>
        {close}
      </Pill>
    );
  }
  return (
    <Pill>
      <span className="truncate tabular-nums">
        Routed {notice.routed} connection{notice.routed === 1 ? "" : "s"} in {seconds(notice.ms)}
        {notice.failed ? <span className="text-warning"> · {notice.failed} left to route</span> : null}
        {notice.timedOut ? <span className="text-warning"> · stopped at the time limit</span> : null}
      </span>
      <Button variant="ghost" onClick={onUndo}>
        Undo
      </Button>
      {close}
    </Pill>
  );
}

function WriteError({ message }: { message: string }) {
  return (
    <Pill tone="error">
      <span className="truncate pr-2">Couldn't save layout.json: {message}</span>
    </Pill>
  );
}
