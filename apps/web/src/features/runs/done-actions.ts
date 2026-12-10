/*
 * What an agent did on its own that can be undone (`action.done`, contracts/agent-runs.md,
 * "Events"): a restore, a task it made or changed, a Guide it changed, an image it made
 * (contracts/model-routing.md, "Images"). Runs in Auto do these without a card, so the run shows
 * each as one line with Undo. Plain functions, tested on their own.
 */

/** The tools whose calls come back as `action.done`. */
export const DONE_TOOLS = ["restore_version", "create_task", "update_task", "update_instructions", "generate_image"] as const;
export type DoneTool = (typeof DONE_TOOLS)[number];

/**
 * How to undo it: bring back a file's version (a restore, a task's change, a team's Guide, which is
 * a file), delete the file a task was made in, or bring back the workspace Guide's version.
 */
export type DoneUndo = { kind: "restore"; nodeId: string; version: number } | { kind: "delete"; nodeId: string } | { kind: "instructions"; scope: "workspace"; version: number };

/** The image a generate_image line shows small, under its words. */
export interface DoneImage {
  nodeId: string;
  mediaType: string;
  /** Bytes. */
  size: number;
  width: number | null;
  height: number | null;
}

export interface DoneAction {
  /** The event's seq: one line per event. */
  seq: number;
  tool: DoneTool;
  /** One plain line, ready to show: "Restored pricing.md to version 12". */
  text: string;
  path: string | null;
  undo: DoneUndo | null;
  /** generate_image's: the image it made. */
  image?: DoneImage;
}

type Data = Record<string, unknown>;

const nonEmpty = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const version = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);

function parseUndo(value: unknown): DoneUndo | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Data;
  switch (data.kind) {
    case "restore": {
      const nodeId = nonEmpty(data.nodeId);
      const to = version(data.version);
      return nodeId && to !== null && to > 0 ? { kind: "restore", nodeId, version: to } : null;
    }
    case "delete": {
      const nodeId = nonEmpty(data.nodeId);
      return nodeId ? { kind: "delete", nodeId } : null;
    }
    case "instructions": {
      const to = version(data.version);
      return data.scope === "workspace" && to !== null ? { kind: "instructions", scope: "workspace", version: to } : null;
    }
    default:
      return null;
  }
}

const side = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null);

function parseImage(value: unknown): DoneImage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Data;
  const nodeId = nonEmpty(data.nodeId);
  const mediaType = nonEmpty(data.mediaType);
  if (!nodeId || !mediaType || !/^image\/(png|jpeg|webp)$/.test(mediaType) || typeof data.size !== "number" || !Number.isInteger(data.size) || data.size < 0) return null;
  return { nodeId, mediaType, size: data.size, width: side(data.width), height: side(data.height) };
}

/** An `action.done` event's data as a line, or null when it isn't one the contract describes. */
export function parseDoneAction(seq: number, raw: unknown): DoneAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Data;
  const tool = DONE_TOOLS.find((each) => each === data.tool);
  const text = nonEmpty(data.text);
  if (!tool || !text) return null;
  const image = tool === "generate_image" ? parseImage(data.image) : null;
  return { seq, tool, text, path: nonEmpty(data.path), undo: parseUndo(data.undo), ...(image ? { image } : {}) };
}

/** Images up to this size show as a preview under their line; bigger ones show the line alone. */
export const PREVIEW_BYTES = 8_000_000;

/** The chat whose own files a path is in ("/Chat files <chatId>/…"), or null: its preview reads with that chat's files token. */
export function chatOfFilesPath(path: string | null): string | null {
  const match = path ? /^\/Chat files ([0-9a-f-]{36})\//i.exec(path) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** What Undo uses: the workspace's file actions (which say when they fail), and the Guide's restore. */
export interface UndoDeps {
  restore(nodeId: string, version: number): Promise<boolean>;
  remove(nodeId: string): Promise<boolean>;
  restoreInstructions(version: number): Promise<unknown>;
}

/** Undoes one thing an agent did. True once it is undone; false when it couldn't be (the action said why). Throws what the Guide's restore throws. */
export async function undoDone(undo: DoneUndo, deps: UndoDeps): Promise<boolean> {
  switch (undo.kind) {
    case "restore":
      return deps.restore(undo.nodeId, undo.version);
    case "delete":
      return deps.remove(undo.nodeId);
    case "instructions":
      await deps.restoreInstructions(undo.version);
      return true;
  }
}

/** A list of done lines with one more, in seq order, each seq once. */
export function withDoneAction(list: readonly DoneAction[], action: DoneAction): DoneAction[] {
  if (list.some((each) => each.seq === action.seq)) return [...list];
  return [...list, action].sort((a, b) => a.seq - b.seq);
}
