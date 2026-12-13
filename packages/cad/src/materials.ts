/*
 * Materials a part can be made of, for its estimated mass. Densities are typical values for a
 * solid part (grams per cubic centimeter); a printed part with infill weighs less.
 * design.json keeps the choice: `"material": "pla"` for every part, `"materials": { "Lid": "abs" }` per part.
 */

export type MaterialId = "pla" | "petg" | "abs" | "nylon" | "aluminum-6061" | "stainless-304";

export type Material = { id: MaterialId; label: string; density: number };

export const MATERIALS: readonly Material[] = [
  { id: "pla", label: "PLA", density: 1.24 },
  { id: "petg", label: "PETG", density: 1.27 },
  { id: "abs", label: "ABS", density: 1.04 },
  { id: "nylon", label: "Nylon", density: 1.14 },
  { id: "aluminum-6061", label: "Aluminum 6061", density: 2.7 },
  { id: "stainless-304", label: "Stainless steel 304", density: 8.0 },
];

export const DEFAULT_MATERIAL: MaterialId = "pla";

export function materialById(id: unknown): Material | undefined {
  return MATERIALS.find((m) => m.id === id);
}

/** Grams for a volume in cubic millimeters. */
export function massOf(volumeMm3: number, material: Material): number {
  return (volumeMm3 / 1000) * material.density;
}

/** The material a part uses under design.json's choices. */
export function partMaterial(manifest: { material?: unknown; materials?: unknown } | undefined, part: string): Material {
  const perPart = manifest?.materials && typeof manifest.materials === "object" ? (manifest.materials as Record<string, unknown>)[part] : undefined;
  return materialById(perPart) ?? materialById(manifest?.material) ?? materialById(DEFAULT_MATERIAL)!;
}

/** Grams for a volume in cubic millimeters of a material, by its id (PLA when the id is unknown). */
export function massGrams(volumeMm3: number, materialId: string): number {
  return massOf(volumeMm3, materialById(materialId) ?? materialById(DEFAULT_MATERIAL)!);
}
