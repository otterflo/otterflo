/*
 * The template cards' drawn thumbnails (W111): each template's artboards, drawn as boxes at their
 * presets' proportions, all at one scale so a story looks taller than a post. The layout that
 * draws them biggest wins: a row (social posts, slides, ads), a column (two email headers), or
 * the widest ones stacked beside a row of the rest.
 */

export interface Size {
  width: number;
  height: number;
}

/** One artboard's box in the thumbnail, in px from the thumbnail box's top-left corner. */
export interface ThumbnailRect {
  /** The artboard's index in the template. */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ThumbnailLayout {
  kind: "row" | "column" | "mixed";
  /** Thumbnail px per artboard px. */
  scale: number;
  rects: ThumbnailRect[];
}

/** The sizes of a template's artboards, from its preset ids; ids with no preset are skipped. */
export function templateSizes(presetIds: readonly string[], presets: readonly ({ id: string } & Size)[]): Size[] {
  return presetIds.flatMap((id) => {
    const preset = presets.find((candidate) => candidate.id === id);
    return preset && preset.width > 0 && preset.height > 0 ? [{ width: preset.width, height: preset.height }] : [];
  });
}

interface Placed {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Unscaled boxes in a row, bottom-aligned, `gap` apart (the gap doesn't scale). */
function row(items: ReadonlyArray<{ index: number } & Size>, scale: number, gap: number, left = 0, bottom = 0): Placed[] {
  let x = left;
  return items.map((item) => {
    const placed = { index: item.index, x, y: bottom - item.height * scale, width: item.width * scale, height: item.height * scale };
    x += item.width * scale + gap;
    return placed;
  });
}

/** Unscaled boxes in a column, left-aligned, `gap` apart, ending at `bottom`. */
function column(items: ReadonlyArray<{ index: number } & Size>, scale: number, gap: number, left = 0, bottom = 0): Placed[] {
  const total = items.reduce((sum, item) => sum + item.height * scale, 0) + gap * Math.max(0, items.length - 1);
  let y = bottom - total;
  return items.map((item) => {
    const placed = { index: item.index, x: left, y, width: item.width * scale, height: item.height * scale };
    y += item.height * scale + gap;
    return placed;
  });
}

interface Candidate {
  kind: ThumbnailLayout["kind"];
  scale: number;
  place(scale: number): Placed[];
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const max = (values: number[]) => values.reduce((most, value) => Math.max(most, value), 0);

/** The biggest scale at which `fixed + scaled * s` fits in `room`; Infinity when nothing scales. */
function fit(room: number, fixed: number, scaled: number): number {
  if (scaled <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, (room - fixed) / scaled);
}

/**
 * Lays a template's artboards out in a box: one scale for all of them, the group centered, the
 * boxes in whole pixels and never thinner than 2 px.
 */
export function thumbnailLayout(sizes: readonly Size[], box: Size, gap = 8): ThumbnailLayout {
  const items = sizes.map((size, index) => ({ index, width: size.width, height: size.height })).filter((item) => item.width > 0 && item.height > 0);
  if (items.length === 0) return { kind: "row", scale: 0, rects: [] };

  const gaps = (count: number) => gap * Math.max(0, count - 1);
  const candidates: Candidate[] = [
    {
      kind: "row",
      scale: Math.min(fit(box.width, gaps(items.length), sum(items.map((item) => item.width))), fit(box.height, 0, max(items.map((item) => item.height)))),
      place: (scale) => row(items, scale, gap),
    },
  ];
  if (items.length > 1) {
    candidates.push({
      kind: "column",
      scale: Math.min(fit(box.width, 0, max(items.map((item) => item.width))), fit(box.height, gaps(items.length), sum(items.map((item) => item.height)))),
      place: (scale) => column(items, scale, gap),
    });
  }
  // The widest artboards stacked at the left, the rest in a row beside them (an ad set's banner
  // over its square, with the skyscraper beside).
  if (items.length > 2) {
    const byAspect = [...items].sort((a, b) => b.width / b.height - a.width / a.height);
    for (let stacked = 2; stacked < items.length; stacked++) {
      const left = byAspect.slice(0, stacked).sort((a, b) => a.index - b.index);
      const right = byAspect.slice(stacked).sort((a, b) => a.index - b.index);
      const leftWidth = max(left.map((item) => item.width));
      const scale = Math.min(
        fit(box.width, gap + gaps(right.length), leftWidth + sum(right.map((item) => item.width))),
        fit(box.height, gaps(left.length), sum(left.map((item) => item.height))),
        fit(box.height, 0, max(right.map((item) => item.height))),
      );
      candidates.push({
        kind: "mixed",
        scale,
        place: (s) => [...column(left, s, gap), ...row(right, s, gap, leftWidth * s + gap)],
      });
    }
  }

  // The biggest drawing wins; on a tie the earlier layout (a row) does.
  const area = (candidate: Candidate) => candidate.scale * candidate.scale * sum(items.map((item) => item.width * item.height));
  const best = candidates.reduce((winner, candidate) => (area(candidate) > area(winner) * 1.0001 ? candidate : winner));
  const scale = Number.isFinite(best.scale) ? best.scale : 0;
  const placed = best.place(scale);

  // Center the group in the box.
  const minX = Math.min(...placed.map((item) => item.x));
  const minY = Math.min(...placed.map((item) => item.y));
  const width = Math.max(...placed.map((item) => item.x + item.width)) - minX;
  const height = Math.max(...placed.map((item) => item.y + item.height)) - minY;
  const offsetX = (box.width - width) / 2 - minX;
  const offsetY = (box.height - height) / 2 - minY;
  // Edges round to whole pixels, so boxes that share an edge (a row's bottoms) still do.
  const rects = placed
    .map((item) => {
      const left = Math.round(item.x + offsetX);
      const top = Math.round(item.y + offsetY);
      return {
        index: item.index,
        x: left,
        y: top,
        width: Math.max(2, Math.round(item.x + offsetX + item.width) - left),
        height: Math.max(2, Math.round(item.y + offsetY + item.height) - top),
      };
    })
    .sort((a, b) => a.index - b.index);
  return { kind: best.kind, scale, rects };
}
