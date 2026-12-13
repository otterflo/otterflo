import type { RefObject } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, AtIcon, HugeiconsIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { UPLOAD_SHORTCUT } from "./keys";

/*
 * The composer's "+" (docs/guide/files-and-chats.md, "The message box"): what can ride along with a
 * message. Upload files opens the computer's file picker, the same path as pasting and dropping
 * (./use-chat-uploads.ts), with its key (⌘U in the message field). Add files from the workspace
 * starts the @ list (./mention.ts). Files are the only kind @ and the API take in a message for
 * now.
 */

export function AddMenu({
  onUpload,
  uploadOff,
  onAddFiles,
  disabled,
  returnFocus,
}: {
  onUpload: () => void;
  /** Why files from the computer can't be added here, or null when they can. */
  uploadOff: string | null;
  onAddFiles: () => void;
  disabled?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const platform = useKbdPlatform();
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={<DropdownMenuTrigger disabled={disabled} aria-label="Add to the message" className={buttonVariants({ variant: "ghost", size: "icon" })} />}
        >
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>Add files</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="w-76" finalFocus={returnFocus}>
        <DropdownMenuItem disabled={uploadOff !== null} title={uploadOff ?? undefined} onClick={onUpload}>
          <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} />
          Upload files
          <DropdownMenuShortcut>{formatShortcut(UPLOAD_SHORTCUT, platform)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onAddFiles}>
          <HugeiconsIcon icon={AtIcon} strokeWidth={1.5} />
          Add files from the workspace
          <DropdownMenuShortcut>@</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
