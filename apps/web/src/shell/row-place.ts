import type { DropdownMenuContent } from "@otterflo/ui/components/dropdown-menu";
import { createContext, type ComponentProps } from "react";

/*
 * The workspace row (./workspace-row.tsx) runs under the left menu and the side panel. While the
 * side panel is hidden only the menu's column is left: the workspace's square stays in the row, and
 * the rest of it stacks above, in the column.
 */

/** Where a part of the workspace row is drawn. */
export type RowPlace = "row" | "column";
/** The same for a status, which features add without props (./registry.ts). */
export const RowPlaceContext = createContext<RowPlace>("row");

type Position = Pick<ComponentProps<typeof DropdownMenuContent>, "side" | "align" | "sideOffset">;

// Everything in the row stands in the middle of its 40, and in the column in the middle of its 70, so
// these are 6 past the line at that edge whatever the button's size.
const overTheRow: Position["sideOffset"] = ({ anchor }) => (40 - anchor.height) / 2 + 1 + 6;
const besideTheColumn: Position["sideOffset"] = ({ anchor }) => (70 - anchor.width) / 2 + 6;

/**
 * For a tooltip of the row that may be longer than its chip, such as a workspace's name of 64
 * characters: the words wrap. One line is as high as any other tooltip.
 */
export const LONG_TOOLTIP = "h-auto w-max max-w-72 py-[3px] wrap-anywhere whitespace-normal";

/** Where its menu or its list opens: over the row, or beside the column. `align` is the edge it keeps to over the row. */
export function rowMenuPosition(place: RowPlace, align: "start" | "end"): Position {
  return place === "row" ? { side: "top", align, sideOffset: overTheRow } : { side: "right", align: "end", sideOffset: besideTheColumn };
}
