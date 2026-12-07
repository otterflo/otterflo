// Checking a task file's text before or after it is saved, as the index would read it at a path
// (contracts/tasks-api.md, "Checking before saving"). Framework-free.
import { decodeText } from '../../mcp/lib/paths.js';
import { NOT_TEXT, parseTaskFile, type ParsedTaskFile, type TaskPriority, type TaskStatus, unreadableTask } from './task-file.js';
import { basename, isTaskPath, MAX_TASK_FILE_BYTES, tooLargeMessage } from './task-paths.js';

/** What a check read. */
export interface CheckedFields {
  id: string | null;
  title: string;
  status: TaskStatus | null;
  priority: TaskPriority | null;
  /** As written: "user:<id>" or "agent:<id>". */
  assignee: string | null;
  /** As written: "user:<id>". */
  reviewer: string | null;
  labels: string[];
  due: string | null;
  /** The design's path. */
  design: string | null;
  /** The parent task's ID: the task whose run started this one's agent. */
  parent: string | null;
}

export interface TaskCheck {
  /** Whether a file at the path is a task file; the rest is null when it isn't. */
  task: boolean;
  error: string | null;
  recovered: boolean | null;
  fields: CheckedFields | null;
}

/** Reads `text` as the index would read a task file at `path`. Saves and reads nothing. */
export function checkTaskText(path: string, text: string): TaskCheck {
  if (!isTaskPath(path)) return { task: false, error: null, recovered: null, fields: null };
  const name = basename(path);
  const bytes = Buffer.from(text, 'utf8');
  let parsed: ParsedTaskFile;
  if (bytes.length > MAX_TASK_FILE_BYTES) parsed = unreadableTask(name, tooLargeMessage('This task file'));
  else if (decodeText(bytes) === null) parsed = unreadableTask(name, NOT_TEXT);
  else parsed = parseTaskFile(text, name);
  const { id, title, status, priority, assignee, reviewer, labels, due, design, parent } = parsed;
  return { task: true, error: parsed.error, recovered: parsed.recovered, fields: { id, title, status, priority, assignee, reviewer, labels, due, design, parent } };
}
