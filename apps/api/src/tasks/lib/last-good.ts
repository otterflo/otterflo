// The last good read (contracts/tasks-api.md, "Files that don't read cleanly"): a task file that
// can't be read is never hidden. Each field it can't read is shown as it was in the file's last
// version that read cleanly, which the index keeps. Framework-free.
import type { ParsedTaskFile, TaskField, TaskFields } from './task-file.js';

/** A version that read cleanly, and its fields: `task_index.last_good` and `last_good_version`. */
export interface LastGood {
  version: number;
  fields: TaskFields;
}

/** A task as the index shows it. */
export interface TaskView extends TaskFields {
  /** The fields shown from the last good read, sorted; empty when there is none. */
  unreadFields: TaskField[];
  /** The version the last good read comes from (this one, when it reads cleanly), or null when none did. */
  lastGoodVersion: number | null;
}

export const fieldsOf = (task: TaskFields): TaskFields => ({
  id: task.id,
  title: task.title,
  status: task.status,
  priority: task.priority,
  assignee: task.assignee,
  reviewer: task.reviewer,
  startedBy: task.startedBy,
  labels: task.labels,
  due: task.due,
  design: task.design,
  parent: task.parent,
  rank: task.rank,
});

/**
 * What the index shows for `version` of a file, read as `parsed`: what reads, and each field it
 * can't read from `lastGood`. A version without an error is the new last good read. Recovered
 * values read, so they are never shown from the last good read.
 */
export function showTask(parsed: ParsedTaskFile, version: number, lastGood: LastGood | null): { view: TaskView; lastGood: LastGood | null } {
  if (parsed.error === null) {
    const fields = fieldsOf(parsed);
    return { view: { ...fields, unreadFields: [], lastGoodVersion: version }, lastGood: { version, fields } };
  }
  const view: TaskView = { ...fieldsOf(parsed), unreadFields: [], lastGoodVersion: lastGood?.version ?? null };
  if (!lastGood) return { view, lastGood: null };
  const shown = view as unknown as Record<TaskField, unknown>;
  for (const field of parsed.unreadable) {
    const value = lastGood.fields[field];
    if (value !== undefined && (field !== 'title' || typeof value === 'string')) shown[field] = value;
  }
  view.unreadFields = [...parsed.unreadable].sort();
  return { view, lastGood };
}

/** A last good read as the database holds it, checked. Null when there is none. */
export function lastGoodFrom(fields: unknown, version: unknown): LastGood | null {
  if (!fields || typeof fields !== 'object' || typeof version !== 'number') return null;
  const stored = fields as Partial<Record<TaskField, unknown>>;
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    version,
    fields: {
      id: text(stored.id),
      title: text(stored.title) ?? '',
      status: text(stored.status) as TaskFields['status'],
      priority: text(stored.priority) as TaskFields['priority'],
      assignee: text(stored.assignee),
      // Last good reads stored before a task had a reviewer or a design have neither.
      reviewer: text(stored.reviewer),
      startedBy: text(stored.startedBy),
      labels: Array.isArray(stored.labels) ? stored.labels.filter((label): label is string => typeof label === 'string') : [],
      due: text(stored.due),
      design: text(stored.design),
      // Last good reads stored before a task had a parent have none.
      parent: text(stored.parent),
      rank: text(stored.rank),
    },
  };
}
