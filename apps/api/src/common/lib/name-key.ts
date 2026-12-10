// How two file or folder names compare in a folder: the storage service keeps names unique by
// their key (crates/otterflo-names, `name_key`, which apps/storage/src/names.rs uses), so every
// check here that asks whether two names are the same, or whether a path is inside a folder,
// compares keys too. Both languages' tests read the same cases, crates/otterflo-names/cases.json.
// Framework-free.

/**
 * The form two names compare in: "Plan.md" and "plan.MD" are the same name, as are the composed
 * and decomposed spellings of "é" (macOS file names arrive decomposed). Composed (NFC),
 * upper-cased, lower-cased, then composed again, which folds Greek final sigma, `ß` with `SS` and
 * the Kelvin sign with `K`. A path's key is its names' keys joined by `/`, so a whole path's key
 * compares it name by name.
 */
export function nameKey(name: string): string {
  return name.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
}

/** Whether two names, or two paths, are the same in a folder: equal, or of the same key. */
export function sameName(a: string, b: string): boolean {
  return a === b || nameKey(a) === nameKey(b);
}
