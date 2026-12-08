/*
 * The Home side panel's sections (contracts/side-panel.md, "The side panel in the web app"):
 * which there are, their order and which are collapsed. Plain TypeScript; the order and the
 * collapsed list are the person's own, in their UI settings (./ui-settings.ts).
 */

/** A section's id, as UI settings keep it: `^[a-z][a-z0-9-]*$`, at most 40 characters. */
export type SectionId = string;

/** The sections the web app has, in their default order. Another stream adds its own by id (./registry.tsx). */
export const DEFAULT_SECTION_ORDER: readonly SectionId[] = ["favorites", "teamspaces", "shared", "private", "chats"];

/** At most this many ids in `order` and in `collapsed` (the API refuses more). */
export const MAX_SECTION_IDS = 24;

export const isSectionId = (value: unknown): value is SectionId => typeof value === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(value);

/**
 * The order to show, from the person's saved order and the sections the app knows, in their
 * default order. Ids the app doesn't know are skipped; a known section the saved order doesn't
 * name goes right after the nearest section before it in the default order that the saved order
 * names, else first.
 */
export function resolveOrder(saved: readonly SectionId[], known: readonly SectionId[]): SectionId[] {
  const knownSet = new Set(known);
  const order = dedupe(saved).filter((id) => knownSet.has(id));
  for (const [index, id] of known.entries()) {
    if (order.includes(id)) continue;
    const before = known
      .slice(0, index)
      .reverse()
      .find((other) => order.includes(other));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  }
  return order;
}

/**
 * The saved order after moving `id` by `delta` among the sections on screen (`visible`, in their
 * order). Hidden sections (Favorites with nothing starred) keep their places around them.
 */
export function moveBy(order: readonly SectionId[], visible: readonly SectionId[], id: SectionId, delta: -1 | 1): SectionId[] {
  const at = visible.indexOf(id);
  const neighbor = visible[at + delta];
  if (at < 0 || neighbor === undefined) return [...order];
  return delta < 0 ? moveBefore(order, id, neighbor) : moveBefore(order, neighbor, id);
}

/** The order with `id` placed right before `before` (`null`: last). */
export function moveBefore(order: readonly SectionId[], id: SectionId, before: SectionId | null): SectionId[] {
  if (id === before) return [...order];
  const rest = order.filter((other) => other !== id);
  const index = before === null ? -1 : rest.indexOf(before);
  if (index < 0) rest.push(id);
  else rest.splice(index, 0, id);
  return rest;
}

/** The collapsed list with `id` collapsed or opened. */
export function setCollapsed(collapsed: readonly SectionId[], id: SectionId, value: boolean): SectionId[] {
  const rest = collapsed.filter((other) => other !== id);
  return value ? [...rest, id].slice(-MAX_SECTION_IDS) : rest;
}

/**
 * Where a dragged section lands, from the pointer's height over the sections on screen: before
 * the first one whose middle is below it, else last. `rects` are the sections' tops and heights,
 * in order.
 */
export function dropBefore(
  sections: ReadonlyArray<{ id: SectionId; top: number; height: number }>,
  pointerY: number,
): SectionId | null {
  for (const section of sections) if (pointerY < section.top + section.height / 2) return section.id;
  return null;
}

function dedupe(ids: readonly SectionId[]): SectionId[] {
  return [...new Set(ids.filter(isSectionId))];
}
