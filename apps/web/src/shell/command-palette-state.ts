import { createContext, useContext, useSyncExternalStore } from "react";
import { NO_FILTERS, type PaletteOpening } from "./commands";

export interface CommandPaletteControls {
  /** Opens the palette, optionally with a query typed in, filters chosen, or to search (the preview on). */
  open: (query?: string, options?: Partial<Omit<PaletteOpening, "query">>) => void;
  close: () => void;
}

export const CommandPaletteContext = createContext<CommandPaletteControls | null>(null);

/** Opens and closes the ⌘K palette. */
export function useCommandPalette(): CommandPaletteControls {
  const controls = useContext(CommandPaletteContext);
  if (!controls) throw new Error("useCommandPalette must be used inside the app frame.");
  return controls;
}

/** How the palette opens: `options` over the defaults (nothing typed, no filters, not to search). */
export function paletteOpening(query = "", options: Partial<Omit<PaletteOpening, "query">> = {}): PaletteOpening {
  return { query, filters: options.filters ?? NO_FILTERS, ask: options.ask ?? false, search: options.search ?? false };
}

/*
 * A palette to open from outside React: a `/search` link (features/search/route.ts) asks for one
 * before the router lands on Home, and the workspace's frame opens it once it's on screen, in the
 * workspace the link named.
 */

export interface PaletteRequest {
  /** The workspace's slug, from the address. */
  workspace: string;
  opening: PaletteOpening;
}

let pending: PaletteRequest | null = null;
const listeners = new Set<() => void>();

/** Asks the workspace's frame to open the palette. A newer request replaces one not yet opened. */
export function requestPalette(request: PaletteRequest): void {
  pending = request;
  for (const listener of listeners) listener();
}

/** The request for `workspace`, once: the frame opens it, and it's gone. */
export function takePaletteRequest(workspace: string): PaletteOpening | null {
  if (!pending || pending.workspace !== workspace) return null;
  const { opening } = pending;
  pending = null;
  return opening;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The request waiting, if any, for the frame to take. */
export function usePaletteRequest(): PaletteRequest | null {
  return useSyncExternalStore(subscribe, () => pending, () => null);
}
