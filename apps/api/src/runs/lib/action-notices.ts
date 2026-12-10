// "Done · Undo" (contracts/agent-runs.md, "Events", `action.done`): a line in a run for a change an
// agent made without a card that a person may want to take back, with what takes it back.
// Framework-free.

/** How the web takes a change back: the storage service's restore or delete, or the workspace Guide's restore. */
export type ActionUndo =
  | { kind: 'restore'; nodeId: string; version: number }
  | { kind: 'delete'; nodeId: string }
  | { kind: 'instructions'; scope: 'workspace'; version: number };

export type ActionTool = 'restore_version' | 'create_task' | 'update_task' | 'update_instructions' | 'generate_image';

/** The image a generate_image line shows a preview of (contracts/model-routing.md, "Images"). */
export interface ActionImage {
  nodeId: string;
  mediaType: string;
  /** Bytes. */
  size: number;
  width: number | null;
  height: number | null;
}

/** `action.done`'s data. `text` is one plain line, ready to show. */
export interface ActionDone {
  tool: ActionTool;
  text: string;
  /** The workspace path the change was made to; null for the workspace's Guide. */
  path: string | null;
  /** Null when nothing can take it back (a first version, say). */
  undo: ActionUndo | null;
  /** generate_image's: the image made, for its preview. */
  image?: ActionImage;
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

/**
 * "Generated hero.png", undone by deleting the file it made, or by restoring the version it
 * replaced at a path that held one (saveTo). An image in the chat's own files has no Undo: the
 * workspace's file actions don't reach a chat's private root.
 */
export function generatedImageNotice(saved: { path: string; nodeId: string; created: boolean; before: number | null; chatFiles: boolean; image: Omit<ActionImage, 'nodeId'> }): ActionDone {
  const undo: ActionUndo | null = saved.chatFiles ? null : saved.created ? { kind: 'delete', nodeId: saved.nodeId } : saved.before ? { kind: 'restore', nodeId: saved.nodeId, version: saved.before } : null;
  return { tool: 'generate_image', text: `Generated ${fileName(saved.path)}`, path: saved.path, undo, image: { nodeId: saved.nodeId, ...saved.image } };
}

const ACTION_TOOLS: readonly string[] = ['restore_version', 'create_task', 'update_task', 'update_instructions', 'generate_image'];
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

const side = (value: unknown): number | null => (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 100_000 ? (value as number) : null);

/** A generate_image line's image as stored: an image's node, its media type and size, or nothing. */
function cleanImage(value: unknown): ActionImage | null {
  if (!value || typeof value !== 'object') return null;
  const image = value as Record<string, unknown>;
  if (typeof image.nodeId !== 'string' || !UUID.test(image.nodeId)) return null;
  if (typeof image.mediaType !== 'string' || !/^image\/(png|jpeg|webp)$/.test(image.mediaType)) return null;
  const size = Number.isInteger(image.size) && (image.size as number) >= 0 ? (image.size as number) : null;
  if (size === null) return null;
  return { nodeId: image.nodeId, mediaType: image.mediaType, size, width: side(image.width), height: side(image.height) };
}

/** `action.done`'s data as stored: its known fields only, or null when it isn't one. */
export function cleanActionDone(data: Record<string, unknown>): ActionDone | null {
  if (typeof data.tool !== 'string' || !ACTION_TOOLS.includes(data.tool)) return null;
  const text = typeof data.text === 'string' ? data.text.trim().slice(0, 300) : '';
  if (!text) return null;
  const path = typeof data.path === 'string' && data.path.startsWith('/') ? data.path.slice(0, 4096) : null;
  const image = data.tool === 'generate_image' ? cleanImage(data.image) : null;
  return { tool: data.tool as ActionTool, text, path, undo: cleanUndo(data.undo), ...(image ? { image } : {}) };
}
