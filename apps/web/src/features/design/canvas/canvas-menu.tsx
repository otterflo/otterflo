import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import {
  Add01Icon,
  AiChat02Icon,
  Comment01Icon,
  Copy01Icon,
  Cursor01Icon,
  Delete02Icon,
  FitToScreenIcon,
  PencilEdit02Icon,
  Share01Icon,
  SourceCodeIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { Fragment, useRef, useState, type ReactElement } from "react";
import { MenuItem } from "../designs/design-menu";
import type { CanvasPlace } from "../extensions";
import { byHandLabel } from "./by-hand";
import { giveKeyboardBack } from "./keyboard";

/*
 * What can be done with what lies on the canvas, where the pointer is: its own ···, with a right click or a
 * long press. That picks as a click does, so what has the ring is what the menu is about.
 */

export type CanvasAction = "ask" | "by-hand" | "comment" | "rename" | "duplicate" | "copy-html" | "export" | "delete" | "new-artboard" | "zoom-fit";

/** What was right-clicked: an artboard, or layers, picked by then, and the place of the click; or nothing. */
export type MenuTarget = { on: "artboard" | "layers"; artboard: string; place: CanvasPlace } | { on: "ground" };

/** What has a menu: all of the above, and an artboard as it stands small in the strip (./frame-strip.tsx). */
type MenuOn = MenuTarget["on"] | "small";

const MENUS: Record<MenuOn, CanvasAction[][]> = {
  artboard: [["ask", "by-hand", "comment"], ["rename", "duplicate", "copy-html", "export"], ["delete"]],
  layers: [["ask", "by-hand", "comment"], ["duplicate", "copy-html"], ["delete"]],
  ground: [["by-hand", "new-artboard", "zoom-fit"]],
  small: [["ask"], ["rename", "duplicate", "export"], ["delete"]],
};

const EDITS: ReadonlySet<CanvasAction> = new Set<CanvasAction>(["rename", "duplicate", "delete", "new-artboard"]);

/** What a menu has, in its groups. Someone who can only read gets what changes nothing. */
export function canvasActions(on: MenuOn, canEdit: boolean): CanvasAction[][] {
  return MENUS[on].map((group) => group.filter((action) => canEdit || !EDITS.has(action))).filter((group) => group.length > 0);
}

const ITEMS: Record<Exclude<CanvasAction, "by-hand" | "ask">, { label: string; icon: IconSvgElement; keys?: string }> = {
  comment: { label: "Comment here", icon: Comment01Icon },
  rename: { label: "Rename", icon: PencilEdit02Icon },
  duplicate: { label: "Duplicate", icon: Copy01Icon, keys: "mod+d" },
  "copy-html": { label: "Copy as HTML", icon: SourceCodeIcon },
  export: { label: "Export", icon: Share01Icon },
  delete: { label: "Delete", icon: Delete02Icon, keys: "backspace" },
  "new-artboard": { label: "New artboard", icon: Add01Icon },
  "zoom-fit": { label: "Zoom to fit", icon: FitToScreenIcon, keys: "shift+1" },
};

export function CanvasMenuItems({
  on,
  canEdit,
  ask,
  byHand = false,
  onAction,
}: {
  on: MenuOn;
  canEdit: boolean;
  /** What asking about it is called: "Ask for a change". */
  ask: string;
  /** The tools show already. */
  byHand?: boolean;
  onAction: (action: CanvasAction) => void;
}) {
  return canvasActions(on, canEdit).map((group, index) => (
    <Fragment key={group[0]}>
      {index > 0 ? <DropdownMenuSeparator /> : null}
      {group.map((action) => {
        const { label, icon, keys } =
          action === "ask"
            ? { label: ask, icon: AiChat02Icon, keys: "/" }
            : action === "by-hand"
              ? { label: byHandLabel(byHand, canEdit), icon: Cursor01Icon, keys: "e" }
              : ITEMS[action];
        // The canvas's keys are about what is picked there, not about an artboard in the strip.
        return <MenuItem key={action} icon={icon} label={label} shortcut={on === "small" ? undefined : keys} destructive={action === "delete"} onClick={() => onAction(action)} />;
      })}
    </Fragment>
  ));
}

/** Around the canvas. */
export function CanvasMenu({
  find,
  disabled,
  canEdit,
  ask,
  byHand,
  onAction,
  children,
}: {
  /** What the press that asks for the menu was on, picked now. Null for something with no menu. */
  find: (event: Event) => MenuTarget | null;
  /** A text or a name is being typed: it keeps the browser's own menu, to paste and to spell. */
  disabled: boolean;
  canEdit: boolean;
  ask: string;
  byHand: boolean;
  onAction: (action: CanvasAction, target: MenuTarget) => void;
  /** The canvas's own element. */
  children: ReactElement<Record<string, unknown>>;
}) {
  const [target, setTarget] = useState<MenuTarget | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  return (
    <ContextMenu
      disabled={disabled}
      onOpenChange={(open, details) => {
        if (!open) return;
        const next = find(details.event);
        if (next) setTarget(next);
        else details.cancel();
      }}
      onOpenChangeComplete={(open) => {
        // Unless what was chosen has taken the keyboard, a name to type or a comment to write, it goes on from the canvas.
        const active = document.activeElement;
        if (!open && (!active || active === document.body || active.closest("[role=menu]"))) giveKeyboardBack(canvas.current);
      }}
    >
      <ContextMenuTrigger ref={canvas} render={children} />
      <ContextMenuContent className="w-52" finalFocus={false}>
        {target ? <CanvasMenuItems on={target.on} canEdit={canEdit} ask={ask} byHand={byHand} onAction={(action) => onAction(action, target)} /> : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
