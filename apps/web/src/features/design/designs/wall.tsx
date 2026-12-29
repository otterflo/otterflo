import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { DesignKindRef } from "../kinds/design-kind";
import type { PictureSource } from "../kinds/preview-picture";
import { artboardNodes } from "../model/design-files";
import type { Size } from "../new-design/thumbnails";
import { DesignsMenu, type OpenDesignDialog } from "./design-menu";
import { KIT_RATIO } from "./kit-tile";
import type { DesignEntry } from "./list";
import type { ShapeStore } from "./shapes";
import { useSteadyOrder } from "./steady-order";
import { DesignTile } from "./tile";
import { tileTime } from "./tile-time";
import { wallColumns, wallLayout, type Laid, type WallPlace } from "./wall-layout";

/*
 * The wall: every design as a picture in its own shape, in columns (./wall-layout.ts). Nothing on it
 * moves by itself. What a person has seen keeps its place while pictures below take their shapes, and
 * when it has to be laid anew (a design came, the window has room for another column) what they look at
 * stays under their eyes.
 */

/** Room at the wall's sides. The one at the right also holds the scrollbar. */
const SIDES = 24;
/** A design with no artboard to take a shape from. */
const PLAIN_RATIO = 0.625;
/** How long the first screen waits for the shapes of its pictures. A device knows them after the first visit. */
const SHAPES_WAIT_MS = 500;
/** For the first part of it nothing shows: gray that is gone right away would only flicker. */
const GRAY_AFTER_MS = 200;

/** The wall's width when it was drawn last, so it stands right at once and Back finds its place on it. */
let lastWidth = 652;

