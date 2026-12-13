import type { PartMesh } from "@otterflo/cad";

/*
 * Plain math on parts' meshes and boxes, without three.js, so the view's rules are tested in Node.
 */

export type Vec3 = [number, number, number];
export type Box = { min: Vec3; max: Vec3 };

export function meshBox(mesh: PartMesh): Box | null {
  const p = mesh.positions;
  if (p.length < 3) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = p[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  return { min, max };
}

export function unionBox(boxes: readonly (Box | null | undefined)[]): Box | null {
  let out: Box | null = null;
  for (const box of boxes) {
    if (!box) continue;
    if (!out) out = { min: [...box.min], max: [...box.max] };
    else {
      for (let a = 0; a < 3; a++) {
        out.min[a] = Math.min(out.min[a]!, box.min[a]!);
        out.max[a] = Math.max(out.max[a]!, box.max[a]!);
      }
    }
  }
  return out;
}

export function boxCenter(box: Box): Vec3 {
  return [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
}

export function boxSize(box: Box): Vec3 {
  return [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
}

export function boxDiagonal(box: Box): number {
  const [x, y, z] = boxSize(box);
  return Math.hypot(x, y, z);
}

export function boxCorners(box: Box): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) out.push([x, y, z]);
  return out;
}

export function offsetBox(box: Box, offset: Vec3 | undefined): Box {
  if (!offset) return box;
  return {
    min: [box.min[0] + offset[0], box.min[1] + offset[1], box.min[2] + offset[2]],
    max: [box.max[0] + offset[0], box.max[1] + offset[1], box.max[2] + offset[2]],
  };
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export function normalize(a: Vec3): Vec3 {
  const n = length(a);
  return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0];
}
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));
