import { boxCenter, boxDiagonal, length, normalize, scale, sub, unionBox, type Box, type Vec3 } from "./geometry";

/*
 * Exploded view: each part moves away from the assembly's center, along the line from that center
 * to its own, by `amount` of that distance plus a gap that grows with the model, so parts that
 * nearly share a center (a lid on its box) still come apart. A part at the very center stays.
 * Then everything rises by as much as the lowest part sank, so the assembly stays on the build
 * plate (a box keeps its place and its lid lifts off) instead of sinking through the grid.
 */

/** How far the switch spreads parts: half again their distance from the center. */
export const EXPLODE_AMOUNT = 0.5;
/** The extra gap, as a share of the model's diagonal. */
export const EXPLODE_GAP = 0.12;

export function explodedOffsets(parts: readonly { name: string; box: Box | null }[], amount = EXPLODE_AMOUNT): Record<string, Vec3> {
  const offsets: Record<string, Vec3> = {};
  const all = unionBox(parts.map((part) => part.box));
  if (!all || parts.length < 2 || amount <= 0) {
    for (const part of parts) offsets[part.name] = [0, 0, 0];
    return offsets;
  }
  const center = boxCenter(all);
  const gap = boxDiagonal(all) * EXPLODE_GAP * Math.min(1, amount / EXPLODE_AMOUNT);
  for (const part of parts) {
    if (!part.box) {
      offsets[part.name] = [0, 0, 0];
      continue;
    }
    const away = sub(boxCenter(part.box), center);
    const reach = length(away);
    // Under a hundredth of a millimeter off center counts as centered.
    if (reach < 0.01) {
      offsets[part.name] = [0, 0, 0];
      continue;
    }
    offsets[part.name] = scale(normalize(away), reach * amount + gap);
  }
  let sank = 0;
  for (const part of parts) {
    if (part.box) sank = Math.max(sank, all.min[2] - (part.box.min[2] + offsets[part.name]![2]));
  }
  if (sank > 0) for (const name of Object.keys(offsets)) offsets[name] = [offsets[name]![0], offsets[name]![1], offsets[name]![2] + sank];
  return offsets;
}

/** Offsets part of the way there, for the move between assembled and exploded. */
export function blendOffsets(from: Record<string, Vec3>, to: Record<string, Vec3>, t: number): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  const names = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const name of names) {
    const a = from[name] ?? [0, 0, 0];
    const b = to[name] ?? [0, 0, 0];
    out[name] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  return out;
}
