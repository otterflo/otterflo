import type { Board, Netlist, Point, Side } from "@otterflo/pcb";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { ArrowUpRight01Icon, FlipHorizontalIcon, HugeiconsIcon, RotateLeft01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ReactNode } from "react";
import { NumberField } from "../../../inspector/fields";
import type { BoardSetupChange } from "../model/edits";
import type { PcbSelection } from "../model/selection";

/*
 * The Board view's inspector. A part: its reference and value, its MPN, Placement (X, Y,
 * rotation, side, written to layout.json) and the component's facts. A net: its pins and how much
 * of it is routed. Nothing selected: Board setup (size, layers, thickness, clearance, track width).
 */

const THICKNESSES = [0.8, 1.0, 1.2, 1.6, 2.0];

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 border-b border-border px-4 py-3.5">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right tabular-nums">{children}</span>
    </div>
  );
}

const fmt = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

export interface InspectorProps {
  board: Board;
  netlist: Netlist;
  selection: PcbSelection;
  onSelect(selection: PcbSelection): void;
  canEdit: boolean;
  /** Board setup values as layout.json has them (the outline may be a polygon: then size is read only). */
  setup: { width: number | null; height: number | null; thickness: number; clearance: number; trackWidth: number; layers: number };
  onPlacement(ref: string, change: { x?: number; y?: number; rotation?: number; side?: Side }, place: Point): void;
  onRotate(ref: string): void;
  onFlip(ref: string): void;
  onSetup(change: BoardSetupChange): void;
}

export function Inspector(props: InspectorProps) {
  const { selection } = props;
  if (selection?.kind === "part") return <PartInspector {...props} refName={selection.ref} />;
  if (selection?.kind === "net") return <NetInspector {...props} net={selection.net} />;
  return <BoardSetup {...props} />;
}

function PartInspector({ board, netlist, canEdit, refName, onPlacement, onRotate, onFlip }: InspectorProps & { refName: string }) {
  const part = board.parts.find((p) => p.ref === refName);
  const info = netlist.parts.find((p) => p.ref === refName);
  if (!part) return <p className="px-4 py-3.5 text-sm text-muted-foreground">{refName} isn't in the circuit anymore.</p>;
  const editable = canEdit && !part.locked;
  const at: Point = [part.x, part.y];
  const datasheet = info?.datasheet && /^https?:\/\//i.test(info.datasheet) ? info.datasheet : null;
  return (
    <div className="flex flex-col">
      <header className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5">
        <h2 className="truncate text-sm font-semibold">
          {part.ref}
          {part.value ? <span className="font-semibold"> · {part.value}</span> : null}
        </h2>
        {part.mpn ? <p className="truncate text-xs text-muted-foreground tabular-nums">{part.mpn}</p> : null}
      </header>
      <Section
        title="Placement"
        aside={
          editable ? (
            <div className="-my-1 flex items-center gap-0.5">
              <KeyTooltip keys="r" label="Rotate 90°">
                <Button variant="ghost" size="icon" aria-label="Rotate 90°" onClick={() => onRotate(part.ref)}>
                  <HugeiconsIcon icon={RotateLeft01Icon} strokeWidth={1.5} aria-hidden />
                </Button>
              </KeyTooltip>
              <KeyTooltip keys="f" label="Flip to the other side">
                <Button variant="ghost" size="icon" aria-label="Flip to the other side" onClick={() => onFlip(part.ref)}>
                  <HugeiconsIcon icon={FlipHorizontalIcon} strokeWidth={1.5} aria-hidden />
                </Button>
              </KeyTooltip>
            </div>
          ) : null
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          <NumberField label="X" value={part.x} suffix={<Unit>mm</Unit>} disabled={!editable} onCommit={(x) => onPlacement(part.ref, { x }, at)} />
          <NumberField label="Y" value={part.y} suffix={<Unit>mm</Unit>} disabled={!editable} onCommit={(y) => onPlacement(part.ref, { y }, at)} />
          <NumberField icon={RotateLeft01Icon} value={part.rotation} suffix={<Unit>°</Unit>} disabled={!editable} onCommit={(rotation) => onPlacement(part.ref, { rotation }, at)} />
          <Select value={part.side} disabled={!editable} onValueChange={(side) => side && onPlacement(part.ref, { side: side as Side }, at)}>
            <SelectTrigger size="sm" aria-label="Side" className="w-full border-transparent bg-muted">
              <SelectValue>{part.side === "bottom" ? "Bottom" : "Top"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="top">Top</SelectItem>
              <SelectItem value="bottom">Bottom</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Section>
      <Section title="Component">
        <div className="flex flex-col gap-1">
          <Row label="Footprint">{part.footprint}</Row>
          <Row label="Pins">{info?.pins.length ?? part.pads.length}</Row>
          <Row label="Placement">{part.placed ? <span className="text-success">Placed</span> : <span className="text-muted-foreground">Unplaced</span>}</Row>
          {part.locked ? <Row label="Position">Locked</Row> : null}
          {info?.dnp ? <Row label="Assembly">Not populated</Row> : null}
        </div>
        {datasheet ? (
          <a href={datasheet} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "link", size: "sm" }), "-ml-2 w-fit")}>
            Open datasheet
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden />
          </a>
        ) : null}
      </Section>
    </div>
  );
}

