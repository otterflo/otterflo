import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Button } from "@otterflo/ui/components/button";
import { DesignToolbar as ToolGroup, DesignToolButton } from "@otterflo/ui/components/first-light";
import { KeyTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  Comment01Icon,
  Cursor01Icon,
  HashtagIcon,
  HugeiconsIcon,
  Image01Icon,
  Layers01Icon,
  SlidersHorizontalIcon,
  SquareIcon,
  TextIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut, formatShortcut } from "@otterflo/ui/lib/shortcuts";
import type { ReactNode } from "react";
import type { DesignTool } from "../extensions";
import { formatZoom, ZOOM_PRESETS } from "./geometry";

/*
 * Keep keyboard hints in tooltips so the tools fit beside a chat. The plug-ins still own
 * the actions on the right (Present and Export).
 */

const TOOLS: Array<{ tool: DesignTool; label: string; icon: IconSvgElement; keys: string }> = [
  { tool: "move", label: "Move", icon: Cursor01Icon, keys: "v" },
  { tool: "frame", label: "Frame", icon: HashtagIcon, keys: "f" },
  { tool: "text", label: "Text", icon: TextIcon, keys: "t" },
  { tool: "rectangle", label: "Rectangle", icon: SquareIcon, keys: "r" },
  { tool: "image", label: "Image", icon: Image01Icon, keys: "shift+mod+k" },
  { tool: "comment", label: "Comment", icon: Comment01Icon, keys: "c" },
];

export function DesignToolbar({
  panels,
  tool,
  onTool,
  readOnly,
  zoom,
  onZoom,
  actions,
}: {
  panels?: { open: "layers" | "inspector" | null; toggle: (panel: "layers" | "inspector") => void };
  tool: DesignTool;
  onTool: (tool: DesignTool) => void;
  readOnly: boolean;
  zoom: number;
  onZoom: (action: "in" | "out" | "fit" | "selection" | number) => void;
  actions: ReactNode;
}) {
  return (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 bg-muted px-3 pt-3 pb-2 dark:bg-sidebar">
      {panels ? (
        <div className="flex items-center gap-1">
          <PanelButton label="Artboards and layers" icon={Layers01Icon} open={panels.open === "layers"} onClick={() => panels.toggle("layers")} />
          <PanelButton label="Inspector" icon={SlidersHorizontalIcon} open={panels.open === "inspector"} onClick={() => panels.toggle("inspector")} />
        </div>
      ) : null}
      <ToolGroup label="Design tools" className="gap-0.5 [&>span:first-child]:sr-only">
        {TOOLS.map((each) => (
          <KeyTooltip key={each.tool} keys={each.keys} label={each.label}>
            <DesignToolButton
              size="icon-lg"
              aria-label={each.label}
              aria-keyshortcuts={ariaKeyShortcut(each.keys)}
              aria-pressed={tool === each.tool}
              disabled={readOnly && each.tool !== "move" && each.tool !== "comment"}
              onClick={() => onTool(each.tool)}
              className="aria-pressed:bg-tint aria-pressed:text-tint-foreground"
            >
              <HugeiconsIcon icon={each.icon} strokeWidth={1.5} aria-hidden />
            </DesignToolButton>
          </KeyTooltip>
        ))}
      </ToolGroup>
      <div className="flex shrink-0 items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" aria-label="Zoom" />}>
            <span className="min-w-8 text-right tabular-nums">{formatZoom(zoom)}</span>
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onZoom("in")}>
                Zoom in
                <DropdownMenuShortcut>{formatShortcut("mod+plus")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onZoom("out")}>
                Zoom out
                <DropdownMenuShortcut>{formatShortcut("mod+minus")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onZoom("fit")}>
                Zoom to fit
                <DropdownMenuShortcut>{formatShortcut("shift+1")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onZoom("selection")}>
                Zoom to selection
                <DropdownMenuShortcut>{formatShortcut("shift+2")}</DropdownMenuShortcut>
              </DropdownMenuItem>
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
          </DropdownMenuContent>
        </DropdownMenu>
        {actions}
      </div>
    </div>
  );
}

function PanelButton({ label, icon, open, onClick }: { label: string; icon: IconSvgElement; open: boolean; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} aria-expanded={open} onClick={onClick} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
