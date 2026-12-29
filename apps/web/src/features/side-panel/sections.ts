/*
 * The Home side panel's sections (contracts/side-panel.md, "The side panel in the web app"):
 * which there are, their order and which are collapsed. Plain TypeScript; the order and the
 * collapsed list are the person's own, in their UI settings (./ui-settings.ts).
 */

/** A section's id, as UI settings keep it: `^[a-z][a-z0-9-]*$`, at most 40 characters. */
export type SectionId = string;

/** The sections the web app has, in their default order. Another stream adds its own by id (./registry.ts). */
export const DEFAULT_SECTION_ORDER: readonly SectionId[] = ["chats", "favorites", "teamspaces", "shared", "private"];

/** At most this many ids in `order` and in `collapsed` (the API refuses more). */
export const MAX_SECTION_IDS = 64;

/** Home's side panel: its activity id. Its sections keep their bare ids in UI settings. */
export const HOME_PANEL = "files";

/**
 * Every activity's side panel sections, in their default order (2026-12-08: the same frame on
 * every activity). Home's own list is DEFAULT_SECTION_ORDER, which other streams add to through the
 * registry. Every id here, scoped by its activity, fits UI settings' one order list together.
 */
export const ACTIVITY_SECTION_ORDER: Readonly<Record<string, readonly SectionId[]>> = {
  design: ["favorites", "teamspaces", "shared", "private"],
  tasks: ["favorites", "teamspaces"],
  routines: ["on", "paused", "favorites", "teamspaces"],
  inbox: ["waiting", "done", "teamspaces"],
  plugins: ["teamspaces", "workspace", "yours"],
  chats: ["pinned", "recent", "shared", "archived", "teamspaces"],
  code: ["teamspaces"],
};

/**
 * A section's id in UI settings (one `order` and one `collapsed` list per person per workspace):
 * Home's sections by their own id, as before; another activity's prefixed with it, so each
 * activity's order and collapsed sections are its own ("design-teamspaces").
 */
export function panelSectionId(activity: string, id: SectionId): SectionId {
  return activity === HOME_PANEL ? id : `${activity}-${id}`;
}

/**
 * The saved order after an activity's sections move: the activity's ids in their new order, unless
 * that is its default order (then none, so the shared list stays short), then every other
 * activity's ids as they were.
 */
export function savedOrder(saved: readonly SectionId[], known: readonly SectionId[], next: readonly SectionId[]): SectionId[] {
  const others = saved.filter((id) => !known.includes(id));
  const isDefault = next.length === known.length && next.every((id, index) => id === known[index]);
  return [...(isDefault ? [] : next), ...others];
}

/** The collapsed list with every one of `known` collapsed (`open` false) or open, others' kept. */
export function setAllCollapsed(collapsed: readonly SectionId[], known: readonly SectionId[], open: boolean, foldedByDefault: readonly SectionId[] = []): SectionId[] {
  const others = collapsed.filter((id) => !known.includes(id));
  // A section folded by default is listed when it's open (`isCollapsed`).
  const listed = known.filter((id) => foldedByDefault.includes(id) === open);
  return [...others, ...listed].slice(-MAX_SECTION_IDS);
}

/**
 * Whether a section is folded: listed in `collapsed`, or, for one folded by default (Chats'
 * Archived), not listed: its id there means the person opened it. One list keeps both, so UI
 * settings need no new field.
 */
export function isCollapsed(collapsed: readonly SectionId[], id: SectionId, foldedByDefault = false): boolean {
  return collapsed.includes(id) !== foldedByDefault;
}

/** The collapsed list after the person folds (`fold` true) or opens a section. */
export function foldSection(collapsed: readonly SectionId[], id: SectionId, fold: boolean, foldedByDefault = false): SectionId[] {
  return setCollapsed(collapsed, id, fold !== foldedByDefault);
}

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
