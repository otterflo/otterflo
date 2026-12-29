import { useRef } from "react";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { usePageKey } from "@/lib/page-keys";

/** The key of "Use in a new chat". The menu's item shows it with `formatShortcut`. */
export const NEW_CHAT_KEY = "mod+enter";

/** A new chat beside the page, with these words in its box to finish: "Use the Larkspur demo database to ". */
export function useInNewChat(words: string): () => void {
  const { show } = useChatBeside();
  return () => show(NEW_CHAT, { text: words, focus: true });
}

/** ⌘↵ for an item of the page's ···, which is only there while the menu is open. It stands in the page's top row, and nobody sees it. */
export function PageKey({ keys, onPress }: { keys: string; onPress: () => void }) {
  const here = useRef<HTMLSpanElement>(null);
  useShortcut(here, usePageKey(keys), onPress);
  return <span ref={here} hidden />;
}
