import type { CadPart } from "@otterflo/cad";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { dimensionLines, formatMillimeters } from "../lib/dimensions";
import { boxDiagonal, distance, sub, type Box, type Vec3 } from "../lib/geometry";
import type { ViewPreset } from "../lib/view-presets";
import { AxisTriad } from "./axis-triad";
import { CadScene, type DisplayMode, type Section } from "./scene";
import { ViewCube } from "./view-cube";

/*
 * The canvas: the scene, and what follows its camera on top of it: the selected body's
 * dimensions, the view cube, the axis triad, Measure's points and a located check's spot. Nothing
 * stands on the canvas otherwise (no badges or boxes; checks are listed below it and shown on
 * demand).
 */

export type ViewportHandle = {
  setView(preset: ViewPreset): void;
  fit(): void;
  /** Frames a spot (a check's point, in the model's millimeters) or parts, and marks the spot for a moment. */
  locate(target: { point?: Vec3; parts?: string[] }): void;
  /** Every part's own box, for exploded offsets. */
  partBoxes(): { name: string; box: Box | null }[];
};

export type MeasurePoints = { a: Vec3 | null; b: Vec3 | null };

type Props = {
  parts: readonly CadPart[];
  /** A new value refits the view (a new design, or the first model after loading). */
  fitKey: string;
  selected: readonly string[];
  hidden: readonly string[];
  display: DisplayMode;
  section: Section;
  offsets: Record<string, Vec3>;
  measuring: boolean;
  measure: MeasurePoints;
  dimmed?: boolean;
  onPick(part: string | null, additive: boolean): void;
  onMeasurePoint(point: Vec3): void;
  onViewChange(preset: ViewPreset | null): void;
  /** Escape on the canvas: leaves Measure, then clears the selection. */
  onEscape(): void;
  handle?: Ref<ViewportHandle>;
  className?: string;
};

/** The theme's colors for the scene, from CSS variables set on the canvas's frame. */
function readPalette(element: HTMLElement) {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return { edge: read("--cad-edge"), select: read("--cad-select"), grid: read("--cad-grid"), gridMajor: read("--cad-grid-major") };
}

function useFrame(scene: CadScene | null): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => scene?.onFrame(() => setFrame((n) => (n + 1) % 1_000_000)), [scene]);
  return frame;
}

