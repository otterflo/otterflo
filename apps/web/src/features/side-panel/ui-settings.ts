import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { personKey } from "@/lib/person-storage";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { readStored, writeStored } from "@/lib/local-storage";
import { isSectionId, MAX_SECTION_IDS, type SectionId } from "./sections";

/*
 * The person's UI settings in a workspace (contracts/side-panel.md, "UI settings"): the side
 * panel's section order and collapsed sections, and the file + chat layout (which side the chat
 * sits on, features/files/chat-side, and the file panel's width). One document per person per
 * workspace, merged field by field by the API, so a PATCH names only what changes. Every reader
 * and writer of the document goes through here.
 */

export interface SidePanelSettings {
  order: SectionId[];
  collapsed: SectionId[];
}

export interface UiSettings {
  sidePanel: SidePanelSettings;
  layout: { chatSide: "center" | "right"; filePanelWidth: number | null };
  updatedAt: string | null;
}

export const DEFAULT_SIDE_PANEL: SidePanelSettings = { order: [], collapsed: [] };

const settingsPath = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/ui-settings`;

export const uiSettingsKeys = {
  settings: (workspaceId: string) => ["workspaces", workspaceId, "ui-settings"] as const,
};

/** Read when the workspace opens and whenever the tab comes back into view; no push. */
export const uiSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: uiSettingsKeys.settings(workspaceId),
    queryFn: () => api.request<unknown>("GET", settingsPath(workspaceId)),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

const sectionList = (value: unknown): SectionId[] | null =>
  Array.isArray(value) ? [...new Set(value.filter(isSectionId))].slice(0, MAX_SECTION_IDS) : null;

/** The side panel's part of a document as the API (or this device) has it; null when it has none. */
export function sidePanelFrom(document: unknown): SidePanelSettings | null {
  if (!document || typeof document !== "object") return null;
  const part = (document as { sidePanel?: unknown }).sidePanel;
  if (!part || typeof part !== "object") return null;
  const order = sectionList((part as { order?: unknown }).order);
  const collapsed = sectionList((part as { collapsed?: unknown }).collapsed);
  if (!order && !collapsed) return null;
  return { order: order ?? [], collapsed: collapsed ?? [] };
}

const isSidePanel = (value: unknown): value is SidePanelSettings => sidePanelFrom({ sidePanel: value }) !== null;
const storageKey = (workspaceId: string) => personKey(`otterflo.sidePanel.${workspaceId}`);

/** How long a burst of changes (a drag, quick collapses) waits before its one PATCH. */
export const SAVE_DELAY_MS = 400;

/**
 * The side panel's settings and a way to change them. Changes are optimistic: the panel moves at
 * once, and one PATCH goes after a short pause with the latest values; if it fails, the panel goes
 * back and says so. Until the API answers (or on a server without UI settings), the last value
 * this device saw stands in.
 */
export function useSidePanelSettings(workspaceId: string): [SidePanelSettings, (change: Partial<SidePanelSettings>) => void] {
  const queryClient = useQueryClient();
  const key = uiSettingsKeys.settings(workspaceId);
  const query = useQuery(uiSettingsQuery(workspaceId));
  const fromApi = sidePanelFrom(query.data);
  const settings = fromApi ?? readStored(storageKey(workspaceId), DEFAULT_SIDE_PANEL, isSidePanel);

  // The API's word is kept on this device for the next start.
  useEffect(() => {
    if (fromApi) writeStored(storageKey(workspaceId), fromApi);
  }, [workspaceId, fromApi?.order.join(","), fromApi?.collapsed.join(",")]);

  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; before: unknown; change: Partial<SidePanelSettings> } | null>(null);
  const send = useCallback(
    (change: Partial<SidePanelSettings>, before: unknown) =>
      api.request<unknown>("PATCH", settingsPath(workspaceId), { sidePanel: change }).then(
        (document) => {
          // A later change waiting to go keeps its values on screen.
          if (!pending.current) queryClient.setQueryData(key, document);
        },
        (error: unknown) => {
          // A server without UI settings: this device keeps them, as it shows them already.
          if (isApiError(error, "not_found") || isApiError(error, "forbidden")) return;
          queryClient.setQueryData(key, before);
          const back = sidePanelFrom(before);
          if (back) writeStored(storageKey(workspaceId), back);
          toast.error("Couldn't save the side panel's order.");
        },
      ),
    [workspaceId, queryClient],
  );

  useEffect(
    () => () => {
      // Leaving the workspace sends what's waiting, at once.
      if (pending.current) {
        clearTimeout(pending.current.timer);
        void send(pending.current.change, pending.current.before);
        pending.current = null;
      }
    },
    [workspaceId],
  );

  const change = useCallback(
    (next: Partial<SidePanelSettings>) => {
      const current = queryClient.getQueryData<unknown>(key);
      const shown = sidePanelFrom(current) ?? readStored(storageKey(workspaceId), DEFAULT_SIDE_PANEL, isSidePanel);
      const merged = { ...shown, ...next };
      writeStored(storageKey(workspaceId), merged);
      const base = current && typeof current === "object" ? current : {};
      queryClient.setQueryData(key, { ...base, sidePanel: merged });
      const waiting = pending.current;
      if (waiting) clearTimeout(waiting.timer);
      const before = waiting ? waiting.before : current;
      const together = { ...(waiting?.change ?? {}), ...next };
      pending.current = {
        before,
        change: together,
        timer: setTimeout(() => {
          pending.current = null;
          void send(together, before);
        }, SAVE_DELAY_MS),
      };
    },
    [workspaceId, queryClient, send],
  );

  return [settings, change];
}

// The file + chat layout ----------------------------------------------------------------------

export type ChatSideSetting = UiSettings["layout"]["chatSide"];

/** The layout's fields as saved; null where the person never set one (the app's default stands). */
export interface LayoutSettings {
  chatSide: ChatSideSetting | null;
  filePanelWidth: number | null;
}

/** The file panel's width the API keeps: whole pixels in this range (it refuses others). */
export const FILE_PANEL_WIDTH_RANGE = { min: 240, max: 1600 } as const;

/** A width as the API keeps it: whole, inside the range. */
export const clampFilePanelWidth = (width: number): number =>
  Math.round(Math.min(Math.max(width, FILE_PANEL_WIDTH_RANGE.min), FILE_PANEL_WIDTH_RANGE.max));

const isChatSideSetting = (value: unknown): value is ChatSideSetting => value === "center" || value === "right";
const isWidth = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= FILE_PANEL_WIDTH_RANGE.min && value <= FILE_PANEL_WIDTH_RANGE.max;

/** The layout part of a document as the API sent it; null when it has none. Fields that don't fit read as unset. */
export function layoutFrom(document: unknown): LayoutSettings | null {
  if (!document || typeof document !== "object") return null;
  const part = (document as { layout?: unknown }).layout;
  if (!part || typeof part !== "object") return null;
  const { chatSide, filePanelWidth } = part as { chatSide?: unknown; filePanelWidth?: unknown };
  return { chatSide: isChatSideSetting(chatSide) ? chatSide : null, filePanelWidth: isWidth(filePanelWidth) ? filePanelWidth : null };
}

/** The PATCH body that changes only these layout fields (null resets one). */
export const layoutPatch = (change: Partial<LayoutSettings>) => ({ layout: change });

/**
 * The layout, as the API has it (null until it answers, or on a server without UI settings), and
 * a way to change some of its fields. Changes are optimistic and go as one PATCH after a short
 * pause (a drag of the panel's edge sends its last width). If the save fails, the fields go back
 * and `onRevert` runs, so a caller keeping its own copy can follow.
 */
export function useLayoutSettings(
  workspaceId: string,
): [LayoutSettings | null, (change: Partial<LayoutSettings>, options?: { onRevert?: () => void }) => void] {
  const queryClient = useQueryClient();
  const key = uiSettingsKeys.settings(workspaceId);
  const query = useQuery(uiSettingsQuery(workspaceId));
  const layout = layoutFrom(query.data);

  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; before: LayoutSettings | null; change: Partial<LayoutSettings>; reverts: (() => void)[] } | null>(null);
  const send = useCallback(
    (change: Partial<LayoutSettings>, before: LayoutSettings | null, reverts: readonly (() => void)[]) =>
      api.request<unknown>("PATCH", settingsPath(workspaceId), layoutPatch(change)).then(
        (document) => {
          if (!pending.current) queryClient.setQueryData(key, document);
        },
        (error: unknown) => {
          // A server without UI settings: this device keeps what it shows.
          if (isApiError(error, "not_found") || isApiError(error, "forbidden")) return;
          // Only the fields this change touched go back; the side panel's part is its own.
          const current = queryClient.getQueryData<unknown>(key);
          if (current && typeof current === "object") {
            const restored = Object.fromEntries(Object.keys(change).map((field) => [field, before?.[field as keyof LayoutSettings] ?? null]));
            queryClient.setQueryData(key, { ...current, layout: { ...((current as { layout?: object }).layout ?? {}), ...restored } });
          }
          for (const revert of reverts) revert();
          toast.error("Couldn't save the layout.");
        },
      ),
    [workspaceId, queryClient],
  );

  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current.timer);
        void send(pending.current.change, pending.current.before, pending.current.reverts);
        pending.current = null;
      }
    },
    [workspaceId],
  );

  const change = useCallback(
    (next: Partial<LayoutSettings>, options?: { onRevert?: () => void }) => {
      const current = queryClient.getQueryData<unknown>(key);
      if (current && typeof current === "object") {
        const shown = (current as { layout?: object }).layout ?? {};
        queryClient.setQueryData(key, { ...current, layout: { ...shown, ...next } });
      }
      const waiting = pending.current;
      if (waiting) clearTimeout(waiting.timer);
      const before = waiting ? waiting.before : layoutFrom(current);
      const together = { ...(waiting?.change ?? {}), ...next };
      const reverts = [...(waiting?.reverts ?? []), ...(options?.onRevert ? [options.onRevert] : [])];
      pending.current = {
        before,
        change: together,
        reverts,
        timer: setTimeout(() => {
          pending.current = null;
          void send(together, before, reverts);
        }, SAVE_DELAY_MS),
      };
    },
    [workspaceId, queryClient, send],
  );

  return [layout, change];
}
