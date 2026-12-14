import { useCallback, useState } from "react";
import { readStored, writeStored } from "@/lib/local-storage";

/*
 * What a record block has become: the file it was saved to, the tasks made from it. Kept per
 * answer and block in this browser's local storage (lib/local-storage.ts, the useStoredState
 * pattern features/tasks/properties-width.ts uses): saved state is per browser for now, so
 * another device, or another reader of a shared chat, sees the block unsaved. The answer's own
 * message id doesn't reach the Markdown renderer, so a block is known by its chat and a hash of
 * its text: the same block in the same chat is the same record.
 */

export interface RecordSavedFile {
  nodeId: string;
  /** Its path without the leading slash: "Private/renewal-terms-for-next-year.md". */
  path: string;
}

export interface RecordState {
  file?: RecordSavedFile;
  /** Keys of the tasks made from it: ["MKT-12", "MKT-13"]. */
  tasks?: string[];
}

export const RECORD_STATE_PREFIX = "otterflo.chats.records";

/** FNV-1a, 32 bits, as 8 hex digits: short and stable, not a security hash. */
export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** The storage key of one block: its workspace, its chat ("none" outside one) and its text's hash. */
export function recordStateKey(scope: { workspaceId: string; chatId: string | null }, blockText: string): string {
  return `${RECORD_STATE_PREFIX}.${scope.workspaceId}.${scope.chatId ?? "none"}.${textHash(blockText.trim())}`;
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Whether a stored value is a record's state (anything else reads as unsaved). */
export function isRecordState(value: unknown): value is RecordState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { file, tasks } = value as Record<string, unknown>;
  if (file !== undefined) {
    if (typeof file !== "object" || file === null) return false;
    const { nodeId, path } = file as Record<string, unknown>;
    if (!isString(nodeId) || !isString(path)) return false;
  }
  if (tasks !== undefined && !(Array.isArray(tasks) && tasks.every(isString))) return false;
  return true;
}

const EMPTY: RecordState = {};

/**
 * A block's state and its setter, kept in this browser. Like useStoredState, except that it
 * writes only when the state changes: every record an answer shows would otherwise leave an
 * empty entry behind.
 */
export function useRecordState(key: string): [RecordState, (next: RecordState | ((previous: RecordState) => RecordState)) => void] {
  const [stored, setStored] = useState<{ key: string; value: RecordState }>(() => ({ key, value: readStored(key, EMPTY, isRecordState) }));
  const current = stored.key === key ? stored.value : readStored(key, EMPTY, isRecordState);
  const set = useCallback(
    (next: RecordState | ((previous: RecordState) => RecordState)) =>
      setStored((previous) => {
        const base = previous.key === key ? previous.value : readStored(key, EMPTY, isRecordState);
        const value = typeof next === "function" ? next(base) : next;
        writeStored(key, value.file || value.tasks?.length ? value : undefined);
        return { key, value };
      }),
    [key],
  );
  return [current, set];
}
