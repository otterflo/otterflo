import type { Manifold } from "manifold-3d";
import type { Bounds, PartMesh } from "./types.js";

/** A solid's triangles, copied out of the kernel: one vertex per position, so a closed solid stays closed. */
export function meshOf(m: Manifold): PartMesh {
  const mesh = m.getMesh();
  const stride = mesh.numProp;
  const count = mesh.vertProperties.length / stride;
  let positions: Float32Array;
  if (stride === 3) {
    positions = new Float32Array(mesh.vertProperties);
  } else {
    positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = mesh.vertProperties[i * stride]!;
      positions[i * 3 + 1] = mesh.vertProperties[i * stride + 1]!;
      positions[i * 3 + 2] = mesh.vertProperties[i * stride + 2]!;
    }
  }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/**
 * True when every edge is shared by exactly two triangles that run it in opposite directions:
 * the mesh is closed and consistently oriented, which is what a printer's slicer needs.
 */
export function isWatertight(mesh: PartMesh): boolean {
  const { indices, positions } = mesh;
  if (indices.length === 0) return false;
  const n = positions.length / 3;
  const edges = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e]!;
      const b = indices[t + ((e + 1) % 3)]!;
      if (a === b) return false;
      const key = a * n + b;
      if (edges.has(key)) return false;
      edges.set(key, 1);
    }
  }
  for (const key of edges.keys()) {
    const a = Math.floor(key / n);
    const b = key - a * n;
    if (!edges.has(b * n + a)) return false;
  }
  return true;
}

export function meshBounds(meshes: PartMesh[]): Bounds {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of meshes) {
    for (let i = 0; i < positions.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        const v = positions[i + a]!;
        if (v < min[a]!) min[a] = v;
        if (v > max[a]!) max[a] = v;
      }
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** Cubic millimeters inside a closed mesh (the divergence theorem over its triangles). */
export function meshVolume(mesh: PartMesh): number {
  const { positions: p, indices: ix } = mesh;
  let six = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3;
    const b = ix[t + 1]! * 3;
    const c = ix[t + 2]! * 3;
    six +=
      p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) -
      p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) +
      p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return six / 6;
}
