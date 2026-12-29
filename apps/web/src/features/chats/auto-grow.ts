/*
 * The composer's field grows with its text, up to about ten lines. Text wraps differently at each
 * width, so the field measures again whenever its width changes, not only when its text does: the
 * chat column can mount squeezed (a split view sizes its panes after the panes have measured), come
 * back after being hidden, be resized or swapped to the other side, or show another chat's tab. An
 * empty field uses its minimum height: its placeholder wraps in a narrow column too, but never grows it.
 * Plain functions, tested with stand-ins for the field and the browser's ResizeObserver.
 */

/** Past this height the field scrolls: ten lines of the large box. The small one's own `max-height` stops it at ten of its lines. */
export const MAX_FIELD_HEIGHT = 248;

/** What fitting reads and writes: a textarea, or a stand-in in tests. */
export interface GrowingField {
  readonly value: string;
  readonly scrollHeight: number;
  readonly style: { height: string };
}

/**
 * Sets the field's height for its text, up to `max`. Empty, it goes back to the height
 * its own `rows={1}` and minimum height give it, whatever its placeholder would need.
 */
export function fitField(field: GrowingField, max = MAX_FIELD_HEIGHT): void {
  if (!field.value) {
    field.style.height = "";
    return;
  }
  field.style.height = "auto";
  field.style.height = `${Math.min(field.scrollHeight, max)}px`;
}

/** The part of the browser's ResizeObserver this uses, so tests can stand in for it. */
export interface WidthObserver {
  observe(target: Element): void;
  disconnect(): void;
}
export type WidthObserverClass = new (callback: (entries: ReadonlyArray<{ contentRect: { width: number } }>) => void) => WidthObserver;

/**
 * Calls `changed` whenever the element's width changes, its first width included. Its height
 * changing (the field growing) doesn't count, and neither does a width of 0: a hidden field keeps
 * its height until it shows again. Returns the cleanup.
 */
export function onWidthChange(
  element: Element,
  changed: () => void,
  Observer: WidthObserverClass | undefined = globalThis.ResizeObserver as WidthObserverClass | undefined,
): () => void {
  if (!Observer) return () => undefined;
  let width: number | null = null;
  const observer = new Observer((entries) => {
    const next = entries.at(-1)?.contentRect.width;
    if (!next || next === width) return;
    width = next;
    changed();
  });
  observer.observe(element);
  return () => observer.disconnect();
}
