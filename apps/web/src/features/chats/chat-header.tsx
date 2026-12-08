import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  Edit02Icon,
  HistoryIcon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  Link01Icon,
  MessageMultiple01Icon,
  SidebarLeftIcon,
  Tick02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { SessionMarkerView, useSession } from "@/features/sessions/session-marker";
import { StartFreshDialog, StartFreshMenuItem } from "@/features/sessions/start-fresh";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { chatMembersQuery, chatsListQuery, renameChange } from "./api";
import { byActivity } from "./chat-actions";
import { ChatMenuItems, useChatActions } from "./chat-menu";
import { firstName, timeAgo } from "./format";
import { copyChatLink } from "./share-dialog";
import { FileTabs } from "@otterflo/ui/components/file-tabs";
import { Kbd } from "@otterflo/ui/components/kbd";
import { useChatRenameRequests } from "./chat-tab-strip";
import { PanelToggle, usePanelControl } from "@/shell/layout-controls";
import { useLeadingInset, WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";

/*
 * The chat header (W04 to W07, W28 to W36): the chat's title with its menu (Rename, for its
 * creator; Pin, Archive, and Delete for whoever may), who shared it, the people in it, Share, the
 * chat history and a new chat. 40 high, like the editor's tab bar beside it. With no title bar
 * (2026-12-08) it is the window's top: it holds the layout's buttons for the chat (✕ beside a
 * file, ⌘J; Show file panel while that's hidden, ⌥⌘B; the session on Chats, ⌘⇧S), and in the
 * Otterflo app it moves the window.
 */

/**
 * Closes the chat beside an open file (3T06-0): the workbench provides it, and the header shows ✕
 * after New chat. Elsewhere (Chats, the chat alone) there is nothing to close it into.
 */
export const ChatCloseContext = createContext<(() => void) | null>(null);
export function ChatHeader({
  workspaceId,
  chatId,
  title,
  storedTitle,
  where,
  canShare,
  onShare,
  sharedBy,
  onPeople,
  rename,
  onNewChat,
  onOpenChat,
  runActivity,
  working = false,
  chat,
  onDeleted,
  tabs,
}: {
  workspaceId: string;
  chatId: string | null;
  title: string;
  /** The chat's own title (null: "New chat"), which renaming starts from. */
  storedTitle?: string | null;
  /** Beside the files (the workbench) or on its own page (Chats). */
  where: "files" | "chats";
  canShare: boolean;
  onShare: () => void;
  /** Who shared the chat with the reader (W28): "Shared by Alex". Null for the creator. */
  sharedBy?: string | null;
  /** Opens who's in the chat: the Share dialog for its creator, the people list for members (W34). */
  onPeople?: () => void;
  /** Renaming, for the chat's creator (W33, W36). */
  rename?: ChatRename | null;
  onNewChat: () => void;
  onOpenChat: (chatId: string) => void;
  /** Changes when a run starts or ends in the chat, so the session's marker asks again (W118). */
  runActivity?: string | null;
  /** A run is working in the chat: the session marker doesn't say Ready. */
  working?: boolean;
  /** The chat as the API sent it, for Pin, Archive and Delete in the menu (contracts/product-api.md, "Pin, archive and delete"). */
  chat?: Chat | null;
  /** The chat was deleted: show a new chat. */
  onDeleted?: () => void;
  /** Beside the files: the open chats' tabs (./chat-tab-strip.tsx), in place of the title. */
  tabs?: ReactNode;
}) {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const workspaceSlug = workspace.slug;
  const [editing, setEditing] = useState(false);
  // The reader's own session in the chat (W118): its marker, and Start fresh in the menu.
  const session = useSession(chatId ? { kind: "chat", chatId } : null, runActivity);
  const [startingFresh, setStartingFresh] = useState(false);
  const actions = useChatActions(workspaceId, { onDeleted: () => onDeleted?.() });
  const close = useContext(ChatCloseContext);
  // A tab's Rename (./chat-tab-strip.tsx) asks for the field here.
  const startEditing = useCallback(() => setEditing(true), []);
  useChatRenameRequests(rename ? chatId : null, startEditing);
  // The file panel's button while it's hidden beside this chat, and the session's on Chats.
  const filePanel = usePanelControl("file");
  const sessionPanel = usePanelControl("session:");
  const panelToggle = where === "files" ? (filePanel && !filePanel.open ? filePanel : null) : sessionPanel;
  const inset = useLeadingInset();
  const drag = windowDragRegion();
  if (chatId && rename && (editing || rename.saving !== null)) {
    return (
      <header {...drag} className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-2.5" style={inset ? { paddingLeft: inset } : undefined}>
        <RenameField
          initial={rename.saving ?? storedTitle ?? ""}
          saving={rename.saving !== null}
          onCancel={() => setEditing(false)}
          onSave={(typed) => {
            setEditing(false);
            const change = renameChange(storedTitle, typed);
            if (change) rename.save(change.title);
          }}
        />
        <span className="truncate text-xs text-muted-foreground">Clear it to go back to New chat</span>
        <span className="flex-1" />
        <ChatMembersStack chatId={chatId} onOpen={onPeople} />
        <WindowControlsSlot />
      </header>
    );
  }
  // The chat's menu (Open in Chats, Rename, Copy link, Start fresh, Pin, Archive, Delete): from
  // its title, or from ··· beside the tabs.
  const chatMenu = chatId ? (
    <DropdownMenu>
      {tabs ? (
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Chat options" />} />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Chat options</TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger className="flex min-w-0 items-center gap-1.5 rounded-sm outline-none focus-visible:bg-accent">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
      )}
      {/* As wide as Start fresh's second line needs (W118). */}
      <DropdownMenuContent className={session ? "w-auto min-w-66" : "w-56"}>
        {where === "files" ? (
          <DropdownMenuItem onClick={() => void navigate(at.chat({ id: chatId, title: storedTitle }))}>
            <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
            Open in Chats
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => void navigate({ ...at.home(), search: { chat: chatId } })}>
            <HugeiconsIcon icon={SidebarLeftIcon} strokeWidth={1.5} />
            Open beside the files
          </DropdownMenuItem>
        )}
        {rename ? (
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <HugeiconsIcon icon={Edit02Icon} strokeWidth={1.5} />
            Rename
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => copyChatLink(workspaceSlug, { id: chatId, title: storedTitle })}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
          Copy link
        </DropdownMenuItem>
        {session ? (
          <>
            <DropdownMenuSeparator />
            <StartFreshMenuItem kind="chat" onSelect={() => setStartingFresh(true)} />
          </>
        ) : null}
        {chat && chat.id === chatId ? (
          <>
            <DropdownMenuSeparator />
            <ChatMenuItems chat={chat} onAction={actions.run} />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
  if (tabs) {
    // Beside the files: the open chats as tabs (./chat-tab-strip.tsx), this chat's buttons at the right.
    return (
      <FileTabs
        {...drag}
        leadingInset={inset}
        actions={
          <>
            {chatId && sharedBy ? (
              <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm border border-border pr-1.5 pl-0.75">
                <Avatar className="size-3.5 after:hidden" aria-hidden>
                  <AvatarFallback className="text-[7px] leading-2">{initials(sharedBy)}</AvatarFallback>
                </Avatar>
                <span className="text-2xs font-medium text-foreground">Shared by {firstName(sharedBy)}</span>
              </span>
            ) : null}
            {chatMenu}
            {chatId ? <ChatMembersStack chatId={chatId} onOpen={onPeople} /> : null}
            {chatId && canShare ? (
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Share" onClick={onShare} />}>
                  <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
                </TooltipTrigger>
                <TooltipContent>Share</TooltipContent>
              </Tooltip>
            ) : null}
            <SessionMarkerView session={session} working={working} compact />
            <ChatHistoryMenu workspaceId={workspaceId} chatId={chatId} onOpenChat={onOpenChat} />
            {close && where === "files" ? (
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Close the chat" onClick={close} />}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
                </TooltipTrigger>
                <TooltipContent className="flex items-center gap-2">
                  Close the chat
                  <Kbd keys="mod+j" size="xs" variant="quiet" />
                </TooltipContent>
              </Tooltip>
            ) : null}
            {panelToggle ? <PanelToggle control={panelToggle} /> : null}
            <WindowControlsSlot />
            {chatId ? <StartFreshDialog target={{ kind: "chat", chatId }} open={startingFresh} onOpenChange={setStartingFresh} /> : null}
            {actions.dialog}
          </>
        }
      >
        {tabs}
      </FileTabs>
    );
  }
  return (
    <header {...drag} className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border pr-1.5 pl-4" style={inset ? { paddingLeft: inset } : undefined}>
      {chatMenu ?? <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>}
      {chatId && sharedBy ? (
        <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm border border-border pr-1.5 pl-0.75">
          <Avatar className="size-3.5 after:hidden" aria-hidden>
            <AvatarFallback className="text-[7px] leading-2">{initials(sharedBy)}</AvatarFallback>
          </Avatar>
          <span className="text-2xs font-medium text-foreground">Shared by {firstName(sharedBy)}</span>
        </span>
      ) : null}
      <span className="flex-1" />
      {chatId ? <ChatMembersStack chatId={chatId} onOpen={onPeople} /> : null}
      {chatId && canShare ? (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Share" onClick={onShare} />}>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Share</TooltipContent>
        </Tooltip>
      ) : null}
      <SessionMarkerView session={session} working={working} compact />
      <ChatHistoryMenu workspaceId={workspaceId} chatId={chatId} onOpenChat={onOpenChat} />
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="New chat" onClick={onNewChat} />}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>New chat</TooltipContent>
      </Tooltip>
      {close && where === "files" ? (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Close the chat" onClick={close} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            Close the chat
            <Kbd keys="mod+j" size="xs" variant="quiet" />
          </TooltipContent>
        </Tooltip>
      ) : null}
      {panelToggle ? <PanelToggle control={panelToggle} /> : null}
      <WindowControlsSlot />
      {chatId ? <StartFreshDialog target={{ kind: "chat", chatId }} open={startingFresh} onOpenChange={setStartingFresh} /> : null}
      {actions.dialog}
    </header>
  );
}

/** Renaming, as the panel runs it: the title on its way to the API, if any, and the save itself. */
export interface ChatRename {
  /** The title being saved (null clears it); null while nothing is being saved. */
  saving: string | null;
  save: (title: string | null) => void;
}

/** The title as a field (W33): ↵ saves, Esc keeps the old one; a spinner says it's saving. */
function RenameField({
  initial,
  saving,
  onSave,
  onCancel,
}: {
  initial: string;
  saving: boolean;
  onSave: (typed: string) => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState(initial);
  // ↵ or Esc settled it: the blur that follows as the field goes changes nothing.
  const settled = useRef(false);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (saving) return;
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      settled.current = true;
      onSave(typed);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      settled.current = true;
      onCancel();
    }
  };
  return (
    <span className="flex h-6 w-75 max-w-[55%] shrink-0 items-center gap-2 rounded-sm border border-border-focus bg-background px-1.5">
      <input
        autoFocus
        aria-label="Chat name"
        value={typed}
        maxLength={200}
        readOnly={saving}
        placeholder="New chat"
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // Clicking away saves, as ↵ does.
          if (saving || settled.current) return;
          settled.current = true;
          onSave(typed);
        }}
        onFocus={(event) => event.currentTarget.select()}
        className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
      />
      {saving ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <Spinner variant="current" className="size-3" />
          Saving
        </span>
      ) : null}
    </span>
  );
}

