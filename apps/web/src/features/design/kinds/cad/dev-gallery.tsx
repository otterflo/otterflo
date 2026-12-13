import { SAMPLES } from "@otterflo/cad/samples";
import { starterFiles } from "@otterflo/cad/starter";
import type { DesignManifest } from "@otterflo/design";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { CubeIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BoardPair, Caption, Specimen } from "@/routes/dev/gallery-kit";
import { KindViewFrame } from "../kind-view";
import { designKind, type KindDesign, type KindRunner } from "../registry";
import { inProcessRunner, pendingRunner } from "./dev-runner";
import { downloadFile, exportCad } from "./export";
import { CadModelView } from "./model-view";
import "./register";

/*
 * Development only (`/dev/cad`, registered only in dev builds): the CAD Model view on our own
 * sample models, built by the CAD runtime in-process: the starter enclosure, a shelf bracket, a
 * knob whose thin skirt the checks flag, a model with a mistake, an empty model and the first
 * build, read only, and inside the seam's KindView frame (its bar: Model | Code and the Export
 * menu). Light and dark, full width and the 500px panel beside a chat. Edits and exports land in
 * the page's memory. `?section=<id>` shows one section (for screenshots); otherwise sections
 * mount as they scroll into view, to stay under the browser's limit of 3D canvases.
 */

type GalleryFiles = Record<string, { text: string; version: number }>;

function useGalleryDesign(name: string, initial: Record<string, string>) {
  const [files, setFiles] = useState<GalleryFiles>(() =>
    Object.fromEntries(Object.entries(initial).map(([file, text]) => [file, { text, version: 1 }])),
  );
  const [exports, setExports] = useState<{ file: string; bytes: number }[]>([]);
  const write = useCallback(async (file: string, data: string | Uint8Array) => {
    // A save takes a moment, as through storage.
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (typeof data !== "string") {
      setExports((current) => [...current.filter((entry) => entry.file !== file), { file, bytes: data.byteLength }]);
      return;
    }
    setFiles((current) => ({ ...current, [file]: { text: data, version: (current[file]?.version ?? 0) + 1 } }));
  }, []);
  const design = useMemo<KindDesign>(() => {
    let manifest = { kind: "cad", units: "mm" } as unknown as DesignManifest;
    try {
      manifest = JSON.parse(files["design.json"]?.text ?? "{}") as DesignManifest;
    } catch {
      // Keep the default.
    }
    return {
      nodeId: `gallery-${name}`,
      path: `/Acme/Hardware/${name}`,
      name,
      manifest,
      files: Object.fromEntries(Object.entries(files).map(([file, entry]) => [file, { nodeId: `${name}:${file}`, text: entry.text, version: entry.version }])),
    };
  }, [files, name]);
  return { design, write, exports };
}

function ModelSpecimen({
  name,
  files,
  runner,
  narrow = false,
  height = 720,
  canEdit = true,
}: {
  name: string;
  files: Record<string, string>;
  runner?: KindRunner;
  narrow?: boolean;
  height?: number;
  canEdit?: boolean;
}) {
  const { design, write } = useGalleryDesign(name, files);
  const usedRunner = useMemo(() => runner ?? inProcessRunner(), [runner]);
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <ShortcutScope className="overflow-hidden rounded-lg border border-border" style={{ height, width: narrow ? 500 : "100%" }}>
        <CadModelView
          design={design}
          view="model"
          runner={usedRunner}
          write={(file, text) => write(file, text)}
          canEdit={canEdit}
          narrow={narrow}
          onOpenCode={(at) => setOpened(at ? `${at.file}${at.line ? `:${at.line}` : ""}` : "code")}
        />
      </ShortcutScope>
      {opened ? <Caption>Open in Code asked for {opened}</Caption> : null}
    </div>
  );
}

