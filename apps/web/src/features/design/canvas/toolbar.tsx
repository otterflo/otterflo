import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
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
import { ariaKeyShortcut } from "@otterflo/ui/lib/shortcuts";
import type { DesignTool } from "../extensions";
import { formatZoom } from "./geometry";
import { ZoomItems, type ZoomTo } from "./zoom-items";

/*
 * The tools and the zoom, over the canvas while somebody edits by hand. The keys are in their tooltips, so
 * the row fits beside a chat. In a narrow window the zoom is only in the design's ···.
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
}: {
  panels?: { open: "layers" | "inspector" | null; toggle: (panel: "layers" | "inspector") => void };
  tool: DesignTool;
  onTool: (tool: DesignTool) => void;
  readOnly: boolean;
  zoom: number;
  onZoom: (to: ZoomTo) => void;
}) {
  return (
    <div className="@container/tools min-w-0 shrink-0 bg-canvas px-3 pt-3 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
                className="aria-pressed:bg-selected aria-pressed:text-foreground"
              >
                <HugeiconsIcon icon={each.icon} strokeWidth={1.5} aria-hidden />
              </DesignToolButton>
            </KeyTooltip>
          ))}
        </ToolGroup>
        <div className="flex shrink-0 items-center gap-1.5 @max-[22.5rem]/tools:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" aria-label="Zoom" />}>
              <span className="min-w-8 text-right tabular-nums">{formatZoom(zoom)}</span>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <ZoomItems onZoom={onZoom} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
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
