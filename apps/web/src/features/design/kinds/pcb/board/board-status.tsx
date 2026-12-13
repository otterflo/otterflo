import type { CopperLayer, Point } from "@otterflo/pcb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { StatusBar, StatusBarGroup, StatusItem } from "@otterflo/ui/components/status-bar";
import { useSyncExternalStore } from "react";
import { GRIDS } from "../model/selection";
import type { CursorStore } from "../model/cursor";

/*
 * The Board view's status bar: the pointer in millimeters, then the grid (a menu), the layer the
 * Route tool draws on and whether drags snap (each a click away).
 */

export function BoardStatus({
  cursor,
  grid,
  onGrid,
  snapOn,
  onSnap,
  activeLayer,
  onActiveLayer,
}: {
  cursor: CursorStore;
  grid: number;
  onGrid(grid: number): void;
  snapOn: boolean;
  onSnap(on: boolean): void;
  activeLayer: CopperLayer;
  onActiveLayer(layer: CopperLayer): void;
}) {
  const point: Point | null = useSyncExternalStore(cursor.subscribe, cursor.get, cursor.get);
  const at = (v: number | undefined) => (v === undefined ? "–" : v.toFixed(2));
  return (
    <StatusBar className="h-7 bg-background tabular-nums">
      <StatusBarGroup>
        <StatusItem>
          X {at(point?.[0])}
          <span className="pl-2">Y {at(point?.[1])}</span>
          <span>mm</span>
        </StatusItem>
      </StatusBarGroup>
      <StatusBarGroup>
        <DropdownMenu>
          <DropdownMenuTrigger render={<StatusItem render={<button type="button" aria-label="Grid" />} />}>Grid {grid} mm</DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuGroup>
              <DropdownMenuRadioGroup value={String(grid)} onValueChange={(v) => onGrid(Number(v))}>
                {GRIDS.map((g) => (
                  <DropdownMenuRadioItem key={g} value={String(g)}>
                    {g} mm
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <StatusItem render={<button type="button" title="The layer the Route tool draws on (L)" onClick={() => onActiveLayer(activeLayer === "top" ? "bottom" : "top")} />}>
          {activeLayer === "top" ? "Front copper" : "Back copper"}
        </StatusItem>
        <StatusItem render={<button type="button" aria-pressed={snapOn} onClick={() => onSnap(!snapOn)} />}>{snapOn ? "Snap on" : "Snap off"}</StatusItem>
      </StatusBarGroup>
    </StatusBar>
  );
}
