import type { ReactNode } from "react";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { CardPreview } from "@/features/files/home/home-previews";
import type { HomeCard } from "@/features/files/home/group";
import { TileSample } from "../designs/dev-wall";
import type { DesignEntry } from "../designs/list";
import type { DesignKindRef } from "./design-kind";
import { KindDesignPreview } from "./kind-preview";
import type { PictureSource } from "./preview-picture";
import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from "./preview-refresh";

/*
 * Development only (`/dev/design-kinds?part=previews`): CAD models' and circuit boards' preview.png
 * on the wall's tiles, Files Home's tiles and Search's preview pane, and the mark for one that has
 * none yet. The pictures are real PNGs drawn on a canvas here, 640 × 400 on a transparent ground,
 * as the kinds' runtimes draw theirs; storage and the tree are made up.
 */

type Point = [number, number];

const INK = "rgba(42, 47, 58, 0.62)";
const COS = Math.cos(Math.PI / 6);
/** The isometric view from the front right, above (docs/design.md, "CAD models"): Z up. */
const iso = (x: number, y: number, z: number): Point => [(x - y) * COS, (x + y) * 0.5 - z];

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement("canvas");
  element.width = PREVIEW_WIDTH;
  element.height = PREVIEW_HEIGHT;
  return [element, element.getContext("2d")!];
}

function pngOf(element: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => element.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The canvas made no PNG."))), "image/png"));
}

/** Maps drawing points into the picture: centered, with an 8% margin. */
function fit(points: readonly Point[]): (point: Point) => Point {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((PREVIEW_WIDTH * 0.84) / (maxX - minX), (PREVIEW_HEIGHT * 0.84) / (maxY - minY));
  const left = (PREVIEW_WIDTH - (maxX - minX) * scale) / 2 - minX * scale;
  const top = (PREVIEW_HEIGHT - (maxY - minY) * scale) / 2 - minY * scale;
  return ([x, y]) => [left + x * scale, top + y * scale];
}

