import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { personKey } from "@/lib/person-storage";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { foldSection, isCollapsed, isSectionId, MAX_SECTION_IDS, type SectionId } from "./sections";

/*
 * The person's UI settings in a workspace (contracts/side-panel.md, "UI settings"): the side
 * panel's section order and collapsed sections, the file + chat layout (which side the chat
 * sits on, features/files/chat-side, and the file panel's width), and what they took out of the
 * left menu. One document per person per workspace, merged field by field by the API, so a PATCH
 * names only what changes. Every reader and writer of the document goes through here.
 */

export interface SidePanelSettings {
  order: SectionId[];
  collapsed: SectionId[];
}

export interface UiSettings {
  sidePanel: SidePanelSettings;
  layout: { chatSide: "center" | "right"; filePanelWidth: number | null };
  /** The sections that aren't in the left menu, by id. Left out by a server that doesn't keep it. */
  menu?: { hidden: string[] };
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

/** How often each workspace's settings were changed here. */
const changes = new Map<string, number>();

/**
 * Goes before a change is shown. The API always sends the whole document, as it was when it was asked, so
 * whatever was asked before the change would undo it on screen: a read under way is let go, and an answer to
 * an earlier change isn't taken (`changes`).
 */
function beforeChange(queryClient: QueryClient, workspaceId: string): void {
  void queryClient.cancelQueries({ queryKey: uiSettingsKeys.settings(workspaceId) });
  changes.set(workspaceId, (changes.get(workspaceId) ?? 0) + 1);
}

/**
 * The panel's change that waits to be saved, by workspace. One for everything that changes the panel: the
 * panel itself, and what opens a section in it from outside, such as "+ New".
 */
const waitingPanel = new Map<string, { timer: ReturnType<typeof setTimeout>; before: unknown; change: Partial<SidePanelSettings> }>();

/** Changes the panel on screen at once, and saves it after a short pause. */
export function changeSidePanel(queryClient: QueryClient, workspaceId: string, next: Partial<SidePanelSettings>): void {
  beforeChange(queryClient, workspaceId);
  const key = uiSettingsKeys.settings(workspaceId);
  const current = queryClient.getQueryData<unknown>(key);
  const shown = sidePanelFrom(current) ?? readStored(storageKey(workspaceId), DEFAULT_SIDE_PANEL, isSidePanel);
  const merged = { ...shown, ...next };
  writeStored(storageKey(workspaceId), merged);
  queryClient.setQueryData(key, { ...(current && typeof current === "object" ? current : {}), sidePanel: merged });
  const waiting = waitingPanel.get(workspaceId);
  if (waiting) clearTimeout(waiting.timer);
  waitingPanel.set(workspaceId, {
    before: waiting ? waiting.before : current,
    change: { ...waiting?.change, ...next },
    timer: setTimeout(() => saveSidePanel(queryClient, workspaceId), SAVE_DELAY_MS),
  });
}

/** Sends the panel's change that waits, if there is one, at once. */
export function saveSidePanel(queryClient: QueryClient, workspaceId: string): void {
  const waiting = waitingPanel.get(workspaceId);
  if (!waiting) return;
  clearTimeout(waiting.timer);
  waitingPanel.delete(workspaceId);
  const key = uiSettingsKeys.settings(workspaceId);
  const count = changes.get(workspaceId);
  api.request<unknown>("PATCH", settingsPath(workspaceId), { sidePanel: waiting.change }).then(
    (document) => {
      if (changes.get(workspaceId) === count) queryClient.setQueryData(key, document);
    },
    (error: unknown) => {
      // A server without UI settings: this device keeps them, as it shows them already.
      if (isApiError(error, "not_found") || isApiError(error, "forbidden")) return;
      toast.error("Couldn't save the side panel's order.");
      // What was changed since is on its way, and its answer says how the panel stands.
      if (changes.get(workspaceId) !== count) return;
      const back = sidePanelFrom(waiting.before);
      if (!back) return;
      // The panel's part alone: the rest of the document may have changed since, such as the menu's.
      queryClient.setQueryData<unknown>(key, (now: unknown) => ({ ...(now && typeof now === "object" ? now : {}), sidePanel: back }));
      writeStored(storageKey(workspaceId), back);
    },
  );
}

/**
 * The side panel's settings and a way to change them. Changes are optimistic: the panel moves at
 * once, and one PATCH goes after a short pause with the latest values; if it fails, the panel goes
 * back and says so. Until the API answers (or on a server without UI settings), the last value
 * this device saw stands in.
 */
export function useSidePanelSettings(workspaceId: string): [SidePanelSettings, (change: Partial<SidePanelSettings>) => void] {
  const queryClient = useQueryClient();
  const query = useQuery(uiSettingsQuery(workspaceId));
  const fromApi = sidePanelFrom(query.data);
  const settings = fromApi ?? readStored(storageKey(workspaceId), DEFAULT_SIDE_PANEL, isSidePanel);

  // The API's word is kept on this device for the next start.
  useEffect(() => {
    if (fromApi) writeStored(storageKey(workspaceId), fromApi);
  }, [workspaceId, fromApi?.order.join(","), fromApi?.collapsed.join(",")]);

  // Leaving the workspace sends what's waiting, at once.
  useEffect(() => () => saveSidePanel(queryClient, workspaceId), [workspaceId, queryClient]);

  const change = useCallback((next: Partial<SidePanelSettings>) => changeSidePanel(queryClient, workspaceId, next), [workspaceId, queryClient]);
  return [settings, change];
}

/** Opens one of Home's sections when it is folded, for something that is about to show among its rows. */
export function useOpenSection(workspaceId: string): (id: SectionId) => void {
  const [settings, change] = useSidePanelSettings(workspaceId);
  return (id) => {
    if (isCollapsed(settings.collapsed, id)) change({ collapsed: foldSection(settings.collapsed, id, false) });
  };
}

// The file + chat layout ----------------------------------------------------------------------

export type ChatSideSetting = UiSettings["layout"]["chatSide"];

/** The layout's fields as saved; null where the person never set one (the app's default stands). */
export interface LayoutSettings {
  chatSide: ChatSideSetting | null;
  filePanelWidth: number | null;
  /** How wide the chat beside a page is. Left out by a server that doesn't keep it: then it isn't sent either. */
  chatWidth?: number | null;
}

/** The file panel's width the API keeps: whole pixels in this range (it refuses others). */
export const FILE_PANEL_WIDTH_RANGE = { min: 240, max: 1600 } as const;

/** A width as the API keeps it: whole, inside the range. */
export const clampFilePanelWidth = (width: number): number =>
  Math.round(Math.min(Math.max(width, FILE_PANEL_WIDTH_RANGE.min), FILE_PANEL_WIDTH_RANGE.max));

const isChatSideSetting = (value: unknown): value is ChatSideSetting => value === "center" || value === "right";
const isWidth = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= FILE_PANEL_WIDTH_RANGE.min && value <= FILE_PANEL_WIDTH_RANGE.max;
/** Whole pixels the API keeps for the chat (features/chats/beside/panes.ts has the same range). */
const isChatWidth = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 320 && value <= 720;

/** The layout part of a document as the API sent it; null when it has none. Fields that don't fit read as unset. */
export function layoutFrom(document: unknown): LayoutSettings | null {
  if (!document || typeof document !== "object") return null;
  const part = (document as { layout?: unknown }).layout;
  if (!part || typeof part !== "object") return null;
  const { chatSide, filePanelWidth, chatWidth } = part as { chatSide?: unknown; filePanelWidth?: unknown; chatWidth?: unknown };
  return {
    chatSide: isChatSideSetting(chatSide) ? chatSide : null,
    filePanelWidth: isWidth(filePanelWidth) ? filePanelWidth : null,
    ...("chatWidth" in part ? { chatWidth: isChatWidth(chatWidth) ? chatWidth : null } : {}),
  };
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
    (change: Partial<LayoutSettings>, before: LayoutSettings | null, reverts: readonly (() => void)[]) => {
      const count = changes.get(workspaceId);
      return api.request<unknown>("PATCH", settingsPath(workspaceId), layoutPatch(change)).then(
        (document) => {
          if (changes.get(workspaceId) === count) queryClient.setQueryData(key, document);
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
      );
    },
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
      beforeChange(queryClient, workspaceId);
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

// The left menu ---------------------------------------------------------------------------------

/** The sections that aren't in the person's left menu, as the API sent them; null in a document without that part. */
export function hiddenFrom(document: unknown): string[] | null {
  if (!document || typeof document !== "object") return null;
  const part = (document as { menu?: unknown }).menu;
  if (!part || typeof part !== "object") return null;
  const { hidden } = part as { hidden?: unknown };
  return Array.isArray(hidden) ? [...new Set(hidden.filter(isSectionId))] : null;
}

const menuKey = (workspaceId: string) => personKey(`otterflo.menu.${workspaceId}`);

/**
 * The menu's changes that are being saved, one after another, by workspace. `saved` is the list the API
 * has, as far as this tab knows: it shows again when a change can't be saved.
 */
const savingMenu = new Map<string, { saved: string[]; last: Promise<void> }>();

/** One of the browser's tabs at a time, where the browser has a way to see to that. */
function oneTab<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, work) : work();
}

/**
 * Takes a section out of the person's left menu, or puts it back: on screen at once, then saved. The API
 * keeps the list whole, so each change reads the newest one first and changes only its own section in it.
 * A tab that has been open for a while would bring back what the person hid in another one otherwise.
 */
export function changeMenu(queryClient: QueryClient, workspaceId: string, section: string, hidden: boolean): void {
  beforeChange(queryClient, workspaceId);
  const count = changes.get(workspaceId);
  const key = uiSettingsKeys.settings(workspaceId);
  const path = settingsPath(workspaceId);
  const changed = (list: string[]) => (hidden ? [...new Set([...list, section])] : list.filter((id) => id !== section));
  const show = (list: string[]) => queryClient.setQueryData<unknown>(key, (now: unknown) => ({ ...(now && typeof now === "object" ? now : {}), menu: { hidden: list } }));

  const shown = hiddenFrom(queryClient.getQueryData(key)) ?? [];
  show(changed(shown));
  const saving = savingMenu.get(workspaceId) ?? { saved: shown, last: Promise.resolve() };
  savingMenu.set(workspaceId, saving);
  const mine = saving.last.then(async () => {
    try {
      const document = await oneTab(`otterflo.menu.${workspaceId}`, async () => {
        const newest = hiddenFrom(await api.request<unknown>("GET", path)) ?? saving.saved;
        return api.request<unknown>("PATCH", path, { menu: { hidden: changed(newest) } });
      });
      saving.saved = hiddenFrom(document) ?? changed(saving.saved);
      if (changes.get(workspaceId) !== count) return;
      // A read that was asked before the save would put the section back.
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, document);
    } catch {
      toast.error("Couldn't save your menu.");
      // What was changed since is on its way, and its answer says how the menu stands.
      if (changes.get(workspaceId) === count) show(saving.saved);
    } finally {
      if (saving.last === mine) savingMenu.delete(workspaceId);
    }
  });
  saving.last = mine;
}

