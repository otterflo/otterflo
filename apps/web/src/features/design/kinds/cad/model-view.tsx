import type { CadPart, CadResult, Check, MaterialId } from "@otterflo/cad";
import { Button } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { AlertCircleIcon, CubeIcon, FitToScreenIcon, HugeiconsIcon, PanelLeftIcon, PanelRightIcon, RulerIcon, SourceCodeIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChecksStrip } from "./checks-strip";
import { ComponentsPanel } from "./components-panel";
import { CadInspector } from "./inspector";
import { explodedOffsets } from "./lib/exploded";
import { meshBox, unionBox, type Vec3 } from "./lib/geometry";
import { LatestRun } from "./lib/latest-run";
import { estimatedMass, manifestText, partVolumes, readManifest, selectionMaterial, withMaterial, type MaterialChoice } from "./lib/materials";
import { applyParamEdit, ParamsWriter, readParams, type ParamValue } from "./lib/params-edit";
import { PRESET_LABELS, VIEW_PRESETS, type ViewPreset } from "./lib/view-presets";
import type { KindViewProps } from "../registry";
import type { DisplayMode, SectionAxis } from "./viewport/scene";
import { CadViewport, type MeasurePoints, type ViewportHandle } from "./viewport/viewport";

/*
 * A CAD model's Model view (contracts: CAD and PCB designers; Paper mock "Model"): Components at
 * the left, the 3D canvas with its view controls, the inspector at the right, Checks and a status
 * line under the canvas. model.js and params.json build through the design's runner; editing a
 * dimension rebuilds at once and saves params.json when the edits settle. Beside a chat (narrow),
 * or in any pane under 860px, both panels fold behind buttons at the canvas's top corners.
 */

const DISPLAY_MODES: { id: DisplayMode; label: string }[] = [
  { id: "shaded-edges", label: "Shaded with edges" },
  { id: "shaded", label: "Shaded" },
  { id: "wireframe", label: "Wireframe" },
];

type Build = { status: "loading" } | { status: "done"; result: CadResult } | { status: "failed"; message: string };

const NO_OFFSETS: Record<string, Vec3> = {};
const NO_PARTS: CadPart[] = [];
const NO_CHECKS: Check[] = [];

/**
 * The seam's view props, and one this view would like from it (proposed to the lead): a way to
 * open the Code view on a file and line, for the build error's Open in Code. Without it the
 * button isn't there (the header's view switch still has Code).
 */
export type CadModelViewProps = KindViewProps & { onOpenCode?(at?: { file: string; line?: number }): void };

export function CadModelView(props: CadModelViewProps) {
  // Open Code goes through the seam's view switch when there is one (KindView), else the caller's.
  const openView = props.openView;
  const onOpenCode = props.onOpenCode ?? (openView ? (at?: { file: string; line?: number }) => openView("code", at) : undefined);
  // A different design starts fresh: its own camera, selection and unsaved edits.
  return <ModelView key={props.design.nodeId} {...props} onOpenCode={onOpenCode} />;
}

/** Folded panels float under the canvas's top row, clear of the buttons that fold them. */
const FLOATING_LEFT = "absolute top-13 bottom-2 left-2 z-20 rounded-lg border shadow-popover";
const FLOATING_RIGHT = "absolute top-13 right-2 bottom-2 z-20 rounded-lg border shadow-popover";

/** Under this width the panels fold, as beside a chat: the canvas needs the room. */
const FOLD_WIDTH = 860;

