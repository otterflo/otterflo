import { useCallback, useEffect, useRef } from "react";
import { readStored, useStoredState } from "@/lib/local-storage";
import { useLayoutSettings } from "@/features/side-panel/ui-settings";

/*
 * Which side the chat sits on beside a page: `center`, next to the side panel with the page at its
 * right, or `right`, with the page in the middle. It is the person's own and follows them to every
 * device: `layout.chatSide` in their UI settings (contracts/side-panel.md, "UI settings"). Until the
 * API answers, and on a server without UI settings, the last value this device saw stands in (local
 * storage, per workspace), else the swapped flag it kept before there was a setting, else `center`.
 */

export type ChatSide = "center" | "right";

export const DEFAULT_CHAT_SIDE: ChatSide = "center";

export const isChatSide = (value: unknown): value is ChatSide => value === "center" || value === "right";

/** The page is at the left, the chat at the right. */
export const swappedOf = (side: ChatSide): boolean => side === "right";

/** What "Swap sides" picks. */
export const otherSide = (side: ChatSide): ChatSide => (side === "center" ? "right" : "center");

/** The value before this device saw any: the swapped flag from before the setting. */
export function legacyChatSide(stored: unknown): ChatSide {
  if (stored && typeof stored === "object" && (stored as { swapped?: unknown }).swapped === true) return "right";
  return DEFAULT_CHAT_SIDE;
}

const LEGACY_LAYOUT_KEY = "otterflo.files.layout";
const storageKey = (workspaceId: string) => `otterflo.files.chatSide.${workspaceId}`;

/** The chat's side for this person, and a way to change it everywhere. */
export function useChatSide(workspaceId: string): [ChatSide, (side: ChatSide | ((previous: ChatSide) => ChatSide)) => void] {
  const [layout, changeLayout] = useLayoutSettings(workspaceId);
  const [local, setLocal] = useStoredState<ChatSide>(
    storageKey(workspaceId),
    legacyChatSide(readStored<unknown>(LEGACY_LAYOUT_KEY, null, (value): value is unknown => true)),
    isChatSide,
  );
  const fromApi = layout?.chatSide ?? null;

  // The API's word, once it has one, is kept on this device for the next start.
  useEffect(() => {
    if (fromApi && fromApi !== local) setLocal(fromApi);
  }, [fromApi]);

  const side = fromApi ?? local;
  const shown = useRef(side);
  shown.current = side;

  const setSide = useCallback(
    (next: ChatSide | ((previous: ChatSide) => ChatSide)) => {
      const current = shown.current;
      const value = typeof next === "function" ? next(current) : next;
      if (value === current) return;
      // Optimistic: the layout changes at once, here and in the person's UI settings.
      setLocal(value);
      changeLayout({ chatSide: value }, { onRevert: () => setLocal(current) });
    },
    [changeLayout, setLocal],
  );

  return [side, setSide];
}
