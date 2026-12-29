/*
 * What an agent did on its own (`action.done`, contracts/agent-runs.md, "Events"): a restore, a
 * task it made or changed, a Guide it changed, an image it made (contracts/model-routing.md,
 * "Images"), a routine, the rules of an app account (contracts/plugins.md). Runs in Auto do most of
 * these without asking, so the run says each, with Undo where there is one. Plain functions, tested
 * on their own.
 */

import { guideChange, type Change } from "@/features/changes/change";
import type { OpenItem } from "@/shell/open-item";

/** The tools whose calls come back as `action.done`. */
export const DONE_TOOLS = ["restore_version", "create_task", "update_task", "update_instructions", "generate_image", "create_routine", "update_routine", "change_plugin_rules"] as const;
export type DoneTool = (typeof DONE_TOOLS)[number];

/** The tools whose thing isn't a file, and what it is. */
const ITEM_OF: Partial<Record<DoneTool, DoneItem["kind"]>> = { create_routine: "routine", update_routine: "routine", change_plugin_rules: "account" };

/**
 * What was there before: a file's version (a restore, a task's change, a team's Guide, which is a
 * file), no file at all where a task or an image was made, or the workspace Guide's version.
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

/**
 * What isn't a file: a routine, or an app account whose rules for agents changed (one action for each
 * rule). It has a name only for someone who may open it; the server tells nobody else.
 */
export interface DoneItem {
  kind: "routine" | "account";
  id: string;
  change: "created" | "changed";
  /** What it is called now. */
  name: string;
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
  /** What they made or changed, of the tools whose thing isn't a file. */
  item?: DoneItem;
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
      return data.scope === "workspace" && to !== null && to > 0 ? { kind: "instructions", scope: "workspace", version: to } : null;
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

function parseItem(value: unknown, kind: DoneItem["kind"] | undefined): DoneItem | null {
  if (!kind || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Data;
  const id = nonEmpty(data.id);
  const name = nonEmpty(data.name);
  if (data.kind !== kind || !id || !name || (data.change !== "created" && data.change !== "changed")) return null;
  return { kind, id, change: data.change, name };
}

/** The page it has. */
export const openItemOf = ({ kind, id, name }: DoneItem): OpenItem => (kind === "routine" ? { kind, routine: { id, name } } : { kind, account: { id } });

/**
 * An `action.done` event's data as a line, or null when it isn't one the contract describes. One about
 * something the reader can't open comes without words: it is null too, so nothing says it was there.
 */
export function parseDoneAction(seq: number, raw: unknown): DoneAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Data;
  const tool = DONE_TOOLS.find((each) => each === data.tool);
  const text = nonEmpty(data.text);
  if (!tool || !text) return null;
  const image = tool === "generate_image" ? parseImage(data.image) : null;
  const item = parseItem(data.item, ITEM_OF[tool]);
  return { seq, tool, text, path: nonEmpty(data.path), undo: parseUndo(data.undo), ...(image ? { image } : {}), ...(item ? { item } : {}) };
}

/** Images up to this size show as a preview under their line; bigger ones show the line alone. */
export const PREVIEW_BYTES = 8_000_000;

/** The chat whose own files a path is in ("/Chat files <chatId>/…"), or null: its preview reads with that chat's files token. */
export function chatOfFilesPath(path: string | null): string | null {
  const match = path ? /^\/Chat files ([0-9a-f-]{36})\//i.exec(path) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** What an agent did, as the change that Undo (features/changes) takes out again. Null when it can't be undone. */
export function changeOfDone({ undo, path }: DoneAction): Change | null {
  switch (undo?.kind) {
    case "restore":
      return { nodeId: undo.nodeId, path: path ?? "", kind: "changed", from: undo.version, to: null };
    case "delete":
      return { nodeId: undo.nodeId, path: path ?? "", kind: "made", from: null, to: null };
    case "instructions":
      return guideChange(undo.version);
    default:
      return null;
  }
}

/** A list of done lines with one more, in seq order, each seq once. */
export function withDoneAction(list: readonly DoneAction[], action: DoneAction): DoneAction[] {
  if (list.some((each) => each.seq === action.seq)) return [...list];
  return [...list, action].sort((a, b) => a.seq - b.seq);
}
