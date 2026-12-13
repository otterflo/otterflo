import { padPolygon, textStrokes, type Board, type BoardSilk, type Point } from "@otterflo/pcb";
import { memo, useMemo } from "react";

/*
 * The board itself, in board millimeters (the canvas flips +y up): a dark solder-mask board, front
 * copper in warm copper and back copper in blue, white front silk and gray back silk, gold holes
 * and vias, the outline in pale gold and the ratsnest as thin light lines. The same colors in
 * light and dark: the board is a physical thing. The layers panel's swatches use BOARD_COLORS.
 */

export const BOARD_COLORS = {
  mask: "#173B2F",
  maskEdge: "#0F2A21",
  body: "#0B1F18",
  top: "#D29A5A",
  topPad: "#E5C489",
  bottom: "#5B8EE6",
  bottomPad: "#8CB2F2",
  plated: "#E0C27C",
  hole: "#0A1410",
  silkTop: "#F1F2EE",
  silkBottom: "#8F9C96",
  outline: "#E3CF7E",
  ratsnest: "#A9C8F5",
  keepout: "#E5484D",
} as const;

export interface LayerVisibility {
  top: boolean;
  bottom: boolean;
  silk: boolean;
  outline: boolean;
  ratsnest: boolean;
}

export type Highlight = { kind: "net"; net: string } | { kind: "part"; ref: string } | null;