function Unit({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-2xs text-muted-foreground">{children}</span>;
}

function NetInspector({ board, netlist, net, onSelect }: InspectorProps & { net: string }) {
  const info = netlist.nets.find((n) => n.name === net);
  const tracks = board.tracks.filter((t) => t.net === net);
  const length = tracks.reduce((sum, t) => sum + t.points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - t.points[i]![0], p[1] - t.points[i]![1]), 0), 0);
  const unrouted = board.ratsnest.filter((r) => r.net === net).length;
  const pins = info?.pins ?? [];
  return (
    <div className="flex flex-col">
      <header className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5">
        <h2 className="truncate text-sm font-semibold">{net}</h2>
        <p className="text-xs text-muted-foreground">{info?.power ? "Power net" : "Signal net"}</p>
      </header>
      <Section title="Routing">
        <div className="flex flex-col gap-1">
          <Row label="Pins">{pins.length}</Row>
          <Row label="Tracks">{tracks.length ? `${tracks.length} · ${fmt(length)} mm` : "None"}</Row>
          <Row label="Vias">{board.vias.filter((v) => v.net === net).length}</Row>
          <Row label="Status">{unrouted ? <span className="text-warning">{unrouted} to route</span> : <span className="text-success">Routed</span>}</Row>
        </div>
      </Section>
      <Section title="Pins">
        <ul className="-mx-2 flex flex-col">
          {pins.map((p) => {
            const part = netlist.parts.find((x) => x.ref === p.ref);
            const name = part?.pins.find((x) => x.number === p.pin)?.name;
            return (
              <li key={`${p.ref}.${p.pin}`}>
                <button type="button" onClick={() => onSelect({ kind: "part", ref: p.ref })} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent">
                  <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">{p.ref}</span>
                  <span className="min-w-0 flex-1 truncate">
                    Pin {p.pin}
                    {name ? <span className="text-muted-foreground"> · {name}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}

function BoardSetup({ setup, canEdit, onSetup }: InspectorProps) {
  const sized = setup.width !== null && setup.height !== null;
  return (
    <Section title="Board setup">
      <div className="flex flex-col gap-2">
        <Field label="Size">
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="W" value={setup.width} min={1} suffix={<Unit>mm</Unit>} disabled={!canEdit || !sized} onCommit={(width) => onSetup({ width })} />
            <NumberField label="H" value={setup.height} min={1} suffix={<Unit>mm</Unit>} disabled={!canEdit || !sized} onCommit={(height) => onSetup({ height })} />
          </div>
          {!sized ? <p className="text-xs text-muted-foreground">The outline is a custom shape: change it in layout.json.</p> : null}
        </Field>
        <Field label="Layers">
          <div className="flex h-6 items-center rounded-sm bg-muted px-2 text-xs tabular-nums text-muted-foreground">{setup.layers} copper layers</div>
        </Field>
        <Field label="Thickness">
          <Select value={String(setup.thickness)} disabled={!canEdit} onValueChange={(v) => v && onSetup({ thickness: Number(v) })}>
            <SelectTrigger size="sm" aria-label="Thickness" className="w-full border-transparent bg-muted">
              <SelectValue>{`${setup.thickness.toFixed(1)} mm`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {[...new Set([...THICKNESSES, setup.thickness])].sort((a, b) => a - b).map((t) => (
                <SelectItem key={t} value={String(t)}>
                  {t.toFixed(1)} mm
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-1.5">
          <Field label="Clearance">
            <NumberField value={setup.clearance} min={0.05} suffix={<Unit>mm</Unit>} disabled={!canEdit} onCommit={(clearance) => onSetup({ clearance })} />
          </Field>
          <Field label="Track width">
            <NumberField value={setup.trackWidth} min={0.05} suffix={<Unit>mm</Unit>} disabled={!canEdit} onCommit={(trackWidth) => onSetup({ trackWidth })} />
          </Field>
        </div>
      </div>
    </Section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
