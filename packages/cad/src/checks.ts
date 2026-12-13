import type { Manifold } from "manifold-3d";
import type { Arena } from "./api.js";
import type { Kernel } from "./kernel.js";
import { isWatertight } from "./mesh.js";
import type { Check, PartMesh } from "./types.js";

/*
 * What a model's run reports besides its shape: not watertight (error), empty (error), parts
 * that overlap (warning), walls thinner than params.minWall (warning), tiny separate pieces
 * (info) and a model so big its units look wrong (warning).
 */

export type BuiltPart = { name: string; m: Manifold; mesh: PartMesh };

type Vec3 = [number, number, number];

/** Volumes under this many cubic millimeters are noise from touching faces, not an overlap. */
const OVERLAP_MIN = 0.01;
/** Pieces smaller than this many cubic millimeters are too small to print or machine. */
const TINY_PIECE = 1;
/** The most pairs of parts tested for overlaps. */
const MAX_OVERLAP_PARTS = 24;
/** Wall-thickness probes per part. */
const WALL_SAMPLES = 3000;

function fmt(n: number, digits = 2): string {
  return Number(n.toFixed(digits)).toString();
}

function center(m: Manifold): Vec3 {
  const b = m.boundingBox();
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

export function runChecks(k: Kernel, arena: Arena, parts: BuiltPart[], params: Record<string, unknown>): Check[] {
  const checks: Check[] = [];
  const solid = parts.filter((p) => !p.m.isEmpty());

  if (solid.length === 0) {
    checks.push({ id: "empty", severity: "error", message: "The model is empty: model() returned no solid shape." });
    return checks;
  }

  for (const part of parts) {
    if (part.m.isEmpty()) {
      checks.push({ id: `empty:${part.name}`, severity: "error", message: `Part "${part.name}" is empty.`, at: { part: part.name } });
      continue;
    }
    const status = part.m.status();
    if (status !== "NoError" || !isWatertight(part.mesh)) {
      checks.push({
        id: `watertight:${part.name}`,
        severity: "error",
        message: `Part "${part.name}" isn't watertight${status !== "NoError" ? ` (${status})` : ""}: it has holes or loose edges, so it can't be printed or measured.`,
        at: { part: part.name },
      });
    }
  }

  overlaps(k, arena, solid, checks);

  const minWall = params.minWall;
  if (typeof minWall === "number" && minWall > 0) {
    for (const part of solid) thinWalls(part, minWall, checks);
  }

  for (const part of solid) tinyPieces(arena, part, checks);

  let size = 0;
  for (const part of solid) {
    const b = part.m.boundingBox();
    size = Math.max(size, b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  }
  if (size > 2000) {
    checks.push({ id: "large", severity: "warning", message: `The model is ${fmt(size / 1000, 1)} m across. Sizes are in millimeters: check the units.` });
  }

  return checks;
}

function overlaps(k: Kernel, arena: Arena, parts: BuiltPart[], checks: Check[]): void {
  if (parts.length < 2) return;
  if (parts.length > MAX_OVERLAP_PARTS) {
    checks.push({ id: "overlap:skipped", severity: "info", message: `Overlaps aren't checked for more than ${MAX_OVERLAP_PARTS} parts.` });
    return;
  }
  const boxes = parts.map((p) => p.m.boundingBox());
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const apart = a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1] || a.max[2] <= b.min[2] || b.max[2] <= a.min[2];
      if (apart) continue;
      const shared = arena.track(k.Manifold.intersection(parts[i]!.m, parts[j]!.m));
      const volume = shared.isEmpty() ? 0 : shared.volume();
      if (volume > OVERLAP_MIN) {
        checks.push({
          id: `overlap:${parts[i]!.name}|${parts[j]!.name}`,
          severity: "warning",
          message: `Parts "${parts[i]!.name}" and "${parts[j]!.name}" overlap by ${fmt(volume)} mm³.`,
          at: { part: parts[j]!.name, point: center(shared) },
        });
      }
    }
  }
}

/**
 * Probes the part from inside its surface: from points on its triangles straight in, a ray that
 * leaves through a face pointing roughly the same way within minWall has found a thin wall.
 */
function thinWalls(part: BuiltPart, minWall: number, checks: Check[]): void {
  const { positions: p, indices: ix } = part.mesh;
  const triangles = ix.length / 3;
  const stride = Math.max(1, Math.floor(triangles / WALL_SAMPLES));
  const spots: { point: Vec3; thickness: number }[] = [];
  for (let t = 0; t < triangles; t += stride) {
    const a = ix[t * 3]! * 3;
    const b = ix[t * 3 + 1]! * 3;
    const c = ix[t * 3 + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue;
    nx /= len;
    ny /= len;
    nz /= len;
    const cx = (p[a]! + p[b]! + p[c]!) / 3, cy = (p[a + 1]! + p[b + 1]! + p[c + 1]!) / 3, cz = (p[a + 2]! + p[b + 2]! + p[c + 2]!) / 3;
    const start = 1e-3;
    const origin: Vec3 = [cx - nx * start, cy - ny * start, cz - nz * start];
    const end: Vec3 = [cx - nx * minWall, cy - ny * minWall, cz - nz * minWall];
    const hits = part.m.rayCast(origin, end);
    for (const hit of hits) {
      const distance = start + hit.distance * (minWall - start);
      if (distance < 0.01) continue;
      // Leaving through a face that points the other way from this one: the far side of the wall.
      const facing = -(hit.normal[0] * nx + hit.normal[1] * ny + hit.normal[2] * nz);
      if (facing < 0.5) break;
      if (distance < minWall * 0.98) {
        spots.push({ point: [cx - (nx * distance) / 2, cy - (ny * distance) / 2, cz - (nz * distance) / 2], thickness: distance });
      }
      break;
    }
  }
  if (!spots.length) return;
  // Group nearby spots into places, thinnest first.
  spots.sort((x, y) => x.thickness - y.thickness);
  const radius = Math.max(minWall * 4, 3);
  const places: { point: Vec3; thickness: number }[] = [];
  for (const spot of spots) {
    if (places.some((pl) => Math.hypot(pl.point[0] - spot.point[0], pl.point[1] - spot.point[1], pl.point[2] - spot.point[2]) < radius)) continue;
    places.push(spot);
    if (places.length === 3) break;
  }
  places.forEach((place, i) => {
    checks.push({
      id: `thin-wall:${part.name}:${i}`,
      severity: "warning",
      message: `A wall of "${part.name}" is ${fmt(place.thickness)} mm thick, under minWall (${fmt(minWall)} mm).`,
      at: { part: part.name, point: place.point },
    });
  });
}

function tinyPieces(arena: Arena, part: BuiltPart, checks: Check[]): void {
  const pieces = part.m.decompose();
  for (const piece of pieces) arena.track(piece);
  if (pieces.length < 2) return;
  let count = 0;
  for (const piece of pieces) {
    const volume = piece.volume();
    if (volume >= TINY_PIECE) continue;
    checks.push({
      id: `tiny:${part.name}:${count}`,
      severity: "info",
      message: `"${part.name}" has a tiny separate piece (${fmt(volume, 3)} mm³) that may not print.`,
      at: { part: part.name, point: center(piece) },
    });
    if (++count === 3) break;
  }
}
