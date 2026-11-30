/*
 * Autosave's timing (W64, the founder's default: save like Notion), shared by the file editor
 * and the design canvas's per-artboard saves.
 */

/** Autosave waits this long after the last change. */
export const AUTOSAVE_MS = 800;

/** After a failed save, autosave tries again after 2, 4, 8… seconds, at most 30. */
export function retryDelay(failures: number): number {
  return failures <= 0 ? AUTOSAVE_MS : Math.min(30_000, 2000 * 2 ** (failures - 1));
}
