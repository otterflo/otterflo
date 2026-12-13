import { DEFAULT_MATERIAL, massGrams, materialById, meshVolume, partMaterial, type CadPart, type MaterialId } from "@otterflo/cad";

/*
 * The inspector's Material: design.json keeps `material` (every part's default) and `materials`
 * (by part name). Picking one with parts selected sets theirs; with none selected it sets the
 * default. design.json is written merged: every other key stays as it was.
 */

export type MaterialChoice = { material?: unknown; materials?: unknown; [key: string]: unknown };

/** design.json with a material chosen for `parts` (or the default, when `parts` is empty). */
export function withMaterial(manifest: MaterialChoice, parts: readonly string[], id: MaterialId): MaterialChoice {
  if (!parts.length) return { ...manifest, material: id };
  const current = manifest.materials && typeof manifest.materials === "object" && !Array.isArray(manifest.materials) ? (manifest.materials as Record<string, unknown>) : {};
  const materials: Record<string, unknown> = { ...current };
  for (const part of parts) materials[part] = id;
  return { ...manifest, materials };
}

/** design.json's text, as the rest of the app writes it. */
export function manifestText(manifest: MaterialChoice): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** design.json read for a merge: the file's text when it parses, else the manifest the view was given. */
export function readManifest(text: string | undefined, fallback: MaterialChoice): MaterialChoice {
  if (text?.trim()) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as MaterialChoice;
    } catch {
      // Not JSON right now: merge onto what the view has.
    }
  }
  return { ...fallback };
}

/** The material the selection shows: shared by every selected part, or null when they differ. */
export function selectionMaterial(manifest: MaterialChoice, parts: readonly string[]): MaterialId | null {
  if (!parts.length) return materialById(manifest.material)?.id ?? DEFAULT_MATERIAL;
  const ids = new Set(parts.map((part) => partMaterial(manifest, part).id));
  return ids.size === 1 ? [...ids][0]! : null;
}

/** Cubic millimeters per part, from its mesh (closed meshes only make sense; open ones read near zero). */
export function partVolumes(parts: readonly CadPart[]): Map<string, number> {
  const volumes = new Map<string, number>();
  for (const part of parts) volumes.set(part.name, Math.abs(meshVolume(part.mesh)));
  return volumes;
}

/** Grams for the given parts (every part when `names` is empty), each in its own material. */
export function estimatedMass(manifest: MaterialChoice, volumes: ReadonlyMap<string, number>, names: readonly string[]): number {
  const list = names.length ? names : [...volumes.keys()];
  let grams = 0;
  for (const name of list) grams += massGrams(volumes.get(name) ?? 0, partMaterial(manifest, name).id);
  return grams;
}

/** "38.4 g", "1.24 kg". */
export function formatMass(grams: number): string {
  if (grams >= 1000) return `${(grams / 1000).toFixed(2)} kg`;
  if (grams >= 100) return `${Math.round(grams)} g`;
  return `${grams.toFixed(1)} g`;
}
