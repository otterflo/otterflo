// When a comment is written in the same action as a file version (update_task with a comment), it
// must sort after that version in the task's activity. The two times come from different clocks:
// versions are stamped by the storage service, comments by the API's database. Clocks a few
// milliseconds apart would otherwise put the comment first. Framework-free.

/** The time to give a comment written right after a version saved at `after`. */
export function commentTimeAfter(after: Date | null | undefined, now: number = Date.now()): Date | undefined {
  if (!after) return undefined;
  const afterMs = after.getTime();
  if (Number.isNaN(afterMs)) return undefined;
  return new Date(Math.max(now, afterMs + 1));
}
