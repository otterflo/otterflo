import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Archive02Icon,
  ArchiveArrowUpIcon,
  Delete02Icon,
  HugeiconsIcon,
  PinIcon,
  PinOffIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { chatGone } from "./beside/moves";
import {
  archiveChat,
  chatActions,
  type ChatAction,
  type ChatActionsContext,
  deleteChat,
  deleteChatText,
  pinChat,
  unarchiveChat,
  unpinChat,
} from "./chat-actions";

/*
 * A chat's menu items (contracts/product-api.md, "Pin, archive and delete"): Pin or Unpin,
 * Archive or Unarchive, and Delete for whoever may. The same items sit in the chat header's menu,
 * on each list row's … button and on its right-click menu. Deleting asks first.
 */

const ITEMS: Record<ChatAction, { label: string; icon: IconSvgElement }> = {
  pin: { label: "Pin", icon: PinIcon },
  unpin: { label: "Unpin", icon: PinOffIcon },
  archive: { label: "Archive", icon: Archive02Icon },
  unarchive: { label: "Unarchive", icon: ArchiveArrowUpIcon },
  delete: { label: "Delete", icon: Delete02Icon },
};

/** A chat's actions as menu items, for a dropdown or a context menu: all of them, or the ones `actions` names. Delete comes after a line. */
export function ChatMenuItems({
  chat,
  actions = chatActions(chat),
  onAction,
}: {
  chat: Chat;
  actions?: readonly ChatAction[];
  onAction: (action: ChatAction, chat: Chat) => void;
}) {
  return (
    <>
      {actions.map((action) => (
        <Fragment key={action}>
          {action === "delete" ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem variant={action === "delete" ? "destructive" : "default"} onClick={() => onAction(action, chat)}>
            <HugeiconsIcon icon={ITEMS[action].icon} strokeWidth={1.5} />
            {ITEMS[action].label}
          </DropdownMenuItem>
        </Fragment>
      ))}
    </>
  );
}

/**
 * The actions for a list or a header: `run` does one, and `dialog` (render it once) asks before
 * deleting. A chat that is deleted while it is on screen makes room for a new one, whichever menu
 * it was.
 */
export function useChatActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<Chat | null>(null);
  const context: ChatActionsContext = { workspaceId, queryClient };
  const run = (action: ChatAction, chat: Chat) => {
    if (action === "pin") void pinChat(context, chat);
    else if (action === "unpin") void unpinChat(context, chat);
    else if (action === "archive") void archiveChat(context, chat);
    else if (action === "unarchive") void unarchiveChat(context, chat);
    else setDeleting(chat);
  };
  const dialog = (
    <DeleteChatDialog
      chat={deleting}
      onClose={() => setDeleting(null)}
      onDelete={(chat) => deleteChat(context, chat, chatGone)}
    />
  );
  return { run, dialog };
}

/** "Delete <title>?": for everyone it's shared with, and for good. The agent at work stops first. */
export function DeleteChatDialog({
  chat,
  onClose,
  onDelete,
}: {
  chat: Chat | null;
  onClose: () => void;
  onDelete: (chat: Chat) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  // The chat stays on the dialog while it closes.
  const shown = useRef<Chat | null>(null);
  if (chat) shown.current = chat;
  const current = chat ?? shown.current;
  const text = current ? deleteChatText(current) : null;
  return (
    <AlertDialog open={chat !== null} onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>{text?.title}</AlertDialogTitle>
          <AlertDialogDescription>{text?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={pending}
            onClick={() => {
              if (!chat || pending) return;
              setPending(true);
              // The action doesn't close the dialog: it closes once the chat is gone.
              onDelete(chat)
                .then(() => onClose())
                .catch((error: unknown) =>
                  toast.error("Couldn't delete the chat", { description: error instanceof Error ? error.message : undefined }),
                )
                .finally(() => setPending(false));
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