function ModelView({ design, runner, write, canEdit, narrow: besideChat, onOpenCode }: CadModelViewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => setWidth(root.clientWidth));
    observer.observe(root);
    setWidth(root.clientWidth);
    return () => observer.disconnect();
  }, []);
  const narrow = besideChat || (width > 0 && width < FOLD_WIDTH);
  const modelText = design.files["model.js"]?.text ?? "";
  const fileParams = design.files["params.json"]?.text ?? "";
  const [localParams, setLocalParams] = useState<string | null>(null);
  const paramsText = localParams ?? fileParams;

  // ── Building ────────────────────────────────────────────────────────────────────────────────
  const [build, setBuild] = useState<Build>({ status: "loading" });
  const [shown, setShown] = useState<Extract<CadResult, { ok: true }> | null>(null);
  const [building, setBuilding] = useState(false);
  // One run at a time, the newest waiting (made in an effect, so React's development remount gets a live one).
  const runs = useRef<LatestRun<{ files: Record<string, string> }, CadResult> | null>(null);
  useEffect(() => {
    const latest = new LatestRun<{ files: Record<string, string> }, CadResult>(
      (input) => runner.run<CadResult>("evaluate", input),
      (outcome) => {
        if (outcome.ok) {
          setBuild({ status: "done", result: outcome.value });
          if (outcome.value.ok) setShown(outcome.value);
        } else {
          setBuild({ status: "failed", message: outcome.error instanceof Error ? outcome.error.message : "The model couldn't be built." });
        }
      },
      setBuilding,
    );
    runs.current = latest;
    return () => {
      latest.dispose();
      runs.current = null;
    };
  }, [runner]);
  const empty = !modelText.trim();
  useEffect(() => {
    if (empty) return;
    runs.current?.request({ files: { "model.js": modelText, "params.json": paramsText } });
  }, [runner, modelText, paramsText, empty]);

  // ── Saving params.json ──────────────────────────────────────────────────────────────────────
  const writeRef = useRef(write);
  writeRef.current = write;
  const [saveError, setSaveError] = useState<string | null>(null);
  const writer = useMemo(
    () =>
      new ParamsWriter(
        (text) => writeRef.current("params.json", text).then(() => setSaveError(null)),
        undefined,
        undefined,
        (error) => setSaveError(error instanceof Error ? error.message : "params.json wasn't saved."),
      ),
    [],
  );
  useEffect(() => () => void writer.flush(), [writer]);
  // Once the file has the edits (or someone else changed it with nothing of ours waiting), the file leads again.
  const seenFile = useRef(fileParams);
  useEffect(() => {
    if (seenFile.current === fileParams) return;
    seenFile.current = fileParams;
    if (writer.pending === null) setLocalParams(null);
  }, [fileParams, writer]);

  const params = useMemo(() => readParams(paramsText), [paramsText]);
  const values = useMemo(() => Object.fromEntries(Object.entries(params).map(([name, spec]) => [name, spec.value])), [params]);
  const onParam = useCallback(
    (name: string, value: ParamValue) => {
      const next = applyParamEdit(paramsText, name, value);
      setLocalParams(next);
      writer.edit(next);
    },
    [paramsText, writer],
  );

  // ── What's shown ────────────────────────────────────────────────────────────────────────────
  // An emptied model.js clears the canvas; a failed build keeps the last model that built.
  const parts = (!empty && shown?.parts) || NO_PARTS;
  const names = useMemo(() => parts.map((part) => part.name), [parts]);
  const colors = useMemo(() => new Map(parts.map((part) => [part.name, part.color])), [parts]);
  const boxes = useMemo(() => parts.map((part) => ({ name: part.name, box: meshBox(part.mesh) })), [parts]);
  const modelBox = useMemo(() => unionBox(boxes.map((entry) => entry.box)), [boxes]);
  const checks = build.status === "done" && build.result.ok ? build.result.checks : (shown?.checks ?? NO_CHECKS);
  const openParts = useMemo(() => new Set(checks.filter((check) => check.id.startsWith("watertight:") && check.at?.part).map((check) => check.at!.part!)), [checks]);

  const [selected, setSelected] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  // Parts that went away leave the selection and the hidden list.
  useEffect(() => {
    setSelected((current) => (current.every((name) => names.includes(name)) ? current : current.filter((name) => names.includes(name))));
    setHidden((current) => (current.every((name) => names.includes(name)) ? current : current.filter((name) => names.includes(name))));
  }, [names]);

  const [display, setDisplay] = useState<DisplayMode>("shaded-edges");
  const [preset, setPreset] = useState<ViewPreset | null>("isometric");
  const [section, setSection] = useState<{ axis: SectionAxis; position: number } | null>(null);
  const [exploded, setExploded] = useState(false);
  const offsets = useMemo(() => (exploded ? explodedOffsets(boxes) : NO_OFFSETS), [exploded, boxes]);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<MeasurePoints>({ a: null, b: null });
  const [checksOpen, setChecksOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const viewport = useRef<ViewportHandle | null>(null);

  // A rebuild or a move of the parts leaves old measurements behind.
  useEffect(() => setMeasure({ a: null, b: null }), [parts, exploded]);

  const select = useCallback((next: string[], additive: boolean) => {
    setSelected((current) => {
      if (!additive) return next;
      const all = next.every((name) => current.includes(name));
      return all ? current.filter((name) => !next.includes(name)) : [...current, ...next.filter((name) => !current.includes(name))];
    });
  }, []);

  // ── Material ────────────────────────────────────────────────────────────────────────────────
  const [manifestOverride, setManifestOverride] = useState<MaterialChoice | null>(null);
  // What we just chose shows until design.json itself changes (another file's save leaves it be).
  const manifestSource = design.files["design.json"]?.text ?? design.manifest;
  useEffect(() => setManifestOverride(null), [manifestSource]);
  const manifest: MaterialChoice = manifestOverride ?? (design.manifest as MaterialChoice);
  const volumes = useMemo(() => partVolumes(parts), [parts]);
  const material = selectionMaterial(manifest, selected);
  const mass = parts.length ? estimatedMass(manifest, volumes, selected) : null;
  const onMaterial = (id: MaterialId) => {
    const next = withMaterial(readManifest(design.files["design.json"]?.text, manifest), selected, id);
    setManifestOverride(next);
    write("design.json", manifestText(next)).catch((error: unknown) => {
      setManifestOverride(null);
      setSaveError(error instanceof Error ? error.message : "design.json wasn't saved.");
    });
  };

  const locate = (check: Check) => {
    const part = check.at?.part;
    if (part && names.includes(part)) {
      setSelected([part]);
      setHidden((current) => current.filter((name) => name !== part));
    }
    viewport.current?.locate({ point: check.at?.point, parts: part ? [part] : undefined });
  };

  const error = build.status === "failed" ? { message: build.message } : build.status === "done" && !build.result.ok ? build.result.error : null;
  const isEmpty = empty || (build.status === "done" && build.result.ok && parts.every((part) => part.mesh.indices.length === 0));
  const loading = !empty && !shown && !error && build.status === "loading";

  const panelLeft = (
    <ComponentsPanel
      names={names}
      colors={colors}
      selected={selected}
      hidden={hidden}
      onSelect={select}
      onToggleHidden={(list, hide) => setHidden((current) => (hide ? [...new Set([...current, ...list])] : current.filter((name) => !list.includes(name))))}
      className={narrow ? FLOATING_LEFT : undefined}
    />
  );
  const panelRight = (
    <CadInspector
      designName={design.name}
      parts={names}
      selected={selected}
      openParts={openParts}
      params={params}
      values={values}
      onParam={onParam}
      material={material}
      colors={colors}
      onMaterial={onMaterial}
      massGrams={mass}
      section={section}
      sectionRange={modelBox}
      onSection={setSection}
      exploded={exploded}
      canExplode={parts.length > 1}
      onExploded={setExploded}
      canEdit={canEdit}
      className={narrow ? FLOATING_RIGHT : undefined}
    />
  );

  return (
    <div ref={rootRef} className="flex h-full min-h-0 w-full min-w-0 flex-1 bg-background text-foreground" data-cad-view data-narrow={narrow || undefined}>
      {!narrow ? panelLeft : null}
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="relative flex min-h-0 flex-1 flex-col bg-muted dark:bg-sidebar">
          <CadViewport
            handle={viewport}
            parts={parts}
            fitKey={design.nodeId}
            selected={selected}
            hidden={hidden}
            display={display}
            section={section}
            offsets={offsets}
            measuring={measuring}
            measure={measure}
            dimmed={Boolean(error) && Boolean(shown)}
            onPick={(part, additive) => {
              if (part) select([part], additive);
              else if (!additive) setSelected([]);
            }}
            onMeasurePoint={(point) => setMeasure((current) => (!current.a || current.b ? { a: point, b: null } : { a: current.a, b: point }))}
            onViewChange={setPreset}
            onEscape={() => {
              if (measuring) {
                setMeasuring(false);
                setMeasure({ a: null, b: null });
              } else setSelected([]);
            }}
          />

          {/* The canvas's top row: panels (narrow), the view, the display; Measure and Fit at the right. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1.5 p-3">
            {narrow ? <PanelToggle side="left" open={leftOpen} onClick={() => setLeftOpen((open) => !open)} /> : null}
            <Select
              value={preset ?? ""}
              onValueChange={(next) => {
                if (!next) return;
                setPreset(next as ViewPreset);
                viewport.current?.setView(next as ViewPreset);
              }}
            >
              <SelectTrigger className="pointer-events-auto w-[124px]" aria-label="View">
                <SelectValue>{preset ? PRESET_LABELS[preset] : "Custom view"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {VIEW_PRESETS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={display} onValueChange={(next) => next && setDisplay(next as DisplayMode)}>
              <SelectTrigger className="pointer-events-auto border-transparent bg-transparent text-muted-foreground hover:text-foreground" aria-label="Display">
                <SelectValue>{DISPLAY_MODES.find((mode) => mode.id === display)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DISPLAY_MODES.map((mode) => (
                  <SelectItem key={mode.id} value={mode.id}>
                    {mode.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="flex-1" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Measure"
                    aria-pressed={measuring}
                    disabled={!parts.length}
                    className="pointer-events-auto aria-pressed:border-(--cad-select) aria-pressed:bg-tint aria-pressed:text-tint-foreground [--cad-select:var(--primary)] dark:[--cad-select:var(--link)]"
                    onClick={() => {
                      setMeasuring((on) => !on);
                      setMeasure({ a: null, b: null });
                    }}
                  />
                }
              >
                <HugeiconsIcon icon={RulerIcon} strokeWidth={1.5} />
              </TooltipTrigger>
              <TooltipContent>{measuring ? "Stop measuring (Esc)" : "Measure: click two points"}</TooltipContent>
            </Tooltip>
            {narrow ? (
              <Tooltip>
                <TooltipTrigger render={<Button variant="outline" size="icon" aria-label="Fit" className="pointer-events-auto" disabled={!parts.length} onClick={() => viewport.current?.fit()} />}>
                  <HugeiconsIcon icon={FitToScreenIcon} strokeWidth={1.5} />
                </TooltipTrigger>
                <TooltipContent>Fit</TooltipContent>
              </Tooltip>
            ) : (
              <Button variant="outline" className="pointer-events-auto" disabled={!parts.length} onClick={() => viewport.current?.fit()}>
                Fit
              </Button>
            )}
            {narrow ? <PanelToggle side="right" open={rightOpen} onClick={() => setRightOpen((open) => !open)} /> : null}
          </div>

          {loading ? (
            <CanvasNote>
              <Spinner variant="current" className="text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Building the model</span>
            </CanvasNote>
          ) : null}
          {isEmpty && !error ? (
            <CanvasNote>
              <HugeiconsIcon icon={CubeIcon} strokeWidth={1.5} aria-hidden className="size-8 text-muted-foreground" />
              <span className="text-sm font-semibold text-foreground">Nothing to show yet</span>
              <span className="max-w-[300px] text-center text-xs text-muted-foreground">model.js doesn't make a solid yet. Ask an agent to model something, or write it yourself.</span>
              {onOpenCode ? (
                <Button variant="secondary" size="sm" className="mt-1" onClick={() => onOpenCode({ file: "model.js" })}>
                  <HugeiconsIcon icon={SourceCodeIcon} strokeWidth={1.75} data-icon="inline-start" />
                  Open model.js
                </Button>
              ) : null}
            </CanvasNote>
          ) : null}
          {error && !empty ? <BuildErrorCard error={error} floating={Boolean(shown)} onOpenCode={onOpenCode} /> : null}

          {narrow && leftOpen ? panelLeft : null}
          {narrow && rightOpen ? panelRight : null}
        </div>

        {shown ? <ChecksStrip checks={checks} open={checksOpen} onOpenChange={setChecksOpen} onLocate={locate} narrow={narrow} /> : null}

        <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-border px-3 text-xs text-muted-foreground">
          <span className="truncate tabular-nums">{statusLine(selected, names.length, openParts)}</span>
          {building && shown ? (
            <span className="flex items-center gap-1.5">
              <Spinner variant="current" className="size-3.5" />
              Building
            </span>
          ) : null}
          {saveError ? <span className="truncate text-destructive">{saveError}</span> : null}
          <span className="flex-1" />
          {measuring ? <span className="shrink-0">{measure.a && !measure.b ? "Click a second point" : measure.b ? "Click to measure again" : "Click a point to measure from"}</span> : null}
          <span className="shrink-0">Units: mm</span>
        </footer>
      </div>
      {!narrow ? panelRight : null}
    </div>
  );
}

function statusLine(selected: readonly string[], total: number, open: ReadonlySet<string>): string {
  if (!total) return "No bodies";
  if (!selected.length) return total === 1 ? "1 body" : `${total} bodies`;
  const solid = selected.every((name) => !open.has(name)) ? "3D solid" : "Open mesh";
  return `${selected.length === 1 ? "1 body" : `${selected.length} bodies`} selected · ${solid}`;
}

function PanelToggle({ side, open, onClick }: { side: "left" | "right"; open: boolean; onClick(): void }) {
  const label = side === "left" ? "Components" : "Inspector";
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="icon" aria-label={label} aria-pressed={open} className="pointer-events-auto aria-pressed:bg-accent" onClick={onClick} />}>
        <HugeiconsIcon icon={side === "left" ? PanelLeftIcon : PanelRightIcon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent>{open ? `Hide ${label.toLowerCase()}` : label}</TooltipContent>
    </Tooltip>
  );
}

function CanvasNote({ children }: { children: React.ReactNode }) {
  return <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 [&_button]:pointer-events-auto">{children}</div>;
}

function BuildErrorCard({
  error,
  floating,
  onOpenCode,
}: {
  error: { message: string; file?: string; line?: number; column?: number };
  floating: boolean;
  onOpenCode?: (at?: { file: string; line?: number }) => void;
}) {
  const where = error.file ? `${error.file}${error.line ? `, line ${error.line}` : ""}` : null;
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 flex justify-center p-4", floating ? "top-12" : "inset-y-0 items-center")}>
      <div role="alert" className="pointer-events-auto flex w-full max-w-[420px] flex-col gap-2 rounded-lg border border-border bg-popover p-3.5 text-popover-foreground shadow-popover">
        <div className="flex items-center gap-2">
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-destructive" />
          <span className="text-sm font-semibold">{floating ? "The last change didn't build" : "The model didn't build"}</span>
        </div>
        <p className="text-sm break-words text-foreground">{error.message}</p>
        <div className="flex items-center gap-2">
          {where ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">{where}</span> : <span className="flex-1" />}
          {onOpenCode && error.file ? (
            <Button variant="secondary" size="sm" onClick={() => onOpenCode({ file: error.file!, line: error.line })}>
              <HugeiconsIcon icon={SourceCodeIcon} strokeWidth={1.75} data-icon="inline-start" />
              Open in Code
            </Button>
          ) : null}
        </div>
        {floating ? <p className="text-xs text-muted-foreground">Showing the last model that built.</p> : null}
      </div>
    </div>
  );
}