function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[], fill: string): void {
  ctx.beginPath();
  points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** A box's three faces that show: the top, the right (+x) and the front (+y). */
function box(ctx: CanvasRenderingContext2D, at: (point: Point) => Point, [x, y, z]: number[], [w, d, h]: number[], [top, right, front]: string[]): void {
  const p = (px: number, py: number, pz: number) => at(iso(px, py, pz));
  polygon(ctx, [p(x, y + d, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x, y + d, z + h)], front!);
  polygon(ctx, [p(x + w, y, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x + w, y, z + h)], right!);
  polygon(ctx, [p(x, y, z + h), p(x + w, y, z + h), p(x + w, y + d, z + h), p(x, y + d, z + h)], top!);
}

const SLATE = ["#B6C0CE", "#8C9BB0", "#74839A"];
const SAND = ["#E0C8A6", "#C9A57F", "#AD8963"];

/** A plate with a hole through it, in millimeters: the gallery's bracket. */
export function drawPlate({ width, depth, thickness, hole }: { width: number; depth: number; thickness: number; hole: number }): Promise<Blob> {
  const [element, ctx] = canvas();
  const corners = [0, width].flatMap((x) => [0, depth].flatMap((y) => [0, thickness].map((z) => iso(x, y, z))));
  const at = fit(corners);
  box(ctx, at, [0, 0, 0], [width, depth, thickness], SLATE);
  // The hole: its far wall, and the ground showing through its bottom.
  const scale = at([1, 0])[0] - at([0, 0])[0];
  const [cx, cy] = at(iso(width / 2, depth / 2, thickness));
  const rx = (hole / 2) * Math.SQRT2 * COS * scale;
  const ry = (hole / 2) * (Math.SQRT2 / 2) * scale;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#5D6B80";
  ctx.fill();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.ellipse(cx, cy + thickness * scale, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  return pngOf(element);
}

/** An enclosure and its lid, lifted off it: two parts, two colors, vent slots in the lid. */
export function drawEnclosure(): Promise<Blob> {
  const [element, ctx] = canvas();
  const [w, d] = [64, 42];
  const corners = [0, w].flatMap((x) => [0, d].flatMap((y) => [0, 40].map((z) => iso(x, y, z))));
  const at = fit(corners);
  box(ctx, at, [0, 0, 0], [w, d, 22], SAND);
  box(ctx, at, [0, 0, 32], [w, d, 6], SLATE);
  for (let index = 0; index < 5; index += 1) {
    const x = 14 + index * 8;
    polygon(ctx, [x, x + 3, x + 3, x].map((px, corner) => at(iso(px, corner < 2 ? 10 : 32, 38))) as Point[], "#5D6B80");
  }
  return pngOf(element);
}

/** A two-layer board from above: solder mask, copper pads and tracks, holes and silk (docs/design.md, "The PCB views"). */
export function drawBoard(): Promise<Blob> {
  const [element, ctx] = canvas();
  const [bw, bh] = [50, 30];
  const at = fit([
    [0, 0],
    [bw, bh],
  ]);
  const s = at([1, 0])[0] - at([0, 0])[0];
  const [ox, oy] = at([0, 0]);
  const X = (mm: number) => ox + mm * s;
  const Y = (mm: number) => oy + mm * s;
  ctx.beginPath();
  ctx.roundRect(X(0), Y(0), bw * s, bh * s, 2 * s);
  ctx.fillStyle = "#173B2F";
  ctx.fill();
  ctx.strokeStyle = "#E3D29A";
  ctx.lineWidth = 2;
  ctx.stroke();
  const track = (points: Point[]) => {
    ctx.beginPath();
    points.forEach(([x, y], index) => (index ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.strokeStyle = "#D29A5A";
    ctx.lineWidth = 0.5 * s;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  };
  track([[12.5, 9], [16, 9], [19, 12], [21.5, 12]]);
  track([[12.5, 21], [16, 21], [19, 18], [21.5, 18]]);
  track([[28.5, 12], [33, 12], [35, 10], [38, 10]]);
  track([[28.5, 18], [33, 18], [36, 21], [42, 21], [44, 19], [44, 15]]);
  const pad = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = "#E5C489";
    ctx.fillRect(X(x - w / 2), Y(y - h / 2), w * s, h * s);
  };
  // U1, SOIC-8, with its silk outline and pin-1 dot.
  for (let index = 0; index < 4; index += 1) {
    pad(21.5, 12 + index * 2, 1.6, 0.6);
    pad(28.5, 12 + index * 2, 1.6, 0.6);
  }
  ctx.strokeStyle = "#F1F1EC";
  ctx.lineWidth = Math.max(1.5, 0.15 * s);
  ctx.strokeRect(X(23), Y(10.6), 4 * s, 8.8 * s);
  ctx.beginPath();
  ctx.arc(X(23.8), Y(11.4), 0.3 * s, 0, Math.PI * 2);
  ctx.fillStyle = "#F1F1EC";
  ctx.fill();
  // R1, R2, an LED.
  for (const [x, y] of [
    [10.5, 9],
    [10.5, 21],
    [39.5, 10],
  ] as Point[]) {
    pad(x, y, 1, 1.3);
    pad(x + 2, y, 1, 1.3);
    ctx.strokeRect(X(x - 1), Y(y - 1.2), 4 * s, 2.4 * s);
  }
  // A 1 × 4 header (pin 1 square) and the mounting holes.
  for (let index = 0; index < 4; index += 1) {
    const [x, y] = [44, 6 + index * 2.54];
    ctx.fillStyle = "#E5C489";
    if (index === 0) ctx.fillRect(X(x - 0.85), Y(y - 0.85), 1.7 * s, 1.7 * s);
    else {
      ctx.beginPath();
      ctx.arc(X(x), Y(y), 0.85 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(X(x), Y(y), 0.45 * s, 0, Math.PI * 2);
    ctx.fillStyle = "#0E211A";
    ctx.fill();
  }
  for (const [x, y] of [
    [3.5, 3.5],
    [3.5, 26.5],
  ] as Point[]) {
    ctx.beginPath();
    ctx.arc(X(x), Y(y), 1.6 * s, 0, Math.PI * 2);
    ctx.fillStyle = "#C9A24B";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(X(x), Y(y), 1.1 * s, 0, Math.PI * 2);
    ctx.fillStyle = "#0E211A";
    ctx.fill();
  }
  return pngOf(element);
}

// The made-up workspace: Hardware / Projects / Field sensor v2, with five designs.

const AT = "2026-12-13T09:00:00Z";
const BY = { userId: "u-sam", name: "Sam Taylor", agent: null, runId: null };
const folder = (id: string, name: string, parentId: string | null): TreeNode => ({ id, parentId, rootId: "r-hw", kind: "folder", name, path: "", updatedAt: AT, updatedBy: BY });
const file = (id: string, name: string, parentId: string, mediaType: string): TreeNode => ({ id, parentId, rootId: "r-hw", kind: "file", name, path: "", version: 1, size: 40_000, mediaType, updatedAt: AT, updatedBy: BY });

interface GalleryDesign {
  id: string;
  name: string;
  kind: DesignKindRef;
  picture?: () => Promise<Blob>;
}

const DESIGNS: GalleryDesign[] = [
  { id: "d-board", name: "Controller board", kind: { id: "pcb" }, picture: drawBoard },
  { id: "d-case", name: "Enclosure", kind: { id: "cad" }, picture: drawEnclosure },
  { id: "d-bracket", name: "Wall bracket", kind: { id: "cad" }, picture: () => drawPlate({ width: 48, depth: 28, thickness: 6, hole: 8 }) },
  { id: "d-knob", name: "Knob", kind: { id: "cad" } },
  { id: "d-sensor", name: "Sensor board", kind: { id: "pcb" } },
];

const MANIFESTS: Record<string, string> = Object.fromEntries(DESIGNS.map((design) => [`${design.id}-manifest`, JSON.stringify({ kind: design.kind.id, units: "mm" })]));
const PICTURES = new Map<string, Promise<Blob>>();

export const GALLERY_TREE: TreeState = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    folder("r-hw", "Hardware", null),
    folder("f-projects", "Projects", "r-hw"),
    folder("f-sensor", "Field sensor v2", "f-projects"),
    ...DESIGNS.flatMap((design) => [
      folder(design.id, design.name, "f-sensor"),
      file(`${design.id}-manifest`, "design.json", design.id, "application/json"),
      ...(design.picture ? [file(`${design.id}-preview`, "preview.png", design.id, "image/png")] : []),
    ]),
  ],
});

/** Storage as the cards read it: design.json's text, and each picture, drawn once. */
const GALLERY_STORAGE = {
  getText: async (nodeId: string) => {
    const text = MANIFESTS[nodeId];
    if (text === undefined) throw new Error("No such file");
    return { text, mediaType: "application/json", version: 1, contentHash: null };
  },
  getContent: async (nodeId: string) => {
    const design = DESIGNS.find((each) => `${each.id}-preview` === nodeId);
    if (!design?.picture) throw new Error("No such file");
    let picture = PICTURES.get(nodeId);
    if (!picture) {
      picture = design.picture();
      PICTURES.set(nodeId, picture);
    }
    const blob = await picture;
    return { blob, mediaType: "image/png", version: 1, contentHash: null };
  },
} as unknown as StorageClient;

export const GALLERY_SOURCE: PictureSource = { storage: GALLERY_STORAGE, workspaceId: "ws-gallery", state: GALLERY_TREE };

const entryOf = (design: GalleryDesign, minutes: number): DesignEntry => {
  const updatedAt = new Date(Date.now() - minutes * 60_000).toISOString();
  const node = { ...GALLERY_TREE.nodes.get(design.id)!, updatedAt };
  return { node, stem: design.name, folderPath: "/Hardware/Projects/Field sensor v2", updatedAt, updatedBy: node.updatedBy };
};

const cardOf = (design: GalleryDesign): HomeCard => ({
  file: { nodeId: design.id, name: design.name, title: design.name, path: `/Hardware/Projects/Field sensor v2/${design.name}`, rootId: "r-hw", mediaType: null, kind: "design", gone: false },
  reason: "edited",
  at: AT,
  by: null,
  runId: null,
  version: null,
  size: null,
});

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      {children}
    </div>
  );
}

