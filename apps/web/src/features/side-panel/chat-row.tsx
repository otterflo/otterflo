import { useState } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { TREE_ROW_HEIGHT } from "@otterflo/ui/components/tree";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { IconBadge, PinBadgeGlyph } from "@otterflo/ui/components/icon-badge";
import { HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ChatAction } from "@/features/chats/chat-actions";
import { ChatMenuItems, ChatRowMenu } from "@/features/chats/chat-menu";
import { shortTimeAgo } from "@/features/chats/format";
import type { Chat } from "@/lib/api/types";

/**
 * A chat in the side panel's Chats section, as in the Chats side panel: the halftone sea while an agent works, and
 * still while it waits for someone, with "Waiting" in amber. With `onAction`, the chat's menu is on
 * a … button that shows on hover, and on a right click.
 */
export function ChatRow({
  chat,
  selected,
  onOpen,
  onOpenBehind,
  onKeep,
  onAction,
  meta,
  unread = false,
  title,
}: {
  chat: Chat;
  selected: boolean;
  onOpen: () => void;
  /** ⌘-click or a middle click: open it in a chat tab behind the one in view. */
  onOpenBehind?: () => void;
  /** Double click: its tab sticks (no longer the preview). */
  onKeep?: () => void;
  onAction?: (action: ChatAction, chat: Chat) => void;
  /** In place of the time: a lead that stays says its state ("Waiting on 2 of 5"; features/swarms). */
  meta?: string | null;
  /** Something new since the person last read it in its tab: a small dot before the time. */
  unread?: boolean;
  /** The row's tooltip, past its title: "Shared by Sam Taylor". */
  title?: string;
}) {
  const run = chat.activeRun;
  const waiting = run?.status === "waiting_approval";
  const [menuOpen, setMenuOpen] = useState(false);
  const row = (
    <>
      <button
        type="button"
        onClick={(event) => {
          if (onOpenBehind && (event.metaKey || event.ctrlKey)) onOpenBehind();
          else onOpen();
        }}
        onDoubleClick={onKeep}
        onAuxClick={(event) => {
          if (event.button !== 1 || !onOpenBehind) return;
          event.preventDefault();
          onOpenBehind();
        }}
        aria-current={selected ? "true" : undefined}
        title={title}
        className={cn(
          TREE_ROW_HEIGHT,
          "flex w-full min-w-0 items-center gap-1.5 rounded-sm pr-1.5 pl-[26px] text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent",
          // The pin badge's ring takes the row's color as it changes.
          "[--icon-badge-ring:var(--sidebar)] hover:[--icon-badge-ring:var(--sidebar-accent)] focus-visible:[--icon-badge-ring:var(--sidebar-accent)]",
          // Selected keeps its weight (docs/design.md, "Type"): the tint and color say it.
          selected &&
            "bg-tint text-selected-foreground [--icon-badge-ring:var(--tint)] hover:bg-tint hover:[--icon-badge-ring:var(--tint)] focus-visible:bg-tint-hover focus-visible:[--icon-badge-ring:var(--tint-hover)]",
        )}
      >
        {run ? (
          <HalftoneSea
            state={run.status === "queued" ? "done" : "working"}
            size="glyph"
            label={waiting ? "An agent is waiting for you" : run.status === "queued" ? "Queued" : "An agent is working"}
          />
        ) : chat.pinned ? (
          // Pinned: a small pin on the chat icon's corner.
          <IconBadge label="Pinned" badge={<PinBadgeGlyph className={cn("text-muted-foreground", selected && "dark:text-foreground")} />}>
            <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </IconBadge>
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
        {unread ? <span role="img" aria-label="New in this chat" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            waiting ? "font-medium text-warning" : run ? "text-tint-foreground" : "text-muted-foreground",
            // The … button sits where the time is: the time steps aside while it shows.
            onAction && "group-hover/chat-row:invisible group-focus-within/chat-row:invisible",
            onAction && menuOpen && "invisible",
          )}
        >
          {meta ?? (waiting ? "Waiting" : run ? "now" : shortTimeAgo(chat.updatedAt))}
        </span>
      </button>
      {onAction ? (
        <ChatRowMenu
          chat={chat}
          onAction={onAction}
          onOpenChange={setMenuOpen}
          className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-hover/chat-row:opacity-100 group-focus-within/chat-row:opacity-100 aria-expanded:opacity-100"
        />
      ) : null}
    </>
  );
  if (!onAction) return <li>{row}</li>;
  return (
    <ContextMenu>
      <ContextMenuTrigger className="group/chat-row relative" render={<li />}>
        {row}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ChatMenuItems chat={chat} onAction={onAction} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
