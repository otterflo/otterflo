import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AiChat02Icon,
  ArrowUpRight01Icon,
  Delete02Icon,
  FolderMoveToIcon,
  HugeiconsIcon,
  Link01Icon,
  PencilEdit02Icon,
  SmileIcon,
  StarIcon,
  StarOffIcon,
  UserMultipleIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { useLeaveDeleted } from "@/features/files/after-delete";
import { DeleteDialog } from "@/features/files/delete-dialog";
import { displayName } from "@/features/files/display-name";
import { MoveDialog, RenameDialog } from "@/features/files/editor/file-menu";
import { isPrivateRootId } from "@/features/files/my-files";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { FolderIconDialog } from "@/features/icons";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode } from "@/lib/tree/tree-state";
import { whyAgentsCant } from "../agents-can";
import type { DesignEntry } from "./list";
import { givesKeyboardBack, TeamItems, useMoveToTeam, useWritableTeams } from "./to-team";

/*
 * What a person can do with a design without opening it: the menu of its picture on the wall and of its
 * row in the side panel, in the order of an open file's own ···. An open design's ··· has the same at its
 * end (../open-menu.tsx). The dialogs stay with the page or the panel, because the menu is gone by then.
 */

type DesignDialog = "icon" | "rename" | "move" | "delete";

/** A design by its folder and its name. */
export type NamedDesign = Pick<DesignEntry, "node" | "stem" | "isKit">;

/** With a team it moves the design into that team's folder, and only asks when that ends sharing it. */
export type OpenDesignDialog = (dialog: DesignDialog, design: NamedDesign, team?: Team) => void;

/** The dialogs, once for a page or a panel: `dialogs` goes anywhere in it, `openDialog` to the menu's items. */
export function useDesignDialogs(): { openDialog: OpenDesignDialog; dialogs: ReactNode } {
  const state = useTreeState();
  const actions = useFileActions();
  const leave = useLeaveDeleted();
  const { byRoot } = useTeamsByRoot();
  const [open, setOpen] = useState<{ dialog: DesignDialog; node: TreeNode; name: string } | null>(null);
  const { move, question } = useMoveToTeam();
  const moveNow = useRef(move);
  moveNow.current = move;
  const openDialog = useMemo<OpenDesignDialog>(
    () => (dialog, design, team) => (team ? moveNow.current({ id: design.node.id, name: design.stem }, team) : setOpen({ dialog, node: design.node, name: design.stem })),
    [],
  );
  const close = () => setOpen(null);
  const of = (dialog: DesignDialog) => (open?.dialog === dialog ? open.node : null);
  const rootId = open?.node.rootId ?? "";
  const dialogs = (
    <>
      <FolderIconDialog folder={of("icon") ? { id: open!.node.id, name: open!.name, folder: false } : null} onClose={close} />
      <RenameDialog node={of("rename")} onClose={close} />
      <MoveDialog node={of("move")} onClose={close} />
      <DeleteDialog
        node={of("delete")}
        label={open ? displayName(open.node, state) : ""}
        teamName={isPrivateRootId(rootId) ? null : (byRoot.get(rootId)?.name ?? getNode(state, rootId)?.name ?? "")}
        onClose={close}
        onDelete={async (gone) => {
          if (!(await actions.remove(gone.id))) return;
          close();
          leave(gone);
        }}
      />
      {question}
    </>
  );
  return { openDialog, dialogs };
}

/**
 * One menu for all the designs in it, each marked with its id as `data-design`: it opens with a right
 * click, with a long press, with the keyboard's menu key and from a design's ··· (`openRowMenu`).
 * `children` draws the designs, and gets the id of the one whose menu is open.
 */
