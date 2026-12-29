import { useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { chatQuery } from "@/features/chats/api";
import { columnBox } from "@/features/chats/beside/box";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside, useOwnChat } from "@/features/chats/beside/use-chat-beside";
import { draftsOf, isBlank, useDraftPart } from "@/features/chats/drafts";
import { isYoursAlone } from "@/features/chats/recent-chats";
import { useActiveWorkspace } from "@/lib/api/use-workspace";

/*
 * The chat beside a change. The one it came from is its own: that agent works on this branch, so what is
 * asked there changes this change. Any other chat's agent reads it and answers, and takes a branch of its
 * own to change something.
 */

/** What a link to a change adds to its search: its own chat, else a new one in place of the own chat of the change they leave. */
export function useChangeChat(): (chatId: string | null, leaving?: string | null) => { chat?: string } {
  const ownChat = useOwnChat();
  return useCallback(
    (chatId, leaving) => {
      const search = ownChat(chatId, leaving);
      return "chat" in search ? { chat: search.chat ?? NEW_CHAT } : {};
    },
    [ownChat],
  );
}

/**
 * The chat that hears what somebody points at in a change: its own (`own`, null when they can't write
 * there). Only words they already have in another chat's box keep them in that one.
 */
export function chatToTell({ chat, own, writing, readOnly }: { chat: string | null; own: string | null; writing: boolean; readOnly: boolean }): string {
  if (own && !writing) return own;
  return chat && !readOnly ? chat : NEW_CHAT;
}

/**
 * Whether a change's own chat takes the place of the one beside its page. Only that of one that came by
 * itself, or of a new one that was there already as the page opened: neither was asked for here, and nobody
 * has written in it.
 */
export function takesPlace({ chat, own, cameByItself, cameAlong, writing }: { chat: string | null; /** Null when others are in it too: then it waits for a click. */ own: string | null; cameByItself: boolean; cameAlong: boolean; writing: boolean }): boolean {
  return own !== null && chat !== null && chat !== own && !writing && (cameByItself || (cameAlong && chat === NEW_CHAT));
}

export interface ChatForChange {
  /** The box beside the page writes to the agent that made the change. */
  toItsAgent: boolean;
  /** Puts the chat to ask in beside the page, with the cursor in its box. */
  openToAsk: () => void;
}

/** The chat beside a change's page. */
export function useChatForChange(ownId: string | null): ChatForChange {
  const { me, workspace } = useActiveWorkspace();
  const { chat, show } = useChatBeside();
  const own = useQuery({ ...chatQuery(ownId ?? ""), enabled: ownId !== null }).data;
  const cameByItself = useRouterState({ select: ({ location }) => location.state.cameByItself === true });
  const writing = useDraftPart(draftsOf(workspace.id), chat ?? NEW_CHAT, (draft) => !isBlank(draft));

  // The chat that was there as this change opened, until another took its place.
  const first = useRef({ ownId, chat });
  if (first.current.ownId !== ownId) first.current = { ownId, chat };
  else if (first.current.chat !== chat) first.current = { ownId, chat: null };

  const alone = own !== undefined && isYoursAlone(own, me.user.id) ? ownId : null;
  const takesIts = takesPlace({ chat, own: alone, cameByItself, cameAlong: first.current.chat !== null, writing });
  useEffect(() => {
    if (takesIts && ownId) show(ownId, { replace: true, focus: false });
  }, [takesIts]);

  const mayAsk = ownId !== null && own?.access !== "view";
  return {
    toItsAgent: mayAsk && chat === ownId,
    openToAsk: useCallback(() => {
      const box = columnBox.get();
      show(chatToTell({ chat, own: mayAsk ? ownId : null, writing, readOnly: box?.chat === chat && box.readOnly }), { focus: true });
    }, [chat, ownId, mayAsk, writing, show]),
  };
}
