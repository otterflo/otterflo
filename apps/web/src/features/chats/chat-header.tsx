import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage } from "@otterflo/ui/components/avatar";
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
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  HistoryIcon,
  HugeiconsIcon,
  Link01Icon,
  MessageMultiple01Icon,
  SidebarLeftIcon,
  Tick02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Chat } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { chatMembersQuery, chatsListQuery } from "./api";
import { timeAgo } from "./format";
import { copyChatLink } from "./share-dialog";

/*
 * The chat header (W04 to W07): the chat's title with its menu, who it's shared with, Share, the
 * chat history and a new chat. 32 high, like the editor's tab bar beside it.
 */
export function ChatHeader({
  workspaceId,
  chatId,
  title,
  where,
  canShare,
  onShare,
  onNewChat,
  onOpenChat,
}: {
  workspaceId: string;
  chatId: string | null;
  title: string;
  /** Beside the files (the workbench) or on its own page (Chats). */
  where: "files" | "chats";
  canShare: boolean;
  onShare: () => void;
  onNewChat: () => void;
  onOpenChat: (chatId: string) => void;
}) {
  const navigate = useNavigate();
  return (
    <header className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border pr-1.5 pl-4">
      {chatId ? (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex min-w-0 items-center gap-1.5 rounded-sm outline-none focus-visible:bg-accent">
            <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            {where === "files" ? (
              <DropdownMenuItem onClick={() => void navigate({ to: "/chats/$chatId", params: { chatId } })}>
                <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
                Open in Chats
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => void navigate({ to: "/", search: { chat: chatId } })}>
                <HugeiconsIcon icon={SidebarLeftIcon} strokeWidth={1.5} />
                Open beside the files
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => copyChatLink(chatId)}>
              <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
      )}
      <span className="flex-1" />
      {chatId ? <ChatMembersStack chatId={chatId} /> : null}
      {chatId ? (
        <Button variant="ghost" size="sm" disabled={!canShare} onClick={onShare} className="pl-1.5">
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} data-icon="inline-start" />
          Share
        </Button>
      ) : null}
      <ChatHistoryMenu workspaceId={workspaceId} chatId={chatId} onOpenChat={onOpenChat} />
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={onNewChat} />}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>New chat</TooltipContent>
      </Tooltip>
    </header>
  );
}

/** Who the chat is shared with (W06): the creator and its members, until there is presence. */
function ChatMembersStack({ chatId }: { chatId: string }) {
  const { data } = useQuery({ ...chatMembersQuery(chatId), retry: false });
  if (!data || data.members.length === 0) return null;
  const people = [data.creator, ...data.members];
  const shown = people.slice(0, 3);
  return (
    <Tooltip>
      <TooltipTrigger render={<AvatarGroup className="mr-1" />}>
        {shown.map((person) => (
          <Avatar key={person.userId} size="xs">
            {person.image ? <AvatarImage src={person.image} alt="" /> : null}
            <AvatarFallback>{initials(person.name)}</AvatarFallback>
          </Avatar>
        ))}
        {people.length > shown.length ? <AvatarGroupCount className="size-5">+{people.length - shown.length}</AvatarGroupCount> : null}
      </TooltipTrigger>
      <TooltipContent>{people.map((person) => person.name).join(", ")}</TooltipContent>
    </Tooltip>
  );
}

/** Recent chats, newest first; a dot or spinner where an agent is at work. */
function ChatHistoryMenu({ workspaceId, chatId, onOpenChat }: { workspaceId: string; chatId: string | null; onOpenChat: (chatId: string) => void }) {
  const navigate = useNavigate();
  const chats = useQuery(chatsListQuery(workspaceId));
  const recent = (chats.data ?? []).slice(0, 12);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Chat history" />} />}>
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
        <DropdownMenuItem onClick={() => void navigate({ to: "/chats" })}>
          <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
          All chats
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HistoryItem({ chat, current, onOpen }: { chat: Chat; current: boolean; onOpen: () => void }) {
  const run = chat.activeRun;
  return (
    <DropdownMenuItem onClick={onOpen} className={cn("gap-2", current && "font-medium")}>
      <span className="flex w-4 shrink-0 justify-center">
        {current ? (
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} className="text-foreground" />
        ) : run?.status === "waiting_approval" ? (
          <span aria-label="Waiting for you" className="size-1.5 rounded-full bg-agent" />
        ) : run ? (
          <Spinner className="size-3" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(chat.updatedAt)}</span>
    </DropdownMenuItem>
  );
}
