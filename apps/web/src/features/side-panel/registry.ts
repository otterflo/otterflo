import { useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { DEFAULT_SECTION_ORDER, type SectionId } from "./sections";

/*
 * The side panel's sections, by id (contracts/side-panel.md, "The side panel in the web app").
 * Each feature registers its own, once, when its module loads:
 *
 *   registerSidePanelSection({ id: "shared", label: "Shared with you", Body: SharedRows, useVisible: useHasShares });
 *
 * Registering an id again replaces the section. The header, collapsing, moving, dragging and the new dot are the
 * side panel's; a section draws only its rows.
 */

export interface SectionMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

export interface SidePanelSection {
  id: SectionId;
  /** The section's name, small and gray: "Favorites", "Teamspaces", "Private". */
  label: string;
  /** Drawn after the name: Private's lock. */
  labelIcon?: ReactNode;
  /** The rows. */
  Body: ComponentType;
  /** Whether it shows at all (Favorites only when something is starred). A hook; shown when left out. */
  useVisible?: () => boolean;
  /** The newest thing inside, in milliseconds, for the new dot while it is collapsed. A hook. */
  useLatest?: () => number | null;
  /** Its own new item, as + on the header and last in its ··· menu ("New teamspace", "New chat"). A hook. */
  useNewItem?: () => SectionMenuItem | null;
  /** More items for the section's ··· menu, after its own (Chats: Open Chats page). A hook. */
  useMenuItems?: () => readonly SectionMenuItem[];
  /** Folded until the person opens it (Chats' Archived). Its id in the collapsed list then means "opened". */
  defaultCollapsed?: boolean;
}

const sections = new Map<SectionId, SidePanelSection>();
const listeners = new Set<() => void>();
let snapshot: readonly SidePanelSection[] = [];

/** Adds a section, or replaces the one with its id. */
export function registerSidePanelSection(section: SidePanelSection): void {
  sections.set(section.id, section);
  snapshot = orderedSections();
  for (const listener of listeners) listener();
}

/** The registered sections, the built-in ones in their default order, then the rest as they came. */
function orderedSections(): SidePanelSection[] {
  const builtIn = DEFAULT_SECTION_ORDER.flatMap((id) => sections.get(id) ?? []);
  const others = [...sections.values()].filter((section) => !DEFAULT_SECTION_ORDER.includes(section.id));
  return [...builtIn, ...others];
}

export function sidePanelSections(): readonly SidePanelSection[] {
  return snapshot;
}

export function useSidePanelSections(): readonly SidePanelSection[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sidePanelSections,
    sidePanelSections,
  );
}
