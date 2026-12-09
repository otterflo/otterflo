import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { paletteOpening, requestPalette } from "@/shell/command-palette-state";
import type { PaletteOpening } from "@/shell/commands";
import { at } from "@/lib/links";
import { validateSearchAddress, type SearchAddress } from "./search-state";

/*
 * `/search?q=&kind=&team=` (W45), from when Search was a page: it opens the ⌘K palette over Home
 * with the query typed and the filters chosen, to search (the preview on, in a wide window), and
 * asks about the query when the link says `ask=1`. The address never shows: the router lands on
 * Home, so Back doesn't come back to it. Old links without `/w/` get here too (lib/links.ts).
 */

/** How a `/search` address opens the palette. */
export function openingOfAddress(address: SearchAddress): PaletteOpening {
  return paletteOpening(address.q ?? "", {
    filters: { kind: address.kind ?? null, team: address.team ?? null },
    ask: Boolean(address.ask && address.q),
    search: true,
  });
}

/** `/w/{slug}/search`, under the workspace's route. */
export function searchRoute(parent: AnyRoute): AnyRoute {
  return createRoute({
    getParentRoute: () => parent,
    path: "/search",
    validateSearch: validateSearchAddress,
    beforeLoad: ({ search, params, preload }) => {
      const workspace = (params as { workspace?: string }).workspace ?? "";
      // Hovering a link preloads it: only a real visit opens the palette.
      if (!preload) requestPalette({ workspace, opening: openingOfAddress(search as SearchAddress) });
      throw redirect({ ...at.home(), params: { workspace }, replace: true });
    },
  });
}