/** The CAD kind as the seam opens it: KindView's frame with its bar (Model | Code, Export as a menu). */
function FrameSpecimen({ name, files, width }: { name: string; files: Record<string, string>; width?: number }) {
  const { design, write, exports } = useGalleryDesign(name, files);
  const runner = useMemo(() => inProcessRunner(), []);
  const kind = designKind("cad");
  return (
    <div className="flex flex-col gap-2">
      <ShortcutScope className="flex h-[720px] flex-col overflow-hidden rounded-[10px] border border-border bg-background" style={{ width: width ?? "100%" }}>
        <KindViewFrame
          kind={kind}
          kindName="cad"
          design={design}
          runner={runner}
          canEdit
          saveState="saved"
          conflict={null}
          onShowTheirs={() => undefined}
          onKeepMine={() => undefined}
          onSet={(file, text) => void write(file, text)}
          write={(file, text) => write(file, text)}
          onExport={async (format) => {
            await exportCad({ design, runner, format, writeFile: write, download: downloadFile });
          }}
          renderBar={(trailing) => (
            <div className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-4">
              <HugeiconsIcon icon={CubeIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-file-design" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              {trailing}
            </div>
          )}
          ask={null}
          more={() => null}
        />
      </ShortcutScope>
      {exports.length ? (
        <Caption>
          Written: {exports.map((entry) => `${entry.file} (${(entry.bytes / 1024).toFixed(1)} KB)`).join(", ")}
        </Caption>
      ) : null}
    </div>
  );
}

const starter = starterFiles("Sensor enclosure");
const sample = (id: string) => SAMPLES.find((entry) => entry.id === id)!;
const EMPTY = { "design.json": '{\n  "kind": "cad",\n  "units": "mm"\n}\n', "model.js": "", "params.json": "{}\n" };

function StarterBoard() {
  return (
    <Specimen label="The starter: an enclosure and its lid in one assembly. Click a body to select it; drag a dimension's name to scrub it">
      <ModelSpecimen name="Sensor enclosure" files={starter} />
    </Specimen>
  );
}

function BracketBoard() {
  const bracket = sample("bracket");
  return (
    <Specimen label="A one-part model: the shelf bracket">
      <ModelSpecimen name={bracket.name} files={bracket.files} />
    </Specimen>
  );
}

function KnobBoard() {
  const knob = sample("knob");
  return (
    <Specimen label="Checks: the knob's thin skirt warns; Locate frames each spot">
      <ModelSpecimen name={knob.name} files={knob.files} />
    </Specimen>
  );
}

function BrokenBoard() {
  const broken = sample("broken");
  return (
    <Specimen label="A model with a mistake: the message, where it is, and Open in Code">
      <ModelSpecimen name={broken.name} files={broken.files} height={420} />
    </Specimen>
  );
}

function NarrowBoard() {
  return (
    <Specimen label="Beside a chat (500px): Components and the inspector fold behind the corner buttons">
      <ModelSpecimen name="Sensor enclosure" files={starter} narrow height={600} />
    </Specimen>
  );
}

function FrameBoard() {
  return (
    <Specimen label="Inside the seam's KindView: the bar's Model | Code (⇧⌘M) and Export's menu of STL, 3MF and GLB, which writes exports/ and downloads">
      <FrameSpecimen name="Sensor enclosure" files={starter} />
    </Specimen>
  );
}

function ReadOnlyBoard() {
  return (
    <Specimen label="Read only: the values, with the fields off">
      <ModelSpecimen name="Sensor enclosure" files={starter} canEdit={false} height={600} />
    </Specimen>
  );
}

function StatesBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="An empty model.js (in a pane under 860px the panels fold too)">
        <ModelSpecimen name="New model" files={EMPTY} height={320} />
      </Specimen>
      <Specimen label="The first build, still running">
        <ModelSpecimen name="Sensor enclosure" files={starter} runner={pendingRunner} height={320} />
      </Specimen>
    </div>
  );
}

const SECTIONS = [
  { id: "starter", title: "The starter enclosure", board: StarterBoard, stacked: true, height: 1500 },
  { id: "bracket", title: "A shelf bracket", board: BracketBoard, stacked: true, height: 1450 },
  { id: "checks", title: "Checks", board: KnobBoard, stacked: true, height: 1450 },
  { id: "broken", title: "A build error", board: BrokenBoard, stacked: true, height: 1000 },
  { id: "narrow", title: "Narrow, beside a chat", board: NarrowBoard, stacked: false, height: 700 },
  { id: "states", title: "Empty and building", board: StatesBoard, stacked: false, height: 800 },
  { id: "read-only", title: "Read only", board: ReadOnlyBoard, stacked: true, height: 1300 },
  { id: "frame", title: "In the design's frame", board: FrameBoard, stacked: true, height: 1600 },
] as const;

/** Mounts its children only while near the screen, so the page never holds too many 3D canvases. */
function NearScreen({ height, children }: { height: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setNear(Boolean(entry?.isIntersecting)), { rootMargin: "400px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} style={{ minHeight: near ? undefined : height }}>
      {near ? children : null}
    </div>
  );
}

export function CadGallery() {
  const only = new URLSearchParams(globalThis.location?.search).get("section");
  const sections = SECTIONS.filter((section) => !only || section.id === only);
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-10">
        <h1 className="text-lg font-semibold">CAD models: the Model view</h1>
        {sections.map((section, index) => (
          <div key={section.id} data-shot={section.id}>
            <NearScreen height={section.height}>
              <BoardPair id={section.id} number={String(index + 1).padStart(2, "0")} title={section.title} board={section.board} stacked={section.stacked} />
            </NearScreen>
          </div>
        ))}
      </div>
    </div>
  );
}
