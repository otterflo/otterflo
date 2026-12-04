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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Archive02Icon,
  ArchiveArrowUpIcon,
  Delete02Icon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Chat } from "@/lib/api/types";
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

/** A chat's actions as menu items, for a dropdown or a context menu. Delete comes after a line. */
export function ChatMenuItems({ chat, onAction }: { chat: Chat; onAction: (action: ChatAction, chat: Chat) => void }) {
  return (
    <>
      {chatActions(chat).map((action) => (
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
 * deleting. `onDeleted` runs once a chat is deleted, before its queries go: a page showing it
 * moves to a new chat there.
 */
export function useChatActions(workspaceId: string, options: { onDeleted?: (chatId: string) => unknown } = {}) {
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<Chat | null>(null);
  const onDeleted = useRef(options.onDeleted);
  onDeleted.current = options.onDeleted;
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
      onDelete={(chat) => deleteChat(context, chat, (chatId) => onDeleted.current?.(chatId))}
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

/**
 * The … button on a list row, shown on hover or focus (and while its menu is open). `onOpenChange`
 * lets the row hide what the button covers.
 */
export function ChatRowMenu({
  chat,
  onAction,
  onOpenChange,
  className,
}: {
  chat: Chat;
  onAction: (action: ChatAction, chat: Chat) => void;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        aria-label={`More for ${chat.title ?? "New chat"}`}
        className={cn(
          "flex size-5 items-center justify-center rounded-[5px] text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground [&>svg]:size-3.5",
          className,
        )}
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right" className="w-44">
        <ChatMenuItems chat={chat} onAction={onAction} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