/** Who's in the chat (W28, W34): the creator and its members, "3 people"; it opens the list. */
function ChatMembersStack({ chatId, onOpen }: { chatId: string; onOpen?: () => void }) {
  const { data } = useQuery({ ...chatMembersQuery(chatId), retry: false });
  if (!data || data.members.length === 0) return null;
  const people = [data.creator, ...data.members];
  const shown = people.slice(0, 4);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${people.length} people: ${people.map((person) => person.name).join(", ")}`}
            onClick={onOpen}
            disabled={!onOpen}
            className="h-7 gap-1.5 px-1"
          />
        }
      >
        <AvatarGroup>
          {shown.map((person) => (
            <Avatar key={person.userId} size="xs" aria-hidden>
              {person.image ? <AvatarImage src={person.image} alt="" /> : null}
              <AvatarFallback className="text-[9px] leading-2.5">{initials(person.name).slice(0, 1)}</AvatarFallback>
            </Avatar>
          ))}
        </AvatarGroup>
      </TooltipTrigger>
      <TooltipContent>
        {people.length} people: {people.map((person) => person.name).join(", ")}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Recent chats, most recently active first (pinned or not); the halftone sea where an agent is at
 * work, "Waiting" in amber where one waits for the person.
 */
function ChatHistoryMenu({ workspaceId, chatId, onOpenChat }: { workspaceId: string; chatId: string | null; onOpenChat: (chatId: string) => void }) {
  const navigate = useNavigate();
  const chats = useQuery(chatsListQuery(workspaceId));
  const recent = byActivity(chats.data ?? []).slice(0, 12);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Chat history" />} />}>
          <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>Chat history</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Recent chats</DropdownMenuLabel>
          {recent.length === 0 ? (
            <DropdownMenuItem disabled>{chats.isLoading ? "Loading" : "No chats yet"}</DropdownMenuItem>
          ) : (
            recent.map((chat) => <HistoryItem key={chat.id} chat={chat} current={chat.id === chatId} onOpen={() => onOpenChat(chat.id)} />)
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate(at.chats())}>
          <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
          All chats
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function HistoryItem({ chat, current, onOpen }: { chat: Chat; current: boolean; onOpen: () => void }) {
  const run = chat.activeRun;
  const waiting = run?.status === "waiting_approval";
  return (
    <DropdownMenuItem onClick={onOpen} className="gap-2">
      <span className="flex w-4 shrink-0 justify-center">
        {current ? (
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} className="text-foreground" />
        ) : run ? (
          // An agent at work keeps its sea while it waits for the person; "Waiting" in amber says so. Queued: flat.
          <HalftoneSea
            state={run.status === "queued" ? "done" : "working"}
            size="glyph"
            label={waiting ? "An agent is waiting for you" : run.status === "queued" ? "Queued" : "An agent is working"}
          />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
      {waiting ? (
        <span className="shrink-0 text-xs font-medium text-warning">Waiting</span>
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(chat.updatedAt)}</span>
      )}
    </DropdownMenuItem>
  );
}