export const path = (points: Point[], closed = true) => {
  if (!points.length) return "";
  let d = `M${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length; i++) d += `L${points[i]![0]} ${points[i]![1]}`;
  return closed ? `${d}Z` : d;
};

/** One part's pads, body and silk, for the dragged copy. */
export function PartArt({ board, partRef, layers }: { board: Board; partRef: string; layers: LayerVisibility }) {
  const part = board.parts.find((p) => p.ref === partRef);
  if (!part) return null;
  const pads = part.pads.map((i) => board.pads[i]!);
  const silk = board.silk.filter((s) => s.ref === partRef);
  const top = part.side === "top";
  const visible = top ? layers.top : layers.bottom;
  return (
    <g opacity={0.92}>
      {visible ? <path d={path(part.body)} fill={BOARD_COLORS.body} fillOpacity={0.55} /> : null}
      {pads.map((pad, i) =>
        pad.layers.length && (pad.layers.includes("top") ? layers.top : layers.bottom) ? (
          <path key={i} d={path(padPolygon(pad))} fill={pad.drill ? BOARD_COLORS.plated : top ? BOARD_COLORS.topPad : BOARD_COLORS.bottomPad} />
        ) : null,
      )}
      {pads.map((pad, i) => (pad.drill ? <circle key={`h${i}`} cx={pad.x} cy={pad.y} r={pad.drill / 2} fill={BOARD_COLORS.hole} /> : null))}
      {layers.silk && visible ? silk.map((s, i) => <SilkShape key={i} silk={s} />) : null}
    </g>
  );
}

function silkStrokes(s: BoardSilk): Point[][] {
  const item = s.item;
  if (item.kind === "text") return textStrokes(item.text, item.at, item.size, item.rotation, s.layer === "bottom");
  return [];
}

function SilkShape({ silk }: { silk: BoardSilk }) {
  const item = silk.item;
  const color = silk.layer === "top" ? BOARD_COLORS.silkTop : BOARD_COLORS.silkBottom;
  if (item.kind === "line") return <path d={path(item.points, !!item.closed)} fill="none" stroke={color} strokeWidth={item.width} strokeLinecap="round" strokeLinejoin="round" />;
  if (item.kind === "circle")
    return <circle cx={item.center[0]} cy={item.center[1]} r={item.radius} fill={item.fill ? color : "none"} stroke={item.fill ? "none" : color} strokeWidth={item.width} />;
  return <path d={silkStrokes(silk).map((s) => path(s, false)).join("")} fill="none" stroke={color} strokeWidth={item.width} strokeLinecap="round" strokeLinejoin="round" />;
}

/**
 * The whole board. Memoized: it redraws only when the board, the visible layers, the highlight or
 * the part being dragged change, never while panning.
 */
export const BoardArt = memo(function BoardArt({ board, layers, highlight, hidden }: { board: Board; layers: LayerVisibility; highlight: Highlight; hidden: string | null }) {
  const geo = useMemo(() => {
    const padPaths = board.pads.map((pad) => (pad.layers.length ? path(padPolygon(pad)) : ""));
    const silk = board.silk.map((s) => ({ s, d: s.item.kind === "text" ? silkStrokes(s).map((st) => path(st, false)).join("") : null }));
    return { padPaths, silk };
  }, [board]);

  const net = highlight?.kind === "net" ? highlight.net : null;
  const dim = (n: string | null) => (net !== null && n !== net ? 0.28 : 1);
  const show = (ref: string | undefined) => ref === undefined || ref !== hidden;
  const outline = path(board.outline);

  const padsOn = (side: "top" | "bottom" | "both") =>
    board.pads.map((pad, i) => {
      if (!pad.layers.length || !show(pad.ref)) return null;
      const tht = pad.layers.length === 2;
      if (side === "both" ? !tht : tht || pad.layers[0] !== side) return null;
      const fill = tht ? BOARD_COLORS.plated : side === "top" ? BOARD_COLORS.topPad : BOARD_COLORS.bottomPad;
      return <path key={i} d={geo.padPaths[i]} fill={fill} opacity={dim(pad.net)} />;
    });

  const tracksOn = (layer: "top" | "bottom") =>
    board.tracks.map((t) =>
      t.layer === layer ? (
        <path
          key={t.index}
          d={path(t.points, false)}
          fill="none"
          stroke={layer === "top" ? BOARD_COLORS.top : BOARD_COLORS.bottom}
          strokeWidth={t.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={dim(t.net)}
        />
      ) : null,
    );

  const zonesOn = (layer: "top" | "bottom") =>
    board.zones.map((z, i) =>
      z.layer === layer ? (
        <path key={i} d={path(z.outline)} fill={layer === "top" ? BOARD_COLORS.top : BOARD_COLORS.bottom} fillOpacity={0.14} stroke={layer === "top" ? BOARD_COLORS.top : BOARD_COLORS.bottom} strokeOpacity={0.5} strokeWidth={1} vectorEffect="non-scaling-stroke" strokeDasharray="4 3" opacity={dim(z.net)} />
      ) : null,
    );

  const bodies = (side: "top" | "bottom") =>
    board.parts.map((p) => (p.side === side && show(p.ref) ? <path key={p.ref} d={path(p.body)} fill={BOARD_COLORS.body} fillOpacity={side === "top" ? 0.5 : 0.3} /> : null));

  const silkOn = (side: "top" | "bottom") =>
    geo.silk.map(({ s, d }, i) => {
      if (s.layer !== side || !show(s.ref)) return null;
      if (d === null) return <SilkShape key={i} silk={s} />;
      const color = side === "top" ? BOARD_COLORS.silkTop : BOARD_COLORS.silkBottom;
      return <path key={i} d={d} fill="none" stroke={color} strokeWidth={s.item.width} strokeLinecap="round" strokeLinejoin="round" />;
    });

  return (
    <g>
      <path d={outline} fill={BOARD_COLORS.mask} stroke={BOARD_COLORS.maskEdge} strokeWidth={0.4} />
      {layers.bottom ? (
        <g>
          {zonesOn("bottom")}
          {tracksOn("bottom")}
          {padsOn("bottom")}
          {layers.silk ? silkOn("bottom") : null}
        </g>
      ) : null}
      {layers.top ? bodies("top") : null}
      {layers.top ? (
        <g>
          {zonesOn("top")}
          {tracksOn("top")}
        </g>
      ) : null}
      {layers.top || layers.bottom ? (
        <g>
          {padsOn("both")}
          {board.vias.map((v) => (
            <circle key={v.index} cx={v.x} cy={v.y} r={v.diameter / 2} fill={BOARD_COLORS.plated} opacity={dim(v.net)} />
          ))}
        </g>
      ) : null}
      {layers.top ? padsOn("top") : null}
      {/* Holes go through everything; plain holes have no copper. */}
      {board.pads.map((pad, i) => (pad.drill && show(pad.ref) ? <circle key={i} cx={pad.x} cy={pad.y} r={(pad.layers.length ? pad.drill : Math.max(pad.width, pad.height)) / 2} fill={BOARD_COLORS.hole} stroke={pad.layers.length ? "none" : BOARD_COLORS.silkBottom} strokeWidth={0.08} /> : null))}
      {board.vias.map((v) => (
        <circle key={`h${v.index}`} cx={v.x} cy={v.y} r={v.drill / 2} fill={BOARD_COLORS.hole} />
      ))}
      {layers.silk && layers.top ? silkOn("top") : null}
      {board.keepouts.map((k, i) => (
        <path key={i} d={path(k.polygon)} fill="none" stroke={BOARD_COLORS.keepout} strokeOpacity={0.7} strokeWidth={1} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
      ))}
      {layers.outline ? <path d={outline} fill="none" stroke={BOARD_COLORS.outline} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /> : null}
      {layers.ratsnest ? (
        <g>
          {board.ratsnest.map((r, i) => (
            <path
              key={i}
              d={path([r.from, r.to], false)}
              stroke={BOARD_COLORS.ratsnest}
              strokeWidth={net === r.net ? 1.6 : 1}
              strokeOpacity={net === null ? 0.75 : net === r.net ? 1 : 0.2}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      ) : null}
    </g>
  );
});