export function CadViewport(props: Props) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scene, setScene] = useState<CadScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [spot, setSpot] = useState<Vec3 | null>(null);
  const fitted = useRef<string | null>(null);
  const latest = useRef(props);
  latest.current = props;
  useFrame(scene);

  // The scene lives as long as the canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    if (!canvas || !frame) return;
    let made: CadScene;
    try {
      made = new CadScene(canvas);
    } catch {
      setFailed(true);
      return;
    }
    made.setPalette(readPalette(frame));
    const resize = () => made.resize(frame.clientWidth, frame.clientHeight);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    // Light, dark and the color themes switch on <html>: read the colors again.
    const themes = new MutationObserver(() => made.setPalette(readPalette(frame)));
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    const stopView = made.onViewChange((preset) => latest.current.onViewChange(preset));
    setScene(made);
    return () => {
      observer.disconnect();
      themes.disconnect();
      stopView();
      made.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => {
    if (!scene) return;
    const first = fitted.current !== props.fitKey && props.parts.length > 0;
    scene.setParts(props.parts);
    if (first) {
      fitted.current = props.fitKey;
      scene.setView("isometric", false);
      latest.current.onViewChange("isometric");
    }
  }, [scene, props.parts, props.fitKey]);

  useEffect(() => scene?.setSelection(props.selected), [scene, props.selected]);
  useEffect(() => scene?.setHidden(props.hidden), [scene, props.hidden]);
  useEffect(() => scene?.setDisplay(props.display), [scene, props.display]);
  useEffect(() => scene?.setSection(props.section), [scene, props.section]);
  useEffect(() => scene?.setOffsets(props.offsets), [scene, props.offsets]);

  // A located spot shows for a few seconds.
  useEffect(() => {
    if (!spot) return;
    const timer = setTimeout(() => setSpot(null), 4000);
    return () => clearTimeout(timer);
  }, [spot]);

  useImperativeHandle(
    props.handle,
    () => ({
      setView: (preset) => scene?.setView(preset),
      fit: () => scene?.fit(),
      partBoxes: () => scene?.partBoxes() ?? [],
      locate: ({ point, parts }) => {
        if (!scene) return;
        const box = parts?.length ? scene.visibleBox(parts) : null;
        if (point) {
          const offset = parts?.length === 1 ? scene.offsetOf(parts[0]!) : [0, 0, 0];
          const at: Vec3 = [point[0] + offset[0], point[1] + offset[1], point[2] + offset[2]];
          const model = scene.visibleBox();
          const reach = Math.max(6, (model ? boxDiagonal(model) : 60) * 0.18);
          scene.fit({ min: [at[0] - reach, at[1] - reach, at[2] - reach], max: [at[0] + reach, at[1] + reach, at[2] + reach] });
          setSpot(at);
        } else if (box) {
          scene.fit(box, true, 72);
          setSpot(null);
        }
      },
    }),
    [scene],
  );

  // A click (not a drag) picks a part, or a point for Measure.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => {
    // The canvas's frame takes focus, so Esc reaches it (leaving Measure, clearing the selection).
    frameRef.current?.focus({ preventScroll: true });
    if (event.button !== 0) return;
    down.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const start = down.current;
    down.current = null;
    if (!start || !scene || event.button !== 0) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
    if (props.measuring) {
      const hit = scene.pick(event.clientX, event.clientY, true);
      if (hit) props.onMeasurePoint(hit.point);
      return;
    }
    const hit = scene.pick(event.clientX, event.clientY);
    props.onPick(hit?.part ?? null, event.shiftKey || event.metaKey || event.ctrlKey);
    setSpot(null);
  };

  const basis = scene?.viewBasis() ?? { right: [1, 0, 0] as Vec3, up: [0, 0, 1] as Vec3, toward: [0, -1, 0] as Vec3 };
  const selectedBox = scene && props.selected.length ? scene.visibleBox(props.selected) : null;
  const dimensions = scene && selectedBox && !props.measuring ? dimensionLines(selectedBox, scene.direction(), (p) => scene.project(p)) : [];

  return (
    <div
      ref={frameRef}
      className={cn(
        "relative min-h-0 min-w-0 flex-1 overflow-hidden outline-none",
        "[--cad-edge:#1d2129] [--cad-grid-major:var(--border-focus)] [--cad-grid:var(--border)] [--cad-select:var(--primary)] dark:[--cad-edge:#0b0c0e] dark:[--cad-select:var(--link)]",
        props.measuring && "cursor-crosshair",
        props.className,
      )}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onEscape();
      }}
    >
      <canvas
        ref={canvasRef}
        className={cn("absolute inset-0 size-full touch-none transition-opacity", props.dimmed && "opacity-40")}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        aria-label="3D model. Drag to orbit, right-drag to pan, scroll to zoom."
      />
      {failed ? (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">This browser can't draw 3D here (WebGL is off).</div>
      ) : null}

      {scene ? (
        <svg className="pointer-events-none absolute inset-0 size-full overflow-visible text-(--cad-select)" aria-hidden>
          {dimensions.map((line) => (
            <g key={line.axis} stroke="currentColor" strokeWidth={1} fill="none">
              {line.extensions.map(([a, b], i) => (
                <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} opacity={0.55} />
              ))}
              <line x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} />
              <text
                x={line.label.x}
                y={line.label.y}
                transform={`rotate(${line.angle} ${line.label.x} ${line.label.y})`}
                textAnchor="middle"
                dominantBaseline="central"
                fill="currentColor"
                stroke="var(--cad-halo)"
                strokeWidth={4}
                strokeLinejoin="round"
                paintOrder="stroke"
                fontSize={11}
                fontWeight={500}
                className="[--cad-halo:var(--muted)] [font-variant-numeric:tabular-nums] dark:[--cad-halo:var(--sidebar)]"
              >
                {formatMillimeters(line.value)}
              </text>
            </g>
          ))}
          {props.measure.a ? <MeasureMarks scene={scene} measure={props.measure} /> : null}
        </svg>
      ) : null}

      {scene && props.measure.a && props.measure.b ? <MeasureChip scene={scene} a={props.measure.a} b={props.measure.b} /> : null}

      {scene && spot ? <LocateSpot point={scene.project(spot)} /> : null}

      {scene && props.parts.length ? (
        <div className="absolute top-12 right-3">
          <ViewCube basis={basis} onPick={(preset) => scene.setView(preset)} />
        </div>
      ) : null}
      {scene && props.parts.length ? (
        <div className="absolute bottom-1 left-1">
          <AxisTriad basis={basis} />
        </div>
      ) : null}
    </div>
  );
}

function MeasureMarks({ scene, measure }: { scene: CadScene; measure: MeasurePoints }) {
  const a = measure.a ? scene.project(measure.a) : null;
  const b = measure.b ? scene.project(measure.b) : null;
  return (
    <g>
      {a && b ? <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="currentColor" strokeWidth={1.5} strokeDasharray="4 3" /> : null}
      {[a, b].map((point, i) =>
        point ? <circle key={i} cx={point.x} cy={point.y} r={3.5} fill="currentColor" stroke="var(--background)" strokeWidth={1.5} /> : null,
      )}
    </g>
  );
}

function MeasureChip({ scene, a, b }: { scene: CadScene; a: Vec3; b: Vec3 }) {
  const pa = scene.project(a);
  const pb = scene.project(b);
  const delta = sub(b, a).map((v) => Math.abs(v));
  return (
    <div
      className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-[calc(100%+10px)] flex-col items-center rounded-md border border-border bg-popover px-2 py-1 text-popover-foreground shadow-popover"
      style={{ left: (pa.x + pb.x) / 2, top: (pa.y + pb.y) / 2 }}
    >
      <span className="text-xs font-semibold tabular-nums">{formatMillimeters(distance(a, b))}</span>
      <span className="text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
        X {delta[0]!.toFixed(2)} · Y {delta[1]!.toFixed(2)} · Z {delta[2]!.toFixed(2)}
      </span>
    </div>
  );
}

function LocateSpot({ point }: { point: { x: number; y: number } }) {
  return (
    <div className="pointer-events-none absolute size-0" style={{ left: point.x, top: point.y }} aria-hidden>
      <span className="absolute -top-3 -left-3 size-6 animate-ping rounded-full border-2 border-(--cad-select) motion-reduce:animate-none" />
      <span className="absolute -top-2 -left-2 size-4 rounded-full border-2 border-(--cad-select) bg-(--cad-select)/15" />
    </div>
  );
}
