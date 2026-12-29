import { useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { PanelItem } from "@otterflo/ui/components/panel-item";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { TreeRowInput } from "@otterflo/ui/components/tree";
import { Edit02Icon, HugeiconsIcon, Link01Icon } from "@otterflo/ui/lib/icons";
import { renameChange } from "@/features/chats/api";
import { chatName, type ChatAction } from "@/features/chats/chat-actions";
import { ChatMenuItems } from "@/features/chats/chat-menu";
import { opensHere } from "@/features/chats/item-cards/item-links";
import type { Chat } from "@/lib/api/types";
import { composing } from "@/lib/composing";

/**
 * A plain click opens the chat here. Any other is the browser's, which opens a tab of its own. The Otterflo
 * app has no tabs, so there it opens behind the chat on screen.
 */
export function clickChat(event: MouseEvent<HTMLAnchorElement>, onOpen: () => void, onOpenBehind?: () => void): void {
  const open = opensHere(event) ? onOpen : onOpenBehind;
  if (!open) return;
  event.preventDefault();
  open();
}

type Drawn = Pick<ComponentProps<typeof PanelItem>, "face" | "time" | "working" | "unread" | "pinned" | "line" | "endIcon" | "className">;

/**
 * A chat in a side panel: a link with its title and the time, and under them what it is about and how
 * it stands. Its menu is on ··· and on a right click. ./chat-rows.tsx finds out what it says; this only
 * draws it, so a gallery and a test can say anything.
 */
export function ChatRow({
  chat,
  href,
  selected = false,
  tip,
  onOpen,
  onOpenBehind,
  onAction,
  onCopyLink,
  onRename,
  ...drawn
}: Drawn & {
  chat: Chat;
  /** Where a new browser tab goes. Without one the row is a button. */
  href?: string;
  selected?: boolean;
  /** The row's tooltip while its title isn't cut: "Weekly report · shared by Sam Taylor". */
  tip?: string;
  onOpen: () => void;
  /** What a ⌘-click or a middle click does in the Otterflo app. Left out in a browser. */
  onOpenBehind?: () => void;
  /** Pin, archive and delete. Without it the row has no menu. */
  onAction?: (action: ChatAction, chat: Chat) => void;
  onCopyLink?: () => void;
  /** Saves another title (null: back to "New chat"), for who may give one. */
  onRename?: (title: string | null) => Promise<void>;
}) {
  const [renaming, setRenaming] = useState(false);
  // The new title while it is saved, so the old one doesn't come back for a moment.
  const [saving, setSaving] = useState<{ title: string | null } | null>(null);
  // Closing the menu would give the focus back to what opened it. The field needs it.
  const toField = useRef(false);
  const row = useRef<HTMLDivElement>(null);
  const name = chatName(saving ?? chat);

  const startRenaming = () => {
    toField.current = true;
    setRenaming(true);
  };
  const stopRenaming = (typed: string | null, byKey: boolean) => {
    toField.current = false;
    setRenaming(false);
    if (byKey) requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[data-slot=row-control]")?.focus());
    const change = typed === null ? null : renameChange(chat.title, typed);
    if (!change || !onRename) return;
    setSaving(change);
    void onRename(change.title).finally(() => setSaving(null));
  };

  const items = onAction ? (
    <>
      {onRename ? (
        <DropdownMenuItem onClick={startRenaming}>
          <HugeiconsIcon icon={Edit02Icon} strokeWidth={1.5} />
          Rename
        </DropdownMenuItem>
      ) : null}
      {onCopyLink ? (
        <DropdownMenuItem onClick={onCopyLink}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
          Copy link
        </DropdownMenuItem>
      ) : null}
      {onRename || onCopyLink ? <DropdownMenuSeparator /> : null}
      <ChatMenuItems chat={chat} onAction={onAction} />
    </>
  ) : null;
  const finalFocus = () => !toField.current;
  const click = (event: MouseEvent<HTMLAnchorElement>) => clickChat(event, onOpen, onOpenBehind);

  const item = (
    <PanelItem
      ref={row}
      title={name}
      pinned={chat.pinned}
      selected={selected}
      render={href ? <a href={href} onClick={click} onAuxClick={(event) => event.button === 1 && click(event)} /> : undefined}
      onClick={href ? undefined : onOpen}
      field={renaming ? <ChatNameField title={chat.title} onDone={stopRenaming} /> : undefined}
      menu={
        items && !renaming ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowButton label={`More for ${name}`} />} />
            <DropdownMenuContent align="start" side="right" className="w-44" finalFocus={finalFocus}>
              {items}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined
      }
      {...drawn}
    />
  );
  if (!items) return <li title={tip}>{item}</li>;
  return (
    <li title={tip}>
      <ContextMenu>
        <ContextMenuTrigger render={item} />
        <ContextMenuContent className="w-44" finalFocus={finalFocus}>
          {items}
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}

/** The title as a field: ↵ and a click elsewhere save, Esc keeps the old one. */
export function ChatNameField({ title, onDone }: { title: string | null; onDone: (typed: string | null, byKey: boolean) => void }): ReactNode {
  const done = useRef(false);
  const finish = (typed: string | null, byKey: boolean) => {
    // ↵ or Esc settled it. The field losing the focus as it goes changes nothing.
    if (done.current) return;
    done.current = true;
    onDone(typed, byKey);
  };
  return (
    <TreeRowInput
      aria-label="Chat name"
      autoFocus
      defaultValue={title ?? ""}
      placeholder="New chat"
      maxLength={200}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (composing(event.nativeEvent) || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        finish(event.key === "Enter" ? event.currentTarget.value : null, true);
      }}
      onBlur={(event) => finish(event.currentTarget.value, false)}
    />
  );
}
