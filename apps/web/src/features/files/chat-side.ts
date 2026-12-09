import { useCallback, useEffect, useRef } from "react";
import { readStored, useStoredState } from "@/lib/local-storage";
import { layoutFrom, useLayoutSettings } from "@/features/side-panel/ui-settings";

/*
 * Which side the chat sits on beside an open file (Paper "File + chat · default" 3T06-0 and
 * "· swapped" 3TJ2-0): `center`, the chat in the middle and the file in a panel at the right, or
 * `right`, the file in the middle and the chat at the right. It is the person's own and follows
 * them to every device: `layout.chatSide` in their UI settings (contracts/side-panel.md, "UI
 * settings"). Until the API answers, and on a server without UI settings, the last value this
 * device saw stands in (local storage, per workspace), else today's swapped flag, else `center`.
 *
 * Everything that reads or writes the preference goes through here; the document itself is
 * features/side-panel/ui-settings's.
 */

export type ChatSide = "center" | "right";

export const DEFAULT_CHAT_SIDE: ChatSide = "center";

export const isChatSide = (value: unknown): value is ChatSide => value === "center" || value === "right";

/** The workbench's `swapped` (the file at the left, the chat at the right) as the setting's value. */
export const chatSideOf = (swapped: boolean): ChatSide => (swapped ? "right" : "center");

/** The setting's value as the workbench's `swapped`. */
export const swappedOf = (side: ChatSide): boolean => side === "right";

/** The other side: what the ⇄ button picks. */
export const otherSide = (side: ChatSide): ChatSide => (side === "center" ? "right" : "center");

/** `layout.chatSide` from a UI settings document as the API sent it; null when it has none. */
export const chatSideFromSettings = (document: unknown): ChatSide | null => layoutFrom(document)?.chatSide ?? null;

/** The value before this device saw any: the workbench's swapped flag from before the setting. */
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