export function DesignsMenu({
  find,
  onAsk,
  openDialog,
  render,
  children,
}: {
  find: (designId: string) => DesignEntry | undefined;
  onAsk: (design: DesignEntry) => void;
  openDialog: OpenDesignDialog;
  /** What holds them: a list, or a part of the side panel. */
  render: ReactElement<HTMLAttributes<HTMLElement>>;
  children: (openId: string | null) => ReactNode;
}) {
  const [menu, setMenu] = useState<{ design: DesignEntry; open: boolean } | null>(null);
  const under = useRef<string | null>(null);
  // What was picked takes the keyboard with it: to the message box, or into a dialog.
  const takesFocus = useRef(false);
  const note = ({ target }: SyntheticEvent) => {
    under.current = (target as Element).closest<HTMLElement>("[data-design]")?.dataset.design ?? null;
  };
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) takesFocus.current = false;
        // While it closes, it goes on showing what it was about.
        const design = open ? find(under.current ?? "") : menu?.design;
        setMenu(design ? { design, open } : null);
      }}
    >
      <ContextMenuTrigger
        render={render}
        onPointerDownCapture={note}
        onContextMenuCapture={note}
        onContextMenu={(event: MouseEvent & { preventBaseUIHandler?: () => void }) => {
          if (!find(under.current ?? "")) event.preventBaseUIHandler?.();
        }}
      >
        {children(menu?.open ? menu.design.node.id : null)}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56" finalFocus={() => !takesFocus.current && givesKeyboardBack()}>
        {menu ? (
          <DesignMenuItems
            design={menu.design}
            onAsk={(design) => {
              takesFocus.current = true;
              onAsk(design);
            }}
            openDialog={(dialog, design, team) => {
              takesFocus.current = !team;
              openDialog(dialog, design, team);
            }}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The items by themselves. Without `openDialog` it is the menu of a brand kit that is open: then there is no Open. */
export function DesignMenuItems({ design, onAsk, openDialog }: { design: DesignEntry; onAsk: (design: DesignEntry) => void; openDialog?: OpenDesignDialog }) {
  const navigate = useNavigate();
  return (
    <>
      {openDialog ? <MenuItem icon={ArrowUpRight01Icon} label="Open" onClick={() => void navigate(at.design(design.node))} /> : null}
      <MenuItem icon={AiChat02Icon} label="Ask about this" onClick={() => onAsk(design)} />
      <DropdownMenuSeparator />
      <WholeDesignItems design={design} openDialog={openDialog} />
    </>
  );
}

/** What can be done with a design as a whole, open or not. Without `openDialog`, only what changes nothing about it. */
export function WholeDesignItems({ design, openDialog }: { design: NamedDesign; openDialog?: OpenDesignDialog }) {
  const { node } = design;
  const { workspace } = useActiveWorkspace();
  const canWrite = useCanWrite()(node.rootId, node.id);
  const isOwn = whyAgentsCant(useTreeState(), node.rootId)?.isOwn;
  const teams = useWritableTeams();
  const favorite = useFavorites(workspace.id);
  const { toggle } = useFavoriteActions(workspace.id);
  const starred = favorite.isFavorite({ kind: "node", id: node.id });
  const copyLink = () =>
    void navigator.clipboard
      .writeText(urlIn(workspace.slug, at.design(node)))
      .then(() => toast.success("Link copied"))
      .catch(() => toast.error("Couldn't copy the link"));
  // A brand kit is found by its folder's name and place, so those stay as they are here.
  const change = design.isKit ? null : openDialog;
  return (
    <>
      {change ? <MenuItem icon={SmileIcon} label="Change icon" disabled={!canWrite} onClick={() => change("icon", design)} /> : null}
      <MenuItem
        icon={starred ? StarOffIcon : StarIcon}
        label={starred ? "Remove from Favorites" : "Add to Favorites"}
        onClick={() => toggle({ kind: "node", id: node.id, name: design.stem }, starred)}
      />
      <MenuItem icon={Link01Icon} label="Copy link" onClick={copyLink} />
      {change ? (
        <>
          <DropdownMenuSeparator />
          <MenuItem icon={PencilEdit02Icon} label="Rename" disabled={!canWrite} onClick={() => change("rename", design)} />
          <MenuItem icon={FolderMoveToIcon} label="Move to…" disabled={!canWrite} onClick={() => change("move", design)} />
          {isOwn && teams.length > 0 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.5} />
                <span className="flex-1">Move to a team folder</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-[min(22rem,var(--available-height))] w-56">
                <TeamItems teams={teams} onPick={(team) => change("move", design, team)} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          <DropdownMenuSeparator />
          <MenuItem icon={Delete02Icon} label="Delete" disabled={!canWrite} destructive onClick={() => change("delete", design)} />
        </>
      ) : null}
    </>
  );
}

/** One line of a design's menus. */
export function MenuItem({
  icon,
  label,
  shortcut,
  disabled,
  destructive,
  onClick,
}: {
  icon: IconSvgElement;
  label: string;
  /** It only says the key; whoever draws what it does listens for it. */
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <DropdownMenuItem disabled={disabled} variant={destructive ? "destructive" : undefined} onClick={onClick}>
      <HugeiconsIcon icon={icon} strokeWidth={1.5} />
      {label}
      {shortcut ? <DropdownMenuShortcut>{formatShortcut(shortcut)}</DropdownMenuShortcut> : null}
    </DropdownMenuItem>
  );
}
