import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { readStored, useStoredState } from "@/lib/local-storage";

/*
 * Which side the chat sits on beside an open file (Paper "File + chat · default" 3T06-0 and
 * "· swapped" 3TJ2-0): `center`, the chat in the middle and the file in a panel at the right, or
 * `right`, the file in the middle and the chat at the right. It is the person's own and follows
 * them to every device: `layout.chatSide` in their UI settings (contracts/side-panel.md, "UI
 * settings"). Until the API answers, and on a server without UI settings, the last value this
 * device saw stands in (local storage, per workspace), else today's swapped flag, else `center`.
 *
 * Everything that reads or writes the preference goes through here.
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
export function chatSideFromSettings(document: unknown): ChatSide | null {
  if (!document || typeof document !== "object") return null;
  const layout = (document as { layout?: unknown }).layout;
  if (!layout || typeof layout !== "object") return null;
  const side = (layout as { chatSide?: unknown }).chatSide;
  return isChatSide(side) ? side : null;
}

/** The PATCH body that changes only the chat's side (the API merges it). */
export const chatSidePatch = (side: ChatSide) => ({ layout: { chatSide: side } });

/** The value before this device saw any: the workbench's swapped flag from before the setting. */
export function legacyChatSide(stored: unknown): ChatSide {
  if (stored && typeof stored === "object" && (stored as { swapped?: unknown }).swapped === true) return "right";
  return DEFAULT_CHAT_SIDE;
}

// The API --------------------------------------------------------------------------------------

const settingsPath = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/ui-settings`;

export const uiSettingsKeys = {
  settings: (workspaceId: string) => ["workspaces", workspaceId, "ui-settings"] as const,
};

/** The person's UI settings, read when the workspace opens and whenever the tab comes back into view. */
export const uiSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: uiSettingsKeys.settings(workspaceId),
    queryFn: () => api.request<unknown>("GET", settingsPath(workspaceId)),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

const LEGACY_LAYOUT_KEY = "otterflo.files.layout";
const storageKey = (workspaceId: string) => `otterflo.files.chatSide.${workspaceId}`;

/** The chat's side for this person, and a way to change it everywhere. */
export function useChatSide(workspaceId: string): [ChatSide, (side: ChatSide | ((previous: ChatSide) => ChatSide)) => void] {
  const queryClient = useQueryClient();
  const settings = useQuery(uiSettingsQuery(workspaceId));
  const [local, setLocal] = useStoredState<ChatSide>(
    storageKey(workspaceId),
    legacyChatSide(readStored<unknown>(LEGACY_LAYOUT_KEY, null, (value): value is unknown => true)),
    isChatSide,
  );
  const fromApi = chatSideFromSettings(settings.data);

  // The API's word, once it has one, is kept on this device for the next start.
  useEffect(() => {
    if (fromApi && fromApi !== local) setLocal(fromApi);
  }, [fromApi]);

  const side = fromApi ?? local;

  const setSide = useCallback(
    (next: ChatSide | ((previous: ChatSide) => ChatSide)) => {
      const key = uiSettingsKeys.settings(workspaceId);
      const before = queryClient.getQueryData<unknown>(key);
      const current = chatSideFromSettings(before) ?? readStored(storageKey(workspaceId), DEFAULT_CHAT_SIDE, isChatSide);
      const value = typeof next === "function" ? next(current) : next;
      if (value === current) return;
      // Optimistic: the layout changes at once, here and in the cached document.
      setLocal(value);
      if (before && typeof before === "object") {
        const layout = (before as { layout?: object }).layout ?? {};
        queryClient.setQueryData(key, { ...before, layout: { ...layout, chatSide: value } });
      }
      api.request<unknown>("PATCH", settingsPath(workspaceId), chatSidePatch(value)).then(
        (document) => queryClient.setQueryData(key, document),
        (error: unknown) => {
          // A server without UI settings yet: this device remembers it, as before.
          if (isApiError(error, "not_found") || isApiError(error, "forbidden")) return;
          setLocal(current);
          queryClient.setQueryData(key, before);
          toast.error("Couldn't save the layout.");
        },
      );
    },
    [workspaceId, queryClient, setLocal],
  );

  return [side, setSide];
}
