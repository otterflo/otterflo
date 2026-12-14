/*
 * The width of a task's Properties panel, at the right of its page: dragged by its left edge like
 * the side panel's right edge, one width for every task, kept per person (local storage).
 */

export const TASK_PROPERTIES_WIDTH = { default: 240, min: 200, max: 400 } as const;

export const TASK_PROPERTIES_WIDTH_KEY = "otterflo.tasks.properties-width";

export function clampTaskPropertiesWidth(width: number): number {
  if (!Number.isFinite(width)) return TASK_PROPERTIES_WIDTH.default;
  return Math.round(Math.min(Math.max(width, TASK_PROPERTIES_WIDTH.min), TASK_PROPERTIES_WIDTH.max));
}

/**
 * The width after a drag of `delta` pixels on the panel's left edge: the panel is at the right, so
 * dragging left (a negative delta) widens it.
 */
export function resizeTaskProperties(width: number, delta: number): number {
  return clampTaskPropertiesWidth(clampTaskPropertiesWidth(width) - delta);
}
