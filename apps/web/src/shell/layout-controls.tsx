import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useLayoutState, type LayoutPreset, type PanelControl, type PanelPlace } from "./layout-store";

/*
 * The title bar's right side (W78): the layout menu, then one button per panel the page can show
 * or hide. A panel's part of the icon is filled while it's showing. Buttons for panels the page
 * doesn't have are left out, not greyed.
 */

const button =
  "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground";

/** A window of three columns, with one filled while its panel shows (16px, on a 20 grid). */
export function PanelGlyph({ place, on }: { place: PanelPlace; on: boolean }) {
  const fill = { side: "M3.5 4.5h4v11h-4z", middle: "M8 4.5h4.5v11H8z", right: "M12.5 4.5h4v11h-4z" }[place];
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className="size-4">
      <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.75 4v12M12.25 4v12" stroke="currentColor" strokeWidth="1.5" opacity={place === "middle" || on ? 1 : 0.55} />
      {on ? <path d={fill} fill="currentColor" opacity="0.9" /> : null}
    </svg>
  );
}

/** Four panes: the layout menu. */
function LayoutGlyph() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className="size-4">
      <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 4v12M3 10h14" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** A preset's panes as a small diagram: the side panel narrow, chat and file even. */
function PanesDiagram({ panes }: { panes: LayoutPreset["panes"] }) {
  const weights = panes.map((pane) => (pane === "side" ? 1 : 2));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let x = 1.5;
  return (
    <svg viewBox="0 0 30 20" fill="none" aria-hidden className="size-auto h-4 w-6 shrink-0 text-muted-foreground">
      <rect x="0.75" y="0.75" width="28.5" height="18.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
      {panes.map((pane, index) => {
        const width = (27 * (weights[index] ?? 1)) / total;
        const rect = (
          <rect
            key={index}
            x={x + 0.75}
            y="2.25"
            width={Math.max(width - 1.5, 1)}
            height="15.5"
            rx="1"
            fill="currentColor"
            opacity={pane === "file" ? 0.35 : pane === "chat" ? 0.65 : 0.2}
          />
        );
        x += width;
        return rect;
      })}
    </svg>
  );
}

function PanelButton({ control }: { control: PanelControl }) {
  const platform = useKbdPlatform();
  const verb = control.open ? "Hide" : "Show";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={`${verb} the ${control.label.toLowerCase()}`}
            aria-pressed={control.open}
            aria-keyshortcuts={control.shortcut ? formatShortcut(control.shortcut, platform) : undefined}
            onClick={control.toggle}
            className={button}
          />
        }
      >
        <PanelGlyph place={control.place} on={control.open} />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        {verb} {control.label.toLowerCase()}
        {control.shortcut ? <Kbd keys={control.shortcut} size="xs" variant="quiet" /> : null}
      </TooltipContent>
    </Tooltip>
  );
}

function LayoutMenu({ presets, sidePanel }: { presets: readonly LayoutPreset[]; sidePanel: PanelControl | null }) {
  const platform = useKbdPlatform();
  const layouts = presets.filter((preset) => preset.id !== "reset");
  const reset = presets.find((preset) => preset.id === "reset");
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger aria-label="Layout" className={button} />}>
          <LayoutGlyph />
        </TooltipTrigger>
        <TooltipContent>Layout</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        {layouts.map((preset) => (
          <DropdownMenuItem key={preset.id} onClick={preset.select}>
            <PanesDiagram panes={preset.panes} />
            <span className="flex-1">{preset.label}</span>
            {preset.active ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} className="text-foreground" /> : null}
          </DropdownMenuItem>
        ))}
        {sidePanel ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={sidePanel.toggle}>
              <PanesDiagram panes={["side", "chat", "file"]} />
              <span className="flex-1">Show the side panel</span>
              {sidePanel.open ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} className="text-foreground" /> : null}
              {sidePanel.shortcut ? <DropdownMenuShortcut>{formatShortcut(sidePanel.shortcut, platform)}</DropdownMenuShortcut> : null}
            </DropdownMenuItem>
          </>
        ) : null}
        {reset ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={reset.select}>
              <span className="w-6 shrink-0" />
              Reset layout
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The title bar's layout buttons for the page on screen. */
export function LayoutControls({ className }: { className?: string }) {
  const { sidePanel, panels, presets } = useLayoutState();
  if (!sidePanel && panels.length === 0) return null;
  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      {presets.length > 0 ? <LayoutMenu presets={presets} sidePanel={sidePanel} /> : null}
      {sidePanel ? <PanelButton control={sidePanel} /> : null}
      {panels.map((control) => (
        <PanelButton key={control.id} control={control} />
      ))}
    </div>
  );
}
