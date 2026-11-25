import { useMemo } from "react";
import { tasksApi } from "./api";
import { hasField, splitTaskText } from "./task-text";
import type { TaskCheck } from "./types";

/*
 * W71c: a raw-text edit that would break a task isn't saved. Before the editor saves a task file
 * whose front matter changed, it asks the API to read the text as the index would
 * (`POST /v1/workspaces/:id/tasks/check`). Text that doesn't read cleanly is held: the draft
 * stays, the bar says "Not saved", and the source view shows the problem with a fix.
 */

/** A save held back, and why. */
export interface TaskSaveHold {
  /** The text that wasn't saved. */
  text: string;
  /** The API's words for the problem. */
  error: string;
  /** The status can't be read: the fix is "Pick a status". */
  status: boolean;
  /** The last text that read cleanly (or was saved), for Undo. */
  lastGood: string;
}

export type TaskSaveCheck = (text: string, saved: string | undefined) => Promise<TaskSaveHold | null>;

/** Pure: whether a save needs the check. Edits that leave the front matter as saved can't break what reads. */
export function needsCheck(text: string, saved: string | undefined): boolean {
  if (saved === undefined) return true;
  return splitTaskText(text).head !== splitTaskText(saved).head;
}

/** Asks the API how a text reads at a path (`tasksApi.checkTask`); tests pass a fake. */
export type AskCheck = (path: string, text: string) => Promise<TaskCheck>;

/**
 * The check for a task file at `path`. It remembers the last text that read cleanly, for Undo.
 * It holds nothing when the API can't be asked (offline, or a server without the endpoint): the
 * index never hides a broken task, so the board and the task page still catch it.
 */
export function createTaskSaveCheck(ask: AskCheck, path: string): TaskSaveCheck {
  let lastGood: string | null = null;
  return async (text, saved) => {
    if (!needsCheck(text, saved)) {
      lastGood = text;
      return null;
    }
    let answer: TaskCheck;
    try {
      answer = await ask(path, text);
    } catch {
      return null;
    }
    if (!answer?.task || !answer.error) {
      lastGood = text;
      return null;
    }
    return {
      text,
      error: answer.error,
      status: (answer.fields?.status ?? null) === null && hasField(text, "status"),
      lastGood: lastGood ?? saved ?? text,
    };
  };
}

/** The check for a task file at `path`, or undefined for any other file. */
export function useTaskSaveGuard(workspaceId: string, path: string | null): TaskSaveCheck | undefined {
  return useMemo(
    () => (path ? createTaskSaveCheck((at, text) => tasksApi.checkTask(workspaceId, at, text), path) : undefined),
    [workspaceId, path],
  );
}
