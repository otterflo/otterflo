import type { Author } from "@/lib/storage/types";
import { descendantIds, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { thumbnailLayout, type Size, type ThumbnailRect } from "../new-design/thumbnails";

/*
 * What a design's preview shows (Search's preview pane; contracts/design.md, "Where a design
 * opens"): its first artboards laid out on the plate at one scale, and who changed it last. Plain
 * functions, so the tests need no DOM.
 */

/** At most this many artboards on the plate; the rest are counted ("+3 more"). */
export const MAX_COVERS = 6;

/** The plate's padding around the covers, and the room each cover's label takes above it. */
export const PLATE_PADDING = 28;
export const LABEL_ROOM = 20;
/** Room for the agent banner over the plate's top while an agent works (W106). */
export const BANNER_ROOM = 38;
/** Between covers: a label fits between one and the next below it. */
export const COVER_GAP = 24;

export interface CoverInput {
  id: string;
  width: number;
  height: number;
}

/** A cover's place on the plate, in the plate's pixels. */
export interface CoverRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CoverLayout {
  /** The covers drawn, in the design's order. */
  covers: CoverRect[];
  /** Plate pixels per artboard pixel, the same for every cover. */
  scale: number;
  /** Artboards not drawn. */
  more: number;
}

/**
 * Lays out the first MAX_COVERS artboards on a plate of `plate` size: one scale for all, so a
 * story stands taller than a post (new-design/thumbnails.ts), centered below the labels' room
 * (and the banner's, while an agent works). Empty when the plate has no room yet.
 */
export function coverLayout(artboards: readonly CoverInput[], plate: Size, options: { banner?: boolean } = {}): CoverLayout {
  const shown = artboards.slice(0, MAX_COVERS);
  const more = Math.max(0, artboards.length - shown.length);
  const top = PLATE_PADDING + LABEL_ROOM + (options.banner ? BANNER_ROOM : 0);
  const box = { width: plate.width - PLATE_PADDING * 2, height: plate.height - top - PLATE_PADDING };
  if (shown.length === 0 || box.width <= 0 || box.height <= 0) return { covers: [], scale: 0, more };
  const layout = thumbnailLayout(shown, box, COVER_GAP);
  const covers = layout.rects.map((rect: ThumbnailRect) => ({
    id: shown[rect.index]!.id,
    x: rect.x + PLATE_PADDING,
    y: rect.y + top,
    width: rect.width,
    height: rect.height,
  }));
  return { covers, scale: layout.scale, more };
}

/** An artboard's size for its cover: its own, else what was drawn, else a square post's. */
export function coverSize(own: { width: number | null; height: number | null }, drawn: Size | null): Size {
  const width = own.width ?? drawn?.width ?? 1080;
  return { width, height: own.height ?? drawn?.height ?? width };
}

/**
 * Whether an artboard fills its card from the top, as a screen or a long web page does. A phone's
 * screen, a square post or a banner stands whole in the middle: cut, nobody would know it.
 */
export function fillsCard({ width, height }: { width: number; height: number }): boolean {
  const ratio = width / height;
  return (ratio >= 1.2 && ratio <= 2.4) || (width >= 800 && ratio <= 0.5);
}

/**
 * A design's first artboards side by side in `box`, `gap` apart, at one scale: at least two, and as many
 * as then cover the most of it. Four phone screens all fit; of four wide pages only two are large enough
 * to know.
 */
export function coverRow(sizes: readonly Size[], box: Size, gap: number): { count: number; scale: number } {
  let best = { count: 0, scale: 0 };
  let most = 0;
  let width = 0;
  let height = 0;
  let area = 0;
  sizes.forEach((size, index) => {
    width += size.width;
    height = Math.max(height, size.height);
    area += size.width * size.height;
    const scale = Math.min((box.width - gap * index) / width, box.height / height);
    const covered = scale > 0 ? area * scale * scale : 0;
    if (covered > most || (index === 1 && scale > 0)) {
      best = { count: index + 1, scale };
      most = covered;
    }
  });
  return best;
}

/**
 * What Otterflo draws from the design by itself, at the design's top: `index.html` after every
 * change, and a CAD model's or a circuit board's `preview.png` while someone looks at it.
 */
const DRAWN = new Set(["index.html", "preview.png"]);

/**
 * Who changed the design last, and when: the newest change to the folder or anything in it, but
 * never a file Otterflo draws from it. A folder's own time stays as it was when a file in it changes,
 * so this is the date to show and to sort by everywhere. Null when the tree doesn't have the design.
 */
export function lastDesignChange(state: TreeState, designId: string): { at: string; by: Author } | null {
  const design = getNode(state, designId);
  if (!design) return null;
  let newest: TreeNode = design;
  let newestAt = Date.parse(design.updatedAt);
  for (const id of descendantIds(state, designId)) {
    const node = getNode(state, id);
    if (!node) continue;
    if (node.parentId === designId && node.kind === "file" && DRAWN.has(node.name.toLowerCase())) continue;
    const at = Date.parse(node.updatedAt);
    if (Number.isFinite(at) && (!Number.isFinite(newestAt) || at > newestAt)) {
      newest = node;
      newestAt = at;
    }
  }
  return { at: newest.updatedAt, by: newest.updatedBy };
}
