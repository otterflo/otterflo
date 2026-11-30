import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  Comment01Icon,
  Cursor01Icon,
  HashtagIcon,
  HugeiconsIcon,
  Image01Icon,
  SquareIcon,
  TextIcon,
  ZoomInIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ReactNode } from "react";
import type { DesignTool } from "../extensions";
import { formatZoom, ZOOM_PRESETS } from "./geometry";

/*
 * The design toolbar (W105): the tools with their keys, the zoom menu, and at the right the
 * plug-ins' actions (Present, Export).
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
  compact = false,
  tool,
  onTool,
  readOnly,
  zoom,
  onZoom,
  actions,
}: {
  /** A narrow panel: the tools' key chips go, so the actions keep their room. */
  compact?: boolean;
  tool: DesignTool;
  onTool: (tool: DesignTool) => void;
  readOnly: boolean;
  zoom: number;
  onZoom: (action: "in" | "out" | "fit" | "selection" | number) => void;
  actions: ReactNode;
}) {
  return (
    <div role="toolbar" aria-label="Design tools" className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border bg-background px-2">
      {TOOLS.map((each) => {
        const active = tool === each.tool;
        const disabled = readOnly && each.tool !== "move" && each.tool !== "comment";
        return (
          <Tooltip key={each.tool}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={each.label}
                  aria-pressed={active}
                  disabled={disabled}
                  onClick={() => onTool(each.tool)}
                  className={cn(
                    "flex h-7 shrink-0 items-center gap-1.25 rounded-sm pr-1.25 pl-1.5 text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40 disabled:hover:bg-transparent",
                    active && "bg-tint text-primary hover:bg-tint focus-visible:bg-tint-hover dark:text-link",
                  )}
                />
              }
            >
              <HugeiconsIcon icon={each.icon} strokeWidth={1.5} className="size-4" />
              {compact ? null : (
                <Kbd keys={each.keys} size="sm" variant="quiet" className={cn(active && "bg-background text-primary dark:bg-white/12 dark:text-link")} />
              )}
            </TooltipTrigger>
            <TooltipContent>{each.label}</TooltipContent>
          </Tooltip>
        );
      })}
      <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="Zoom"
              className="flex h-7 shrink-0 items-center gap-1.25 rounded-sm pr-1.25 pl-1.75 text-xs font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"
            />
          }
        >
          <HugeiconsIcon icon={ZoomInIcon} strokeWidth={1.5} className="size-4" />
          <span className="w-8 text-left tabular-nums">{formatZoom(zoom)}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
          {compact ? null : <Kbd keys="shift+1" size="sm" variant="quiet" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onZoom("in")}>
              Zoom in
              <DropdownMenuShortcut>⌘+</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZoom("out")}>
              Zoom out
              <DropdownMenuShortcut>⌘−</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZoom("fit")}>
              Zoom to fit
              <DropdownMenuShortcut>⇧1</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZoom("selection")}>
              Zoom to selection
              <DropdownMenuShortcut>⇧2</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {ZOOM_PRESETS.map((preset) => (
              <DropdownMenuItem key={preset} onClick={() => onZoom(preset)}>
                {formatZoom(preset)}
                {preset === 1 ? <DropdownMenuShortcut>⇧0</DropdownMenuShortcut> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="flex-1" />
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    </div>
  );
}
