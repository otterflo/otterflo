import { useSyncExternalStore } from "react";
import type { TaskStatus } from "./types";

/*
 * Which task dialogs are open, so a sidebar button, a column's "+", the C key and the ⌘K
 * palette all open the same ones.
 */

/** What a new task starts with: the team, project or column it was created from. */
export interface ComposerDefaults {
  teamId?: string;
  projectId?: string;
  status?: TaskStatus;
}

export interface TasksUiState {
  /** The quick composer (C), or null while closed. */
  quickCreate: ComposerDefaults | null;
  /** The new project dialog (W19), or null while closed. */
  createProject: { teamId?: string } | null;
}

let state: TasksUiState = { quickCreate: null, createProject: null };
const listeners = new Set<() => void>();

function set(patch: Partial<TasksUiState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export const tasksUi = {
  openQuickCreate: (defaults: ComposerDefaults = {}) => set({ quickCreate: defaults }),
  closeQuickCreate: () => set({ quickCreate: null }),
  openCreateProject: (defaults: { teamId?: string } = {}) => set({ createProject: defaults }),
  closeCreateProject: () => set({ createProject: null }),
};

/** The dialogs' state now: for tests and code outside React. */
export const tasksUiState = (): TasksUiState => state;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useTasksUi(): TasksUiState {
  return useSyncExternalStore(subscribe, () => state);
}
