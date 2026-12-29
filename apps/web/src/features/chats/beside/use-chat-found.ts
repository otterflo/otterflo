import { useEffect, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { chatGone, outOfReach } from "./moves";
import { chatIsHere } from "./remember";

export interface AskedFor {
  /** Null: a new chat. */
  chatId: string | null;
  /** It has the whole width: no page beside it. */
  alone: boolean;
  /** Its name, once it has loaded and while they can open it. */
  name: string | null;
  /** Why not: 403, it isn't theirs to open; 404, it is gone. Null while nobody knows. */
  status: 403 | 404 | null;
}

/**
 * What comes of asking for the chat on screen (../chat-panel.tsx). It loads, and counts from then on.
 * One they had on screen and can't open any more goes with a word about why, and a new one takes its
 * place. For one they never saw it depends on how it came (`outOfReach`).
 */
export function useChatFound({ chatId, alone, name, status }: AskedFor): void {
  const seen = useRef<{ id: string; name: string } | null>(null);
  if (chatId && name !== null) seen.current = { id: chatId, name };
  const here = name !== null;
  useEffect(() => {
    if (chatId && here) chatIsHere(chatId);
  }, [chatId, here]);
  useEffect(() => {
    if (!chatId || status === null) return;
    if (seen.current?.id === chatId) {
      toast(status === 404 ? `${seen.current.name} was deleted` : `You can't open ${seen.current.name} anymore`);
      chatGone(chatId);
    } else outOfReach(chatId);
  }, [chatId, status, alone]);
}
