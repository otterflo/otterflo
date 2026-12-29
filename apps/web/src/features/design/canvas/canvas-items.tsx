import { DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Add01Icon, Comment01Icon, Cursor01Icon, HugeiconsIcon, PlayIcon, Redo02Icon, SourceCodeIcon, Undo02Icon, ZoomInIcon } from "@otterflo/ui/lib/icons";
import { otherViewLabel, viewSwitchSpec } from "@/features/files/editor/view-switch";
import { MenuItem } from "../designs/design-menu";
import { PRESENT_SHORTCUT } from "../present/store";
import { byHandLabel } from "./by-hand";
import { formatZoom } from "./geometry";
import { ZoomItems, type ZoomTo } from "./zoom-items";

const VIEWS = viewSwitchSpec("design");

/** What the canvas can do, in the design's ···. The keys are the canvas's own (./keys.ts) and Present's. */
export function CanvasItems({
  canEdit,
  isEmpty,
  byHand,
  onByHand,
  html,
  onHtml,
  onComment,
  onPresent,
  undo,
  redo,
  onNewArtboard,
  zoom,
  onZoom,
}: {
  canEdit: boolean;
  /** No artboards yet. */
  isEmpty: boolean;
  /** The tools, the layers and the inspector show. */
  byHand: boolean;
  onByHand: () => void;
  /** The artboard shows as its HTML. */
  html: boolean;
  onHtml: () => void;
  onComment: () => void;
  onPresent: () => void;
  /** Null with nothing to take back. */
  undo: (() => void) | null;
  redo: (() => void) | null;
  onNewArtboard: () => void;
  zoom: number;
  onZoom: (to: ZoomTo) => void;
}) {
  return (
    <>
      <MenuItem icon={Cursor01Icon} label={byHandLabel(byHand, canEdit)} shortcut="e" onClick={onByHand} />
      <MenuItem icon={Comment01Icon} label="Comments" shortcut="c" onClick={onComment} />
      <MenuItem icon={SourceCodeIcon} label={otherViewLabel(VIEWS, html ? "source" : "rich")} shortcut={VIEWS.shortcut} disabled={isEmpty} onClick={onHtml} />
      <MenuItem icon={PlayIcon} label="Present" shortcut={PRESENT_SHORTCUT} disabled={isEmpty} onClick={onPresent} />
      <DropdownMenuSeparator />
      {canEdit ? (
        <>
          <MenuItem icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!undo} onClick={() => undo?.()} />
          <MenuItem icon={Redo02Icon} label="Redo" shortcut="shift+mod+z" disabled={!redo} onClick={() => redo?.()} />
          <MenuItem icon={Add01Icon} label="New artboard" onClick={onNewArtboard} />
        </>
      ) : null}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={isEmpty}>
          <HugeiconsIcon icon={ZoomInIcon} strokeWidth={1.5} />
          <span className="flex-1">Zoom</span>
          <DropdownMenuShortcut className="ml-0 tabular-nums">{formatZoom(zoom)}</DropdownMenuShortcut>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-52">
          <ZoomItems onZoom={onZoom} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