export interface MenuSettings {
  /** The sections that aren't in the menu, by id. */
  hidden: string[];
  /** Null until the API has said what is hidden, and on a server that doesn't keep it. */
  change: ((section: string, hidden: boolean) => void) | null;
}

/**
 * What the person took out of their left menu, and a way to change it. Until the API answers, it is what
 * this device saw last, so nothing comes and goes when the app starts. On a server that doesn't keep it
 * nothing is hidden, because nothing could bring it back there.
 */
export function useMenuSettings(workspaceId: string): MenuSettings {
  const queryClient = useQueryClient();
  const { data, error } = useQuery(uiSettingsQuery(workspaceId));
  const fromApi = hiddenFrom(data);
  // A change to the side panel can be in the document before the first answer: only an answer has `updatedAt`.
  const answered = data && typeof data === "object" ? "updatedAt" in data : isApiError(error, "not_found") || isApiError(error, "forbidden");
  const hidden = fromApi ?? (answered ? [] : readStored(menuKey(workspaceId), [], isStringArray));

  useEffect(() => {
    if (answered) writeStored(menuKey(workspaceId), hidden);
  }, [workspaceId, answered, hidden.join(",")]);

  const change = useCallback((section: string, hide: boolean) => changeMenu(queryClient, workspaceId, section, hide), [workspaceId, queryClient]);
  return { hidden, change: fromApi ? change : null };
}
