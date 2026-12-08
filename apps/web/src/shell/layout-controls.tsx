import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useLayoutState, type LayoutPreset, type PanelControl, type PanelPlace } from "./layout-store";

/*
 * The layout's buttons (W78), now that there is no title bar (2026-12-08): each panel's show and
 * hide button sits in a pane's own header (the side panel's at the right of its header, or at the
 * top of the activity bar while it's hidden; the chat's and the file panel's in the chat header
 * and the tab bar; the session's in the chat header on Chats), and the layout menu is the Layout
 * submenu of the workspace's ··· menu in Home's side panel. A panel's part of the icon is filled
 * while it's showing.
 */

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

/** What a panel's button says: "Hide the chat", "Show the file panel". */
export function panelToggleLabel(control: Pick<PanelControl, "label" | "open">): string {
  return `${control.open ? "Hide" : "Show"} the ${control.label.toLowerCase()}`;
}

/** A panel's show and hide button, in a pane's header: its glyph, and its name and key in the tooltip. The name says which it does (Hide or Show), so it isn't drawn pressed. */
export function PanelToggle({ control, className }: { control: PanelControl; className?: string }) {
  const platform = useKbdPlatform();
  const label = panelToggleLabel(control);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-keyshortcuts={control.shortcut ? formatShortcut(control.shortcut, platform) : undefined}
            onClick={control.toggle}
            className={cn("text-muted-foreground hover:text-foreground", className)}
          />
        }
      >
        <PanelGlyph place={control.place} on={control.open} />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        {label}
        {control.shortcut ? <Kbd keys={control.shortcut} size="xs" variant="quiet" /> : null}
      </TooltipContent>
    </Tooltip>
  );
}

/** The panel the open page registered under `id` (`session:` matches the Chats page's session, whichever run). */
export function usePanelControl(id: string): PanelControl | null {
  const { panels } = useLayoutState();
  return panels.find((panel) => panel.id === id || (id.endsWith(":") && panel.id.startsWith(id))) ?? null;
}

/**
 * The layout menu (W79) as a submenu, for the workspace's ··· menu: the layouts the open page
 * offers (Chat and file, File only, Chat only, Swap sides), showing the side panel (⌘B), and
 * Reset layout. Nothing while the page offers none (no file open).
 */
export function LayoutSubmenu() {
  const { presets, sidePanel } = useLayoutState();
  const platform = useKbdPlatform();
  if (presets.length === 0) return null;
  const layouts = presets.filter((preset) => preset.id !== "reset");
  const reset = presets.find((preset) => preset.id === "reset");
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <LayoutGlyph />
        Layout
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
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
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
