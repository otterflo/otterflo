import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@otterflo/ui/components/dropdown-menu";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { formatZoom, ZOOM_PRESETS } from "./geometry";

export type ZoomTo = "in" | "out" | "fit" | "selection" | number;

const STEPS: Array<{ to: ZoomTo; label: string; keys: string }> = [
  { to: "in", label: "Zoom in", keys: "mod+plus" },
  { to: "out", label: "Zoom out", keys: "mod+minus" },
  { to: "fit", label: "Zoom to fit", keys: "shift+1" },
  { to: "selection", label: "Zoom to selection", keys: "shift+2" },
];

/** What the canvas can zoom to, in the tool row's menu and in the design's ···. In and out leave the menu open for the next step. */
export function ZoomItems({ onZoom }: { onZoom: (to: ZoomTo) => void }) {
  return (
    <>
      <DropdownMenuGroup>
        {STEPS.map(({ to, label, keys }) => (
          <DropdownMenuItem key={to} closeOnClick={to !== "in" && to !== "out"} onClick={() => onZoom(to)}>
            {label}
            <DropdownMenuShortcut>{formatShortcut(keys)}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {ZOOM_PRESETS.map((preset) => (
          <DropdownMenuItem key={preset} onClick={() => onZoom(preset)}>
            {formatZoom(preset)}
            {preset === 1 ? <DropdownMenuShortcut>{formatShortcut("shift+0")}</DropdownMenuShortcut> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  );
}