function useWallWidth(scroller: HTMLElement | null): number {
  const [width, setWidth] = useState(lastWidth);
  useLayoutEffect(() => {
    if (!scroller) return;
    const measure = () => {
      if (scroller.offsetWidth === 0) return;
      lastWidth = Math.max(0, scroller.offsetWidth - 2 * SIDES);
      setWidth(lastWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);
  return width;
}

export interface WallProps {
  /** What shows, in its order. */
  designs: readonly DesignEntry[];
  /** What the address says to show. */
  place: string;
  /** What the person looks for. */
  query?: string;
  /** The first one has two columns when it has several artboards. */
  wideFirst: boolean;
  kinds: ReadonlyMap<string, DesignKindRef>;
  shapes: { ratios: Readonly<Record<string, number>>; learn: ShapeStore["set"] };
  source: PictureSource;
  /** The name and the icon of the folder a design is in, by its root's id: the same object each time. */
  teamOf: (rootId: string) => { icon?: ReactNode; name: string };
  /** The designs that are new to the person. */
  fresh: ReadonlySet<string>;
  /** The files agents write now, by the design they are in. */
  writing: ReadonlyMap<string, ReadonlySet<string>>;
  pointedId: string | null;
  now: Date;
  onAsk: (design: DesignEntry) => void;
  openDialog: OpenDesignDialog;
}

export function Wall({ designs, place, query = "", wideFirst, kinds, shapes, source, teamOf, fresh, writing, pointedId, now, onAsk, openDialog }: WallProps) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const width = useWallWidth(scroller);
  const view = `${place} ${query.trim()}`;
  const shown = useSteadyOrder(designs, view);

  const { state } = source;
  const artboards = useMemo(() => new Map(shown.map(({ node, isKit }) => [node.id, isKit ? 0 : artboardNodes(state, node.id).length])), [shown, state]);
  const { ratios, learn } = shapes;
  const ratioOf = ({ node, isKit }: DesignEntry, known: typeof ratios): number | null => (isKit ? KIT_RATIO : artboards.get(node.id) === 0 ? PLAIN_RATIO : (known[node.id] ?? null));
  const onShape = useCallback((id: string, size: Size | null) => learn(id, size ? size.height / size.width : PLAIN_RATIO), [learn]);

  // How the tiles were laid that the person has seen, until the wall has to be laid anew.
  const layKey = `${view} ${wallColumns(width)} ${shown.map(({ node }) => node.id).join()}`;
  const kept = useRef<{ key: string; laid: Map<string, Laid> }>({ key: "", laid: new Map() });
  if (kept.current.key !== layKey) kept.current = { key: layKey, laid: new Map() };

  // The first time on a device nobody knows any shape. The first screen waits for that moment, and doesn't move.
  const start = useRef({ place, ratios });
  if (start.current.place !== place) start.current = { place, ratios };
  const [settled, setSettled] = useState<string | null>(null);
  const [gray, setGray] = useState<string | null>(null);
  const lay = (known: typeof ratios) =>
    wallLayout(
      shown.map((design, index) => ({ id: design.node.id, ratio: ratioOf(design, known), wide: wideFirst && index === 0 && artboards.get(design.node.id)! > 1 })),
      width,
      kept.current.laid,
    );
  const room = scroller?.clientHeight ?? window.innerHeight;
  const first = settled === place ? null : lay(start.current.ratios);
  const waits = first !== null && first.places.some(({ y }, index) => y < room * 1.5 && ratioOf(shown[index]!, ratios) === null);
  const layout = useMemo(() => (waits ? first! : lay(ratios)), [waits, layKey, width, ratios, artboards, wideFirst]);
  useLayoutEffect(() => {
    if (settled === place) return;
    if (!waits) return setSettled(place);
    const timers = [setTimeout(() => setGray(place), GRAY_AFTER_MS), setTimeout(() => setSettled(place), SHAPES_WAIT_MS)];
    return () => timers.forEach(clearTimeout);
  }, [settled, place, waits]);

  const before = useRef<{ view: string; top: number; places: readonly WallPlace[] } | null>(null);
  const keepSeen = () => {
    if (!scroller || waits) return;
    const end = scroller.scrollTop + scroller.clientHeight;
    for (const each of layout.places) {
      if (each.y >= end) break;
      kept.current.laid.set(each.id, each);
    }
  };
  useLayoutEffect(() => {
    if (!scroller) return;
    const was = before.current;
    if (was && was.view !== view) scroller.scrollTop = 0;
    else if (was && was.top > 0) {
      // Laid anew under the person's eyes: the first picture they see stays where it is.
      const places = new Map(layout.places.map((each) => [each.id, each]));
      const seen = was.places.find((each) => each.y + each.height > was.top && places.has(each.id));
      if (seen) scroller.scrollTop = was.top + places.get(seen.id)!.y - seen.y;
    }
    before.current = { view, top: scroller.scrollTop, places: layout.places };
    keepSeen();
  }, [scroller, layout, view]);

  return (
    <div
      ref={setScroller}
      data-scroll-restoration-id={`designs ${place}`}
      onScroll={() => {
        if (before.current) before.current.top = scroller!.scrollTop;
        keepSeen();
      }}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-4 pb-10 pl-6"
    >
      <DesignsMenu
        find={(id) => shown.find(({ node }) => node.id === id)}
        onAsk={onAsk}
        openDialog={openDialog}
        render={<ul role="list" aria-label="Designs" aria-busy={waits || undefined} className={cn("relative", waits && gray !== place && "invisible")} style={{ width, height: layout.height }} />}
      >
        {(openId) =>
          shown.map((design, index) => {
            const { id } = design.node;
            const { x, y, width: across, height, wide } = layout.places[index]!;
            return (
              <DesignTile
                key={id}
                design={design}
                kind={kinds.get(id) ?? null}
                source={source}
                team={teamOf(design.node.rootId)}
                when={tileTime(design.updatedAt, now)}
                isNew={fresh.has(id)}
                writing={writing.get(id) ?? null}
                isPointed={pointedId === id}
                hasMenu={openId === id}
                waits={waits}
                onAsk={onAsk}
                onShape={onShape}
                x={x}
                y={y}
                width={across}
                height={height}
                wide={wide}
              />
            );
          })
        }
      </DesignsMenu>
    </div>
  );
}

const NOTHING: ReadonlyMap<string, Laid> = new Map();
const LOADING = [0.5, 1, 0.8, 0.5, 1, 1.29, 1, 1.08].map((ratio, index) => ({ id: String(index), ratio, wide: index === 0 }));

/** The wall before the designs are known. */
export function WallLoading() {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const width = useWallWidth(scroller);
  const layout = wallLayout(LOADING, width, NOTHING);
  return (
    <div ref={setScroller} role="status" aria-label="Loading designs" className="min-h-0 flex-1 overflow-hidden pt-4 pl-6">
      <div className="relative" style={{ width, height: layout.height }}>
        {layout.places.map(({ id, x, y, width: across, height }) => (
          <div key={id} className="absolute animate-pulse" style={{ left: x, top: y, width: across }}>
            <div className="rounded-xl bg-canvas" style={{ height }} />
            <div className="mt-3.5 h-2.5 w-2/5 rounded-full bg-canvas" />
            <div className="mt-2.5 h-2 w-3/5 rounded-full bg-canvas" />
          </div>
        ))}
      </div>
    </div>
  );
}