/** The wall's tiles, Files Home's tiles and Search's pane, with a picture and without. */
export function PreviewSurfaces() {
  const [board, enclosure, bracket, knob, sensor] = DESIGNS as [GalleryDesign, GalleryDesign, GalleryDesign, GalleryDesign, GalleryDesign];
  return (
    <div className="flex max-w-[1100px] flex-col gap-8 rounded-[10px] border border-border bg-background p-6">
      <Row title="Designs" note="preview.png on the gray plate; the kind's mark until a design has one">
        <div className="grid grid-cols-4 gap-x-5 gap-y-6">
          {[board, enclosure, bracket, knob].map((design, index) => (
            <TileSample key={design.id} design={entryOf(design, 12 + index * 50)} kind={design.kind} source={GALLERY_SOURCE} />
          ))}
        </div>
      </Row>
      <Row title="Files Home" note="Jump back in's tiles, 176 high: the picture contained and centered">
        <div className="grid grid-cols-3 gap-4">
          {[enclosure, board, bracket].map((design) => (
            <CardPreview key={design.id} card={cardOf(design)} source={GALLERY_SOURCE} />
          ))}
        </div>
      </Row>
      <Row title="Search" note="the preview pane: a board with its picture, one without">
        <div className="grid grid-cols-2 gap-8">
          {[board, sensor].map((design) => (
            <KindDesignPreview key={design.id} node={{ id: design.id, name: design.name }} kind={design.kind as Exclude<DesignKindRef, { id: "ui" }>} source={GALLERY_SOURCE} />
          ))}
        </div>
      </Row>
    </div>
  );
}
