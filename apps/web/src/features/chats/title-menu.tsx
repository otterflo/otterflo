import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDataTransferHorizontalIcon,
  Edit02Icon,
  HugeiconsIcon,
  LeftToRightListBulletIcon,
  Link01Icon,
  MagicWand01Icon,
  MessageMultiple01Icon,
  StarIcon,
  StarOffIcon,
  UserGroupIcon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { SaveAsSkillDialog } from "@/features/skills/save-as-skill";
import type { AgentSession } from "@/features/sessions/api";
import { MARKER_LABELS, markerOf, pausedTooltip } from "@/features/sessions/session-state";
import { StartFreshDialog, StartFreshLabel } from "@/features/sessions/start-fresh";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Chat } from "@/lib/api/types";
import { at } from "@/lib/links";
import { usePanelControl } from "@/shell/layout-controls";
import { otherSide, useChatSide } from "./beside/chat-side";
import { STEPS_KEY } from "./beside/keys";
import { usePlace } from "./beside/use-place";
import { chatActions, type ChatAction } from "./chat-actions";
import { ChatMenuItems, useChatActions } from "./chat-menu";
import { RecentMenuItems } from "./recent-menu";
import { copyChatLink } from "./share-dialog";

/*
 * The menu of the chat's title, in the order of what is wanted most: the recent chats, this chat,
 * the agent's work in it, the column itself, and last what puts the chat away.
 */

export interface TitleMenuProps {
  chatId: string | null;
  /** The chat as the API sent it, once it is here; null for a new one, or one that can't be opened. */
  chat: Chat | null;
  title: string;
  /** For the chat's creator. */
  onRename: (() => void) | null;
  /** Who's in it: its creator shares it, everyone else sees the list. */
  owns: boolean;
  shared: boolean;
  onPeople: () => void;
  /** The person's own session in the chat, and whether an agent is at work there. */
  session: AgentSession | null;
  working: boolean;
}

const isPinning = (action: ChatAction): boolean => action === "pin" || action === "unpin";

/** The menu, and the dialogs its items open: they stay when the menu closes. */
export function useTitleMenu({ chatId, chat, title, onRename, owns, shared, onPeople, session, working }: TitleMenuProps) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const platform = useKbdPlatform();
  const { section, page } = usePlace();
  const [, setSide] = useChatSide(workspace.id);
  const { isFavorite } = useFavorites(workspace.id);
  const favorites = useFavoriteActions(workspace.id);
  const actions = useChatActions(workspace.id);
  const steps = usePanelControl("session:");
  const [startingFresh, setStartingFresh] = useState(false);
  const [savingSkill, setSavingSkill] = useState(false);
  const starred = chatId !== null && isFavorite({ kind: "chat", id: chatId });
  const marker = markerOf(session, working);
  // Since when it rests, and that the next message wakes it: nothing in the header says so.
  const paused = session && marker === "paused" ? pausedTooltip(session) : null;
  const doable = chat ? chatActions(chat) : [];

  const items = (
    <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-2rem)]">
      <RecentMenuItems chatId={chatId} />
      {chatId && chat ? (
        <>
          <DropdownMenuSeparator />
          {onRename ? (
            <DropdownMenuItem onClick={onRename}>
              <HugeiconsIcon icon={Edit02Icon} strokeWidth={1.5} />
              Rename
            </DropdownMenuItem>
          ) : null}
          <ChatMenuItems chat={chat} actions={doable.filter(isPinning)} onAction={actions.run} />
          <DropdownMenuItem onClick={onPeople}>
            <HugeiconsIcon icon={owns && !shared ? UserAdd01Icon : UserGroupIcon} strokeWidth={1.5} />
            {owns && !shared ? "Share" : "People"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => copyChatLink(workspace.slug, { id: chatId, title: chat.title })}>
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => favorites.toggle({ kind: "chat", id: chatId, name: title }, starred)}>
            <HugeiconsIcon icon={starred ? StarOffIcon : StarIcon} strokeWidth={1.5} />
            {starred ? "Remove from Favorites" : "Add to Favorites"}
          </DropdownMenuItem>
          {section === "chats" ? null : (
            <DropdownMenuItem onClick={() => void navigate(at.chat({ id: chatId, title: chat.title }))}>
              <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
              Open in Chats
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {steps ? (
            <DropdownMenuItem onClick={steps.toggle}>
              <HugeiconsIcon icon={LeftToRightListBulletIcon} strokeWidth={1.5} />
              Every step
              <DropdownMenuShortcut>{formatShortcut(STEPS_KEY, platform)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          {chat.access === "view" ? null : (
            <DropdownMenuItem onClick={() => setSavingSkill(true)}>
              <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.5} />
              Save as a skill
            </DropdownMenuItem>
          )}
          {session ? (
            <Tooltip>
              <TooltipTrigger render={<DropdownMenuItem onClick={() => setStartingFresh(true)} className="h-auto py-1" />}>
                <StartFreshLabel kind="chat" />
                {marker ? (
                  <span className="ml-auto flex items-center gap-1.5 self-start text-xs leading-5 text-muted-foreground">
                    {marker === "ready" ? <span aria-hidden className="size-1.5 rounded-full bg-success" /> : null}
                    <span className="sr-only">Session: </span>
                    {MARKER_LABELS[marker]}
                    {paused ? <span className="sr-only">. {paused.note}</span> : null}
                  </span>
                ) : null}
              </TooltipTrigger>
              {paused ? (
                <TooltipContent side="right" className="h-auto flex-col items-start gap-0.5 px-2.25 py-1.5 leading-4">
                  <span>{paused.title}</span>
                  <span className="font-normal opacity-65">{paused.note}</span>
                </TooltipContent>
              ) : null}
            </Tooltip>
          ) : null}
        </>
      ) : null}
      {page ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setSide(otherSide)}>
            <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={1.5} />
            Swap sides
          </DropdownMenuItem>
        </>
      ) : null}
      {chatId && chat ? (
        <>
          <DropdownMenuSeparator />
          <ChatMenuItems chat={chat} actions={doable.filter((action) => !isPinning(action))} onAction={actions.run} />
        </>
      ) : null}
    </DropdownMenuContent>
  );
  const dialogs = (
    <>
      {actions.dialog}
      {chatId ? <StartFreshDialog target={{ kind: "chat", chatId }} open={startingFresh} onOpenChange={setStartingFresh} /> : null}
      {chatId ? <SaveAsSkillDialog chatId={chatId} agentId={chat?.agentId ?? null} open={savingSkill} onOpenChange={setSavingSkill} /> : null}
    </>
  );
  return { items, dialogs };
}
