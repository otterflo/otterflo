// The lines a run changed in each of its files, on Files Home (contracts/product-api.md, "Files
// Home": `runs[].lines`), as RunChangesService counted them. Framework-free.
import type { RunFileChange, RunFileChanges } from '../../runs/lib/run-types.js';
import type { ChangeEvent } from './changes.js';

/**
 * The run's counts for its files among `events`, the changes the reader gets: a run also changes
 * files in folders they can't open, and those stay out, their number included.
 */
export function runLines(runId: string, counted: RunFileChanges | null, events: readonly ChangeEvent[]): Array<Pick<RunFileChange, 'nodeId' | 'added' | 'removed'>> {
  if (!counted) return [];
  const shown = new Set(events.flatMap((event) => (event.by.runId === runId ? event.nodeId : [])));
  return counted.files.filter((file) => shown.has(file.nodeId)).map(({ nodeId, added, removed }) => ({ nodeId, added, removed }));
}
