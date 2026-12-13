import { useMemo, useRef, useState, type ReactNode } from "react";
import { parseManifest } from "@otterflo/design";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Slider } from "@otterflo/ui/components/slider";
import { CubeIcon, ThreeDViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { HomeGalleryProviders } from "@/features/files/home/dev-gallery";
import { AskButton } from "@/features/files/editor/ask-about-file";
import { BreadcrumbView } from "@/features/files/editor/file-bar";
import { FileMenuView, fileMenuGroups } from "@/features/files/editor/file-menu";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { DesignCard, KindTabs, NewDesignSplit } from "../designs/designs-page";
import type { DesignsFilter } from "../designs/kind-filter";
import type { DesignEntry } from "../designs/list";
import { KindChoice, KindStarter } from "../new-design/new-design-dialog";
import type { DesignKindRef } from "./design-kind";
import { drawPlate, PreviewSurfaces } from "./dev-previews";
import type { KindFilesState, KindSaveState } from "./kind-files";
import { KindMark } from "./kind-icon";
import { KindViewFrame } from "./kind-view";
import { drawPreview, PREVIEW_HEIGHT, PREVIEW_WIDTH, previewKey, type PreviewState } from "./preview-refresh";
import type { DesignKind, KindDesign, KindViewProps } from "./registry";
import { fakeRunner } from "./runner";
import { usePreviewRefresher } from "./use-preview-refresh";

/*
 * Development only (`/dev/design-kinds`, router.tsx's devRoutes): KindView with a made-up kind,
 * light and dark, wide and beside a chat (500), its Code view with a build error, a kind this
 * build doesn't know, a conflict; then the Designs list's kind tabs and cards and New design's
 * kind choice; then preview.png on the cards and its refresh (`?part=previews`). No backend: the
 * runner is in the page and runs made-up ops, never a design's code.
 */

const at = "2026-12-13T09:00:00Z";
const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const folder = (id: string, name: string, parentId: string | null, rootId: string): TreeNode => ({ id, parentId, rootId, kind: "folder", name, path: "", updatedAt: at, updatedBy: by });
const HARDWARE: Pick<Team, "color" | "icon"> = { color: "orange", icon: "briefcase" };
const hardware = folder("r-hw", "Hardware", null, "r-hw");
const projects = folder("f-projects", "Projects", "r-hw", "r-hw");
const sensor = folder("f-sensor", "Field sensor v2", "f-projects", "r-hw");
const TRAIL = [hardware, projects, sensor];

const MODEL = `// Bracket: a plate with a hole, in millimeters.
export default function model({ cad, params }) {
  const plate = cad.box({ size: [params.width, params.depth, params.thickness] });
  const hole = cad.cylinder({ radius: params.hole / 2, height: params.thickness * 3 });
  return cad.subtract(plate, hole);
}
`;
const BROKEN = MODEL.replace("cad.box({ size: [params.width, params.depth, params.thickness] })", "cad.box({ width: params.width })");
const PARAMS = {
  width: { value: 48, min: 10, max: 120, step: 1, unit: "mm", label: "Width" },
  depth: { value: 28, min: 10, max: 120, step: 1, unit: "mm", label: "Depth" },
  thickness: { value: 6, min: 1, max: 20, step: 0.5, unit: "mm", label: "Thickness" },
  hole: { value: 8, min: 2, max: 20, step: 0.5, unit: "mm", label: "Hole" },
};

type Params = typeof PARAMS;

/** A made-up kind: the frame's guest, drawn with an isometric plate and its sliders. */
const GALLERY_KIND: DesignKind = {
  id: "cad",
  label: "CAD model",
  icon: CubeIcon,
  views: [{ id: "model", label: "Model", icon: ThreeDViewIcon }],
  sourceFiles: ["model.js", "params.json"],
  starter: (name) => ({ "model.js": `// ${name}\n`, "params.json": "{}\n" }),
  View: GalleryModelView,
  exportLabel: "Export",
  exportFormats: [
    { id: "stl", label: "STL" },
    { id: "3mf", label: "3MF" },
    { id: "glb", label: "GLB" },
  ],
  onExport: async () => undefined,
};

/** Its ops: evaluate finds the one mistake the gallery makes. */
const runner = fakeRunner({
  evaluate: (input) => {
    const text = (input as { files: Record<string, string> }).files["model.js"] ?? "";
    const line = text.split("\n").findIndex((each) => each.includes("cad.box({ width"));
    if (line === -1) return { ok: true, parts: [], checks: [], logs: [] };
    return { ok: false, error: { message: "cad.box takes size: [x, y, z]. It doesn't take width.", file: "model.js", line: line + 1, column: 30 }, logs: [] };
  },
});

function readParams(design: KindDesign): Params {
  try {
    return { ...PARAMS, ...(JSON.parse(design.files["params.json"]?.text ?? "{}") as Partial<Params>) };
  } catch {
    return PARAMS;
  }
}

/** An isometric plate with a hole, and the sliders that write params.json. */
function GalleryModelView({ design, write, canEdit, narrow }: KindViewProps) {
  const params = readParams(design);
  const set = (name: keyof Params, value: number) => void write("params.json", `${JSON.stringify({ ...params, [name]: { ...params[name], value } }, null, 2)}\n`);
  const w = params.width.value * 3;
  const d = params.depth.value * 3;
  const t = params.thickness.value * 3;
  const r = params.hole.value * 1.5;
  const cos = Math.cos(Math.PI / 6);
  const iso = (x: number, y: number, z: number) => `${(x - y) * cos},${(x + y) * 0.5 - z}`;
  return (
    <div className={cn("flex min-h-0 flex-1", narrow ? "flex-col" : "flex-row")}>
      <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-muted dark:bg-sidebar">
        <svg viewBox="-260 -140 520 300" className="h-full max-h-[420px] w-full" aria-label="The model">
          <polygon points={[iso(0, 0, t), iso(w, 0, t), iso(w, d, t), iso(0, d, t)].join(" ")} className="fill-background stroke-foreground/40" strokeWidth={1} />
          <polygon points={[iso(0, d, 0), iso(w, d, 0), iso(w, d, t), iso(0, d, t)].join(" ")} className="fill-border stroke-foreground/40" strokeWidth={1} />
          <polygon points={[iso(w, 0, 0), iso(w, d, 0), iso(w, d, t), iso(w, 0, t)].join(" ")} className="fill-accent stroke-foreground/40" strokeWidth={1} />
          <ellipse cx={(w / 2 - d / 2) * cos} cy={(w / 2 + d / 2) * 0.5 - t} rx={r * 1.2} ry={r * 0.7} className="fill-muted stroke-foreground/40" strokeWidth={1} />
        </svg>
      </div>
      <aside aria-label="Parameters" className={cn("flex shrink-0 flex-col gap-4 bg-background p-4", narrow ? "border-t border-border" : "w-64 border-l border-border")}>
        <h3 className="text-sm font-semibold">Parameters</h3>
        {(Object.keys(params) as (keyof Params)[]).map((name) => (
          <label key={name} className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between text-sm">
              {params[name].label}
              <span className="text-xs text-muted-foreground tabular-nums">
                {params[name].value} {params[name].unit}
              </span>
            </span>
            <Slider value={params[name].value} min={params[name].min} max={params[name].max} step={params[name].step} disabled={!canEdit} onValueChange={(value) => set(name, value as number)} getAriaLabel={() => params[name].label} />
          </label>
        ))}
      </aside>
    </div>
  );
}

/** One KindView, on made-up files kept in the page. */
function Sample({
  kind = GALLERY_KIND,
  kindName = "cad",
  view,
  model = MODEL,
  width,
  conflict = null,
  saveState = "saved",
  name = "Bracket",
}: {
  kind?: DesignKind | null;
  kindName?: string;
  view?: string;
  model?: string;
  width: number;
  conflict?: KindFilesState["conflict"];
  saveState?: KindSaveState;
  name?: string;
}) {
  const [files, setFiles] = useState<KindDesign["files"]>((): KindDesign["files"] =>
    kind
      ? {
          "design.json": { nodeId: "n-manifest", text: '{\n  "kind": "cad",\n  "units": "mm"\n}\n', version: 1 },
          "model.js": { nodeId: "n-model", text: model, version: 4 },
          "params.json": { nodeId: "n-params", text: `${JSON.stringify(PARAMS, null, 2)}\n`, version: 7 },
        }
      : {
          "design.json": { nodeId: "n-manifest", text: `{\n  "kind": "${kindName}",\n  "units": "mm",\n  "gauge": 16\n}\n`, version: 1 },
          "part.js": { nodeId: "n-part", text: "export default function part({ sheet }) {\n  return sheet.flange({ length: 40 });\n}\n", version: 2 },
        },
  );
  const design = useMemo<KindDesign>(() => ({ nodeId: `g-${name}-${width}-${view}`, path: "/Hardware/Projects/Field sensor v2/" + name, name, manifest: parseManifest(files["design.json"]?.text), files }), [files, name, width, view]);
  const change = (file: string, text: string) => setFiles((current) => ({ ...current, [file]: { ...(current[file] ?? { nodeId: null, version: 0 }), text } }));
  const common = fileMenuGroups({ write: true, file: false, move: true }, { "change-icon": noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop });
  return (
    // Its own scope, as the editor panel and Design's page give it: ⇧⌘M flips to Code and back.
    <ShortcutScope className="flex h-[560px] flex-col overflow-hidden rounded-[10px] border border-border bg-background" style={{ width }}>
      <KindViewFrame
        kind={kind}
        kindName={kindName}
        design={design}
        runner={runner}
        canEdit
        saveState={saveState}
        conflict={conflict}
        onShowTheirs={noop}
        onKeepMine={noop}
        onSet={change}
        write={async (file, text) => change(file, text)}
        onExport={kind ? async () => undefined : undefined}
        initialView={view}
        renderBar={(trailing) => (
          <BreadcrumbView
            chain={TRAIL}
            team={HARDWARE}
            name={name}
            folderIcon={(each) => (each.id === sensor.id ? <ProjectIcon size="xs" /> : null)}
            fileIcon={<KindMark kind={kind ? { id: "cad" } : { id: "unknown", name: kindName }} strokeWidth={1.75} className="size-3.5 shrink-0" />}
            className="pr-2 pl-4"
            trailing={trailing}
          />
        )}
        ask={<AskButton />}
        more={(extra) => <FileMenuView groups={[...extra, ...common]} />}
      />
    </ShortcutScope>
  );
}

const noop = () => {};

function Board({ theme, title, note, children }: { theme: "light" | "dark"; title: string; note: string; children: ReactNode }) {
  return (
    <section className={cn(theme, "flex flex-col gap-5 bg-background p-10 text-foreground")}>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      {children}
    </section>
  );
}

const entry = (id: string, stem: string, folderPath: string, minutes: number): DesignEntry => ({
  node: { id, parentId: null, rootId: "r-hw", kind: "folder", name: stem, path: `${folderPath}/${stem}`, updatedAt: new Date(Date.now() - minutes * 60_000).toISOString(), updatedBy: by } as TreeNode,
  stem,
  folderPath,
  updatedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
});
const CARDS: Array<[DesignEntry, DesignKindRef]> = [
  [entry("d-board", "Controller board", "/Hardware/Projects/Field sensor v2", 12), { id: "pcb" }],
  [entry("d-case", "Enclosure", "/Hardware/Projects/Field sensor v2", 60), { id: "cad" }],
  [entry("d-app", "Companion app", "/Hardware/Projects/Field sensor v2", 60 * 26), { id: "ui" }],
];

function ListStrip() {
  const [filter, setFilter] = useState<DesignsFilter>("all");
  const shown = CARDS.filter(([, kind]) => filter === "all" || kind.id === filter);
  return (
    <div className="flex max-w-[1100px] flex-col gap-6 rounded-[10px] border border-border bg-background p-6">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Designs</h3>
        <NewDesignSplit onNew={noop} />
      </div>
      <KindTabs filter={filter} counts={{ all: 12, ui: 5, pcb: 4, cad: 3 }} onPick={setFilter} />
      <ul className="grid grid-cols-3 gap-x-5 gap-y-6">
        {shown.map(([design, kind]) => (
          <li key={design.node.id}>
            <DesignCard design={design} kind={kind} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The plate's sizes in params.json's text, for the gallery's picture. */
function plateOf(text: string | undefined): { width: number; depth: number; thickness: number; hole: number } {
  let params = PARAMS;
  try {
    params = { ...PARAMS, ...(JSON.parse(text ?? "{}") as Partial<Params>) };
  } catch {
    // The last good sizes stay.
  }
  return { width: params.width.value, depth: params.depth.value, thickness: params.thickness.value, hole: params.hole.value };
}

/** The refresh's ops: evaluate as above, and preview drawing the plate from params.json as a real PNG (made up, in the page). */
const previewRunner = fakeRunner({
  evaluate: (input) => runner.run("evaluate", input),
  preview: async (input) => {
    const blob = await drawPlate(plateOf((input as { files: Record<string, string> }).files["params.json"]));
    return { png: new Uint8Array(await blob.arrayBuffer()), width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT };
  },
});

const REFRESH_NODES = { design: "g-refresh", manifest: "g-refresh-manifest", preview: "g-refresh-preview" };

/**
 * preview.png kept current: KindView with the real refresher (./preview-refresh.ts) over made-up
 * storage, and Designs' card reading the picture back. It is drawn about 3 seconds after the
 * design opens without one, and again after a change.
 */
function RefreshSample() {
  const [files, setFiles] = useState<KindDesign["files"]>(() => ({
    "design.json": { nodeId: "n-manifest", text: '{\n  "kind": "cad",\n  "units": "mm"\n}\n', version: 1 },
    "model.js": { nodeId: "n-model", text: MODEL, version: 4 },
    "params.json": { nodeId: "n-params", text: `${JSON.stringify(PARAMS, null, 2)}\n`, version: 7 },
  }));
  // Storage as far as the picture goes: preview.png's versions, and when a source last saved.
  const [store, setStore] = useState<{ version: number; at: string | null; changedAt: number }>(() => ({ version: 0, at: null, changedAt: Date.now() }));
  const blobs = useRef(new Map<number, Blob>());
  const versions = useRef(0);
  const design = useMemo<KindDesign>(() => ({ nodeId: REFRESH_NODES.design, path: "/Hardware/Projects/Field sensor v2/Bracket", name: "Bracket", manifest: parseManifest(files["design.json"]?.text), files }), [files]);
  const change = (file: string, text: string) => {
    setFiles((current) => ({ ...current, [file]: { ...(current[file] ?? { nodeId: null, version: 0 }), text } }));
    setStore((current) => ({ ...current, changedAt: Date.now() }));
  };
  const texts = useMemo(() => ({ "model.js": files["model.js"]?.text ?? "", "params.json": files["params.json"]?.text ?? "" }), [files]);
  const state = useMemo<PreviewState>(
    () => ({ canEdit: true, settled: true, files: texts, key: previewKey(texts), preview: store.version ? { version: store.version, updatedAt: store.at! } : null, sourcesChangedAt: store.changedAt }),
    [texts, store],
  );
  usePreviewRefresher(state, {
    draw: (input) => drawPreview(previewRunner, input),
    save: async (png) => {
      versions.current += 1;
      const version = versions.current;
      blobs.current.set(version, new Blob([png as BlobPart], { type: "image/png" }));
      setStore((current) => ({ ...current, version, at: new Date().toISOString() }));
      return version;
    },
    canWrite: () => true,
    log: (error) => console.warn("The gallery's picture failed:", error),
  });

  const storage = useMemo(
    () =>
      ({
        getText: async () => ({ text: '{ "kind": "cad", "units": "mm" }', mediaType: "application/json", version: 1, contentHash: null }),
        getContent: async (_nodeId: string, options?: { version?: number }) => {
          const blob = blobs.current.get(options?.version ?? versions.current);
          if (!blob) throw new Error("No such version");
          return { blob, mediaType: "image/png", version: options?.version ?? null, contentHash: null };
        },
      }) as unknown as StorageClient,
    [],
  );
  const tree = useMemo(() => {
    const node = (id: string, name: string, kind: "file" | "folder", version: number | null): TreeNode => ({ id, parentId: REFRESH_NODES.design, rootId: "r-hw", kind, name, path: "", version, size: 40_000, updatedAt: store.at ?? at, updatedBy: by });
    return loadTree(emptyTree, {
      full: true,
      cursor: String(store.version + 1),
      removed: [],
      nodes: [
        hardware,
        projects,
        sensor,
        { ...folder(REFRESH_NODES.design, "Bracket", sensor.id, "r-hw") },
        node(REFRESH_NODES.manifest, "design.json", "file", 1),
        ...(store.version ? [node(REFRESH_NODES.preview, "preview.png", "file", store.version)] : []),
      ],
    });
  }, [store.version, store.at]);
  const card: DesignEntry = { node: tree.nodes.get(REFRESH_NODES.design)!, stem: "Bracket", folderPath: "/Hardware/Projects/Field sensor v2", updatedAt: new Date(store.changedAt).toISOString() };
  const common = fileMenuGroups({ write: true, file: false, move: true }, { "change-icon": noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop });

  return (
    <div className="flex items-start gap-8">
      <ShortcutScope className="flex h-[480px] w-[780px] flex-col overflow-hidden rounded-[10px] border border-border bg-background">
        <KindViewFrame
          kind={GALLERY_KIND}
          kindName="cad"
          design={design}
          runner={previewRunner}
          canEdit
          saveState="saved"
          conflict={null}
          onShowTheirs={noop}
          onKeepMine={noop}
          onSet={change}
          write={async (file, text) => change(file, text)}
          onExport={async () => undefined}
          initialView="model"
          renderBar={(trailing) => (
            <BreadcrumbView
              chain={TRAIL}
              team={HARDWARE}
              name="Bracket"
              folderIcon={(each) => (each.id === sensor.id ? <ProjectIcon size="xs" /> : null)}
              fileIcon={<KindMark kind={{ id: "cad" }} strokeWidth={1.75} className="size-3.5 shrink-0" />}
              className="pr-2 pl-4"
              trailing={trailing}
            />
          )}
          ask={<AskButton />}
          more={(extra) => <FileMenuView groups={[...extra, ...common]} />}
        />
      </ShortcutScope>
      <div className="flex w-[280px] flex-col gap-3" data-preview-version={store.version}>
        <DesignCard design={card} kind={{ id: "cad" }} source={{ storage, workspaceId: "ws-gallery", state: tree }} />
        <p className="text-xs text-muted-foreground">
          {store.version ? `preview.png, version ${store.version}` : "No preview.png yet: it is drawn about 3 seconds after the design opens."}
        </p>
      </div>
    </div>
  );
}

function NewDesignStrip() {
  const [kind, setKind] = useState<"ui" | "cad" | "pcb">("pcb");
  return (
    <div className="flex w-[620px] flex-col gap-3 rounded-[10px] border border-border bg-background pt-3.5 pb-4">
      <div className="flex items-center gap-2 px-4">
        <span className="text-[15px] leading-[22px] font-semibold">New design</span>
        <span className="flex-1 text-xs text-muted-foreground">in Hardware / Projects / Field sensor v2</span>
        <KindChoice kind={kind} onPick={setKind} />
      </div>
      {kind === "ui" ? <p className="px-4 text-sm text-muted-foreground">(the templates, as before)</p> : <KindStarter kind={kind} />}
    </div>
  );
}

/** `?theme=light` or `dark` for one side; `?part=list` for the Designs list alone, `?part=previews` for the pictures. */
export function DesignKindsGallery() {
  const params = new URLSearchParams(globalThis.location?.search);
  const theme = params.get("theme");
  const themes: ("light" | "dark")[] = theme === "light" || theme === "dark" ? [theme] : ["light", "dark"];
  const part = params.get("part");
  return (
    <HomeGalleryProviders>
      <div className="min-h-svh bg-background">
        {themes.map((each) => (
          <div key={each} data-shot={`design-kinds-${each}`}>
            {part === null || part === "view" ? (
              <>
                <Board theme={each} title="A CAD model, wide" note="The bar every file has: Saved, Model | Code, Export (its formats), Ask, ···. Under it the kind's own View.">
                  <Sample width={1100} view="model" />
                </Board>
                <Board theme={each} title="Code, with a build error" note="Tabs for the kind's sources, the text editor, the errors under it with their line. Choosing one puts the cursor there.">
                  <Sample width={1100} view="code" model={BROKEN} saveState="saving" />
                </Board>
                <Board theme={each} title="Beside a chat (500)" note="Saved is a check, Export and the views their icons; the View gets narrow.">
                  <div className="flex gap-8">
                    <Sample width={500} view="model" />
                    <Sample width={500} view="code" model={BROKEN} />
                  </div>
                </Board>
              </>
            ) : null}
            {part === null || part === "states" ? (
              <Board theme={each} title="A kind this build doesn't know, and a conflict" note="An unknown kind opens on its files with a line saying so; someone else's save waits for Show theirs or Keep mine.">
                <div className="flex gap-8">
                  <Sample width={620} kind={null} kindName="sheet-metal" name="Mounting tab" />
                  <Sample width={620} view="code" saveState="unsaved" conflict={{ name: "model.js", by: { name: "Sam Taylor", agent: { id: "claude-code", name: "Claude Code" }, device: null } }} />
                </div>
              </Board>
            ) : null}
            {part === null || part === "list" ? (
              <Board theme={each} title="Designs: kind tabs, kind labels, New design's menu" note="All, UI & graphics, PCB, CAD with counts; a CAD or PCB card without preview.png shows its mark.">
                <ListStrip />
                <NewDesignStrip />
              </Board>
            ) : null}
            {part === null || part === "previews" ? (
              <>
                <Board theme={each} title="Previews: preview.png on the cards" note="Designs, Files Home and Search show a CAD model's or circuit board's picture contained on their gray plate; the kind's mark while it loads and until it has one.">
                  <PreviewSurfaces />
                </Board>
                <Board theme={each} title="Refreshing preview.png" note="Someone who can edit has it open: about 3 seconds after a change is saved, the kind's preview op draws it in the sandbox (here, in the page) and it is saved; the card follows. Move a slider.">
                  <RefreshSample />
                </Board>
              </>
            ) : null}
          </div>
        ))}
      </div>
    </HomeGalleryProviders>
  );
}
