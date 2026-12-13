import type { CadPart } from "../types.js";

/** Binary STL: every part's triangles in one file, millimeters (the unit slicers assume). */
export function toStl(parts: CadPart[], title = "Otterflo CAD model"): Uint8Array {
  let count = 0;
  for (const part of parts) count += part.mesh.indices.length / 3;
  const out = new Uint8Array(84 + count * 50);
  const view = new DataView(out.buffer);
  // The header must not start with "solid", or some readers take the file for text.
  const header = new TextEncoder().encode(`binary STL from Otterflo: ${title}`.slice(0, 80));
  out.set(header, 0);
  view.setUint32(80, count, true);
  let at = 84;
  for (const { mesh } of parts) {
    const p = mesh.positions;
    const ix = mesh.indices;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t]! * 3;
      const b = ix[t + 1]! * 3;
      const c = ix[t + 2]! * 3;
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
      const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      view.setFloat32(at, nx, true);
      view.setFloat32(at + 4, ny, true);
      view.setFloat32(at + 8, nz, true);
      let o = at + 12;
      for (const v of [a, b, c]) {
        view.setFloat32(o, p[v]!, true);
        view.setFloat32(o + 4, p[v + 1]!, true);
        view.setFloat32(o + 8, p[v + 2]!, true);
        o += 12;
      }
      view.setUint16(at + 48, 0, true);
      at += 50;
    }
  }
  return out;
}
