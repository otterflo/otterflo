// "Done · Undo" (contracts/agent-runs.md, "Events", `action.done`): a line in a run for a change an
// agent made without a card that a person may want to take back, with what takes it back.
// Framework-free.

/** How the web takes a change back: the storage service's restore or delete, or the workspace Guide's restore. */
export type ActionUndo =
  | { kind: 'restore'; nodeId: string; version: number }
  | { kind: 'delete'; nodeId: string }
  | { kind: 'instructions'; scope: 'workspace'; version: number };

export type ActionTool = 'restore_version' | 'create_task' | 'update_task' | 'update_instructions';

/** `action.done`'s data. `text` is one plain line, ready to show. */
export interface ActionDone {
  tool: ActionTool;
  text: string;
  /** The workspace path the change was made to; null for the workspace's Guide. */
  path: string | null;
  /** Null when nothing can take it back (a first version, say). */
  undo: ActionUndo | null;
}

/** Hears a change a run's tool made: the run's events get it as `action.done`. */
export type ActionNotice = (notice: ActionDone) => void;

const STATUS_WORDS: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
};

/** A file's name from its path: "pricing.md". */
export function fileName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** A task's handle in a line: its ID and title, or its file's name for a file without an ID. */
function taskName(task: { id: string | null; title: string; path: string }): string {
  return task.id ? `${task.id} ${task.title}`.trim() : fileName(task.path);
}

/** "Restored pricing.md to version 12", undone by restoring the version it replaced. */
export function restoredNotice(path: string, restoredFrom: number, replaced: { nodeId: string; version: number | null | undefined }): ActionDone {
  return {
    tool: 'restore_version',
    text: `Restored ${fileName(path)} to version ${restoredFrom}`,
    path,
    undo: replaced.version ? { kind: 'restore', nodeId: replaced.nodeId, version: replaced.version } : null,
  };
}

/** "Created DEV-14 Fix the login page", undone by deleting the task's file. */
export function createdTaskNotice(task: { id: string | null; title: string; path: string; nodeId: string }): ActionDone {
  return { tool: 'create_task', text: `Created ${taskName(task)}`, path: task.path, undo: { kind: 'delete', nodeId: task.nodeId } };
}

/**
 * "Moved DEV-12 to Done" for a status change alone, else "Updated DEV-12 Fix the login page",
 * undone by restoring the task file's version before the change.
 */
export function updatedTaskNotice(
  task: { id: string | null; title: string; path: string; nodeId: string },
  changed: string[],
  status: string | undefined,
  before: number | null,
): ActionDone {
  const moved = status && changed.length === 1 && changed[0] === 'status';
  const text = moved ? `Moved ${task.id ?? fileName(task.path)} to ${STATUS_WORDS[status] ?? status}` : `Updated ${taskName(task)}`;
  return { tool: 'update_task', text, path: task.path, undo: before ? { kind: 'restore', nodeId: task.nodeId, version: before } : null };
}

/** "Changed the workspace's Guide" or "Changed the Guide for Marketing". */
export function instructionsNotice(
  layer: { scope: 'workspace' } | { scope: 'team'; team: string; path: string | null; nodeId: string | null },
  before: number,
): ActionDone {
  if (layer.scope === 'workspace') {
    return { tool: 'update_instructions', text: "Changed the workspace's Guide", path: null, undo: before > 0 ? { kind: 'instructions', scope: 'workspace', version: before } : null };
  }
  return {
    tool: 'update_instructions',
    text: `Changed the Guide for ${layer.team}`,
    path: layer.path,
    undo: before > 0 && layer.nodeId ? { kind: 'restore', nodeId: layer.nodeId, version: before } : null,
  };
}

const ACTION_TOOLS: readonly string[] = ['restore_version', 'create_task', 'update_task', 'update_instructions'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanUndo(value: unknown): ActionUndo | null {
  if (!value || typeof value !== 'object') return null;
  const undo = value as Record<string, unknown>;
  const version = Number.isInteger(undo.version) && (undo.version as number) > 0 ? (undo.version as number) : null;
  const nodeId = typeof undo.nodeId === 'string' && UUID.test(undo.nodeId) ? undo.nodeId : null;
  if (undo.kind === 'restore' && nodeId && version) return { kind: 'restore', nodeId, version };
  if (undo.kind === 'delete' && nodeId) return { kind: 'delete', nodeId };
  if (undo.kind === 'instructions' && undo.scope === 'workspace' && version) return { kind: 'instructions', scope: 'workspace', version };
  return null;
}

/** `action.done`'s data as stored: its known fields only, or null when it isn't one. */
export function cleanActionDone(data: Record<string, unknown>): ActionDone | null {
  if (typeof data.tool !== 'string' || !ACTION_TOOLS.includes(data.tool)) return null;
  const text = typeof data.text === 'string' ? data.text.trim().slice(0, 300) : '';
  if (!text) return null;
  const path = typeof data.path === 'string' && data.path.startsWith('/') ? data.path.slice(0, 4096) : null;
  return { tool: data.tool as ActionTool, text, path, undo: cleanUndo(data.undo) };
}
