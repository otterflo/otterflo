import { useEffect, useState, type RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, AtIcon, HugeiconsIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { AccessMenu, MakePrivateDialog, MyFilesItem, type AccessChoice, type MyFilesChoice } from "./access-menu";
import { useMenuPlace } from "./box-trigger";
import { UPLOAD_SHORTCUT } from "./keys";
import { WhereMenu, whereShown, whereWords, type WhereChoice } from "./where-menu";

/*
 * The message box's plus (docs/guide/files-and-chats.md, "The message box"): what can ride along with
 * a message, and what is picked less often than what stands in the row. Upload files opens the
 * computer's file picker, the same path as pasting and dropping (./draft-uploads.ts), with its key
 * (⌘U in the message field). Add files from the workspace starts the @ list (./mention.ts). Then where
 * it runs, who can see the chat, and Private files, which a small dot on the plus says are on.
 */
export function AddMenu({
  onUpload,
  onAddFiles,
  where = null,
  whereOpen = false,
  onWhereOpenChange,
  access = null,
  myFiles = null,
  returnFocus,
}: {
  onUpload: () => void;
  onAddFiles: () => void;
  where?: WhereChoice | null;
  /** Asked for from outside ("Start elsewhere" on a run its runner ended): the menu opens at its places. */
  whereOpen?: boolean;
  onWhereOpenChange?: (open: boolean) => void;
  access?: AccessChoice | null;
  myFiles?: MyFilesChoice | null;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const platform = useKbdPlatform();
  const [open, setOpen] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const menu = useMenuPlace(open);
  const shown = whereShown(where);

  // Taken as it is asked: from then on the menu opens and closes on its own.
  useEffect(() => {
    if (!whereOpen) return;
    setOpen(true);
    setPlacesOpen(true);
    onWhereOpenChange?.(false);
  }, [whereOpen, onWhereOpenChange]);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setPlacesOpen(false);
  };

  const label = ["Add files and more", shown ? `runs on ${whereWords(shown)}` : null, myFiles?.on ? "using your Private files" : null].filter(Boolean).join(", ");

  return (
    <>
      <DropdownMenu open={open} onOpenChange={changeOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                ref={menu.trigger}
                aria-label={label}
                className="relative flex size-8 shrink-0 items-center justify-center rounded-full pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1 bg-chip text-foreground transition-colors outline-none hover:bg-secondary-hover focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover"
              />
            }
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 @min-[600px]/composer:size-[18px] @min-[600px]/composer:[&_path]:[stroke-width:1.5]" />
            {myFiles?.on ? <span aria-hidden className="absolute top-0 right-0 size-2 rounded-full bg-primary ring-2 ring-card" /> : null}
          </TooltipTrigger>
          <TooltipContent>{myFiles?.on ? "Add files and more. Private files are on" : "Add files and more"}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side={menu.side} align="start" style={menu.style} className="w-[min(19rem,calc(100vw-1.5rem))]" finalFocus={returnFocus}>
          <DropdownMenuItem onClick={onUpload}>
            <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} />
            Upload files
            <DropdownMenuShortcut>{formatShortcut(UPLOAD_SHORTCUT, platform)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onAddFiles}>
            <HugeiconsIcon icon={AtIcon} strokeWidth={1.5} />
            Add files from the workspace
            <DropdownMenuShortcut>@</DropdownMenuShortcut>
          </DropdownMenuItem>
          {shown || access ? <DropdownMenuSeparator /> : null}
          <WhereMenu where={where} open={placesOpen} onOpenChange={setPlacesOpen} onPicked={() => changeOpen(false)} />
          {access ? <AccessMenu access={access} onMakePrivate={() => setConfirming(true)} /> : null}
          {myFiles ? (
            <>
              <DropdownMenuSeparator />
              <MyFilesItem myFiles={myFiles} />
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {access ? <MakePrivateDialog access={access} open={confirming} onOpenChange={setConfirming} /> : null}
    </>
  );
}
