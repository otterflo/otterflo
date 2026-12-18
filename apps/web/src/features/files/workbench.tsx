import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ChatStopKey } from "@/features/chats/chat-stop-key";
import { ChatTabStrip } from "@/features/chats/chat-tab-strip";
import { chatTabsStore, NEW_CHAT, useChatTabs } from "@/features/chats/chat-tabs";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { sourcesQuery } from "@/features/sources/api";
import { isTableTab, parseTableTab, tableTabId } from "@/features/sources/table-tab";
import { at, idFromSlug, type Target, workspaceRelativePath } from "@/lib/links";
import { isMapTab } from "@/features/workspace-map/map-tab";
import { teamsQuery } from "@/lib/api/queries";
import { GUIDE_TAB_ID, isChangesTab, isGuideTab, isPageTab, isPullTab, pageTabContext, parsePullTab, pullNumber, pullTabId, teamspaceOfTab, teamspaceTabId } from "./page-tabs";
import { isCodeTab } from "@/features/github/format";
import { repoTabParam, type RepoTab } from "@/features/github/repo-tabs";
import { mountsQuery } from "@/features/github/api";
import { childrenOf, getNode, pathOf } from "@/lib/tree/tree-state";
import { useDesignFocus } from "@/features/design/design-focus";
import { isDesignNode, isSkillNode } from "./display-name";
import type { ChatPanelFile } from "@/shell/slots";
import { useRegisterLayout, type LayoutPreset, type PanelControl } from "@/shell/layout-store";
import { useShellSlot } from "@/shell/slots";
import { SplitView } from "@/shell/split-view";
import { ChatCloseContext } from "@/features/chats/chat-header";
import { DEFAULT_CHAT_SIDE, otherSide, swappedOf, useChatSide, type ChatSide } from "./chat-side";
import { clampFilePanelWidth, useLayoutSettings } from "@/features/side-panel/ui-settings";
import { EditorPanel } from "./editor/editor-panel";
import { filesStore, useFilesState } from "./files-store";
import { FirstRun } from "./first-run";
import { validateAskSearch, type AskSearch } from "@/features/home/ask";
import { FilesHome } from "./home/home-page";
import { isHome, workbenchView } from "./home/home-tab";
import { useFileActions } from "./use-file-actions";
import { useTeamsByRoot } from "./use-teams";
import { HOME_TAB_LIMITS, trimChatTabs, trimFileTabs } from "@/features/home/home-keeps";
import { chatsListQuery } from "@/features/chats/api";

/**
 * The files routes' search: `?chat=` is the chat beside the file. The file is in the path. On Home,
 * `?ask=1` focuses the ask box (features/home/ask.ts).
 */
export interface FilesSearch extends AskSearch {
  chat?: string;
  /** A pull request's address only: the file its Files tab opens at (./activity.tsx). */
  path?: string;
  /** A repo folder's address only: its tab other than Code (`pulls`, `branches`, `issues`; features/github/repo-tabs.ts). */
  tab?: Exclude<RepoTab, "code">;
}

export function validateFilesSearch(search: Record<string, unknown>): FilesSearch {
  return { chat: typeof search.chat === "string" && search.chat ? search.chat : undefined, tab: repoTabParam(search.tab), ...validateAskSearch(search) };
}

/**
 * The files routes' params: a file (`{name}-{id}`), a table (`{source}-{id}` and `schema.table`),
 * or a teamspace's page (`{name}-{id}`); the Guide is read from the path.
 */
export interface FilesParams {
  file?: string;
  source?: string;
  table?: string;
  teamspace?: string;
  /** A pull request's address (`/repos/{repo}-{id}/pulls/{number}`, ./activity.tsx): the mount, the number and its tab's segment. */
  repo?: string;
  number?: string;
  pullTab?: string;
  /** The address is the Guide's, `/w/{ws}/guide` (read from the path). */
  guide?: boolean;
  /**
   * The address is a design's old preview address, `/w/{ws}/files/{name}-{id}/preview` (read from
   * the path): it opens the design here, and the address becomes the design's own.
   */
  preview?: boolean;
}

const PREVIEW_PATH = /^\/files\/[^/]+\/preview$/;

/** The params of a workbench address: the route's, with what only its path says (`rest`: past `/w/{ws}`). */
export function filesParams(routeParams: FilesParams, rest: string): FilesParams {
  const params: FilesParams = { ...routeParams };
  if (PREVIEW_PATH.test(rest)) params.preview = true;
  if (rest === "/guide") params.guide = true;
  return params;
}

/** The tab an address opens: the file's node id, the table's tab id, or a page's (./page-tabs.ts). */
export function linkedTab(params: FilesParams): string | undefined {
  if (params.file) return idFromSlug(params.file) ?? undefined;
  if (params.guide) return GUIDE_TAB_ID;
  if (params.teamspace) {
    const teamId = idFromSlug(params.teamspace);
    return teamId ? teamspaceTabId(teamId) : undefined;
  }
  if (params.repo) {
    const mountId = idFromSlug(params.repo);
    const number = pullNumber(params.number);
    return mountId && number !== null ? pullTabId(mountId, number) : undefined;
  }
  const sourceId = idFromSlug(params.source);
  return sourceId && params.table ? tableTabId(sourceId, params.table) : undefined;
}

/** The names a tab's address carries, the ones the reader sees now. */
export interface TabNames {
  file: (id: string) => string | undefined;
  source: (id: string) => string | undefined;
  team?: (id: string) => string | undefined;
  /** A mount's repo, `acme/api`, for a pull request's address. */
  repo?: (mountId: string) => string | undefined;
}

/** Where a tab lives: its file, its table, its page, or the workspace's home with no tab open. */
export function tabTarget(tabId: string | null | undefined, names: TabNames): Target {
  if (!tabId) return at.home();
  // A repo's file at a branch (W114b) has no address of its own yet: the workspace's home. So has
  // a map tab kept from before the map became the Guide (it is pruned once the tree loads), and a
  // turn's changes (contracts/git-changes.md).
  if (isCodeTab(tabId) || isMapTab(tabId) || isChangesTab(tabId)) return at.home();
  const pull = parsePullTab(tabId);
  if (pull) return at.pull({ id: pull.mountId, repo: names.repo?.(pull.mountId) }, pull.number);
  if (isGuideTab(tabId)) return at.guide();
  const teamId = teamspaceOfTab(tabId);
  if (teamId) return at.teamspace({ id: teamId, name: names.team?.(teamId) });
  const table = parseTableTab(tabId);
  if (table) return at.table({ id: table.sourceId, name: names.source(table.sourceId) }, table.tableId);
  return at.file({ id: tabId, name: names.file(tabId) });
}

/** Whether the address in the bar is already where `target` points (a design's old preview address never is). */
export function showsTarget(params: FilesParams, target: Target): boolean {
  const want = target.params ?? {};
  if (want.file) return params.file === want.file && !params.preview;
  if (want.source) return params.source === want.source && params.table === want.table;
  if (want.teamspace) return params.teamspace === want.teamspace;
  // A pull request's page, whichever of its tabs the address shows; its name is only for reading.
  if (want.repo) return Boolean(params.repo) && idFromSlug(params.repo) === idFromSlug(want.repo) && params.number === want.number;
  if (target.to === at.guide().to) return Boolean(params.guide);
  return !params.file && !params.source && !params.teamspace && !params.guide && !params.repo;
}

/**
 * How the chat and the file share the main area (W79): side by side (swapped puts the file at the
 * left), the file alone (`maximized`), or the chat alone (`fileHidden`).
 */
export interface Layout {
  swapped: boolean;
  maximized: boolean;
  fileHidden?: boolean;
}

const isLayout = (value: unknown): value is Layout =>
  Boolean(value) &&
  typeof (value as Layout).swapped === "boolean" &&
  typeof (value as Layout).maximized === "boolean" &&
  ["undefined", "boolean"].includes(typeof (value as Layout).fileHidden);

export const DEFAULT_LAYOUT: Layout = { swapped: false, maximized: false, fileHidden: false };

/** The chat's button (⌘J): hiding it shows the file alone; hiding the file shows the chat alone. */
export function toggleChat(layout: Layout): Layout {
  if (layout.maximized) return { ...layout, maximized: false };
  return { ...layout, maximized: true, fileHidden: false };
}

/** The file panel's button (⌥⌘B); the two never hide each other's last panel. */
export function toggleFile(layout: Layout): Layout {
  if (layout.fileHidden) return { ...layout, fileHidden: false };
  return { ...layout, fileHidden: true, maximized: false };
}

/** The chat header's ✕ beside a file (3T06-0): the chat goes, the file takes the whole width. */
export function closeChat(layout: Layout): Layout {
  return { ...layout, maximized: true, fileHidden: false };
}

/** A file opened (from a chat, the tree, a link) shows in its panel, even while the chat was alone. */
export function showFile(layout: Layout): Layout {
  return layout.fileHidden ? { ...layout, fileHidden: false } : layout;
}

/** The panes on screen, left to right: the chat and the file side by side, or one alone. */
export type Panes = readonly ["chat"] | readonly ["file"] | readonly ["chat", "file"] | readonly ["file", "chat"];

/**
 * What the workbench shows (3T06-0, 3TJ2-0): with no file open, the chat alone; the file alone
 * while the chat is closed, or no chat tab is open (`hasChat: false`); the chat alone while the
 * file panel is; else both, the chat in the center with the file at the right, or swapped
 * (`chatSide: "right"`). With neither open the workbench shows Home (./home/home-tab.ts).
 */
export function panesOf(layout: Pick<Layout, "maximized" | "fileHidden">, chatSide: ChatSide, hasFile: boolean, hasChat = true): Panes {
  if (!hasFile) return ["chat"];
  if (!hasChat) return ["file"];
  if (layout.maximized) return ["file"];
  if (layout.fileHidden) return ["chat"];
  return swappedOf(chatSide) ? ["file", "chat"] : ["chat", "file"];
}

/** The file panel's width beside the chat in the center (3T06-0). */
export const FILE_PANEL_WIDTH = 500;

const CHAT_KEY = "mod+j";
const FILE_KEY = "alt+mod+b";

/**
 * The files workbench (W04): the chat column and the editor side by side, with a handle to
 * resize them. An empty folder shows the first-run state (W03) instead. The URL follows the file
 * in view (`/w/{ws}/files/{name}-{id}`, its name kept up to date), so links to it open it.
 */
export function FilesWorkbench() {
  const { me, workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const actions = useFileActions();
  const { byRoot } = useTeamsByRoot();
  const ChatPanel = useShellSlot("chatPanel");
  const search = useSearch({ strict: false }) as FilesSearch;
  const routeParams = useParams({ strict: false }) as FilesParams;
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const params = filesParams(routeParams, workspaceRelativePath(pathname));
  const linked = linkedTab(params);
  const navigate = useNavigate();
  const [layout, setLayout] = useStoredState<Layout>("otterflo.files.layout", { swapped: false, maximized: false }, isLayout);
  // Which side the chat sits on is the person's own, on every device (./chat-side.ts).
  const [chatSide, setChatSide] = useChatSide(workspace.id);
  // So is the file panel's width (`layout.filePanelWidth`, contracts/side-panel.md).
  const [layoutSettings, changeLayoutSettings] = useLayoutSettings(workspace.id);
  const swapSides = () => {
    setChatSide(otherSide);
    setLayout((previous) => ({ ...previous, maximized: false, fileHidden: false }));
  };

  // The chat column's tabs (features/chats/chat-tabs.ts): the address's `?chat=` opens its chat
  // in a tab (`?chat=new` the New chat tab), and the tab in view is what the column shows.
  const chatTabs = useChatTabs(me.user.id, workspace.id);
  const chatTabStore = chatTabsStore(me.user.id, workspace.id);
  const urlChat = search.chat;
  useEffect(() => {
    if (!urlChat) return;
    if (urlChat === NEW_CHAT) {
      if (chatTabs.tabs.active !== NEW_CHAT) chatTabStore.openNew();
    } else if (urlChat !== chatTabs.tabs.active) chatTabStore.open(urlChat);
  }, [urlChat]);
  const activeChat = chatTabs.tabs.active === NEW_CHAT ? null : chatTabs.tabs.active;
  // No chat tab open (all closed): no chat column. The address can still name one, which opens it.
  const hasChat = Boolean(urlChat) || chatTabs.tabs.tabs.length > 0;
  // The last file closed while chats are open: the chat takes the whole width, not Home. Home
  // itself (+ New, the workspace's address) takes the tab out of view on purpose and selects Home.
  const hadFile = useRef(files.tabs.active !== null);
  useEffect(() => {
    const had = hadFile.current;
    hadFile.current = files.tabs.active !== null;
    if (!had || files.tabs.active !== null || urlChat || isHome(files.selectedId)) return;
    const tab = chatTabStore.getSnapshot().tabs.active;
    if (tab) showChatTab(tab);
  }, [files.tabs.active]);
  const shownChat = urlChat === NEW_CHAT ? null : urlChat && urlChat !== chatTabs.tabs.active ? urlChat : activeChat;
  /** Puts the tab in view (a chat, or `NEW_CHAT`) in the address. */
  const showChatTab = (id: string | null) =>
    void navigate({ to: ".", search: (previous: FilesSearch) => ({ ...previous, chat: id ?? undefined }) });
  const chatTabActions = {
    onActivate: (id: string) => {
      chatTabStore.activate(id);
      showChatTab(id);
    },
    onClose: (ids: string[]) => {
      chatTabStore.close(ids);
      // A run in a closed chat goes on; the chat is in Chats and its tab can open again.
      showChatTab(chatTabStore.getSnapshot().tabs.active);
    },
    onNew: () => {
      chatTabStore.openNew();
      showChatTab(NEW_CHAT);
    },
  };

  // Home keeps at most 20 file tabs and 10 chat tabs (features/home/home-keeps.ts).
  const chatList = useQuery(chatsListQuery(workspace.id));
  useEffect(() => {
    if (files.tabs.tabs.length > HOME_TAB_LIMITS.files) trimFileTabs(workspace.id);
  }, [files.tabs.tabs.length]);
  useEffect(() => {
    if (chatTabs.tabs.tabs.length <= HOME_TAB_LIMITS.chats) return;
    trimChatTabs(me.user.id, workspace.id, new Set((chatList.data ?? []).filter((chat) => chat.activeRun).map((chat) => chat.id)));
  }, [chatTabs.tabs.tabs.length]);

  // ⌘W closes the active chat tab and ⌃Tab / ⌃⇧Tab move between them, while the chat has focus
  // (the editor does the same for files, ./editor/editor-panel.tsx).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const inChat = document.activeElement instanceof Element && document.activeElement.closest("[data-pane=chat]");
      if (!inChat) return;
      const current = chatTabStore.getSnapshot().tabs;
      if (matchesShortcut(event, "mod+w")) {
        if (!current.active) return;
        event.preventDefault();
        chatTabActions.onClose([current.active]);
      } else if (matchesShortcut(event, "ctrl+tab") || matchesShortcut(event, "ctrl+shift+tab")) {
        event.preventDefault();
        chatTabStore.cycle(event.shiftKey ? -1 : 1);
        showChatTab(chatTabStore.getSnapshot().tabs.active);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });


  // A link to a file opens it once the tree has loaded; then the URL follows the open tab. The
  // workspace's own address is Files Home (W139): arriving there takes the tab out of view, its tabs
  // kept, unless the tab in view has no address of its own (a repo's file at a branch) and Files was open.
  // A design's file address opens its editor here (contracts/design.md, "Where a design opens").
  const linkedNode = linked ? state.nodes.get(linked) : undefined;
  const linkHandled = useRef(false);
  const lastLinked = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!state.loaded) return;
    const first = !linkHandled.current;
    linkHandled.current = true;
    const before = lastLinked.current;
    lastLinked.current = linked;
    if (!linked) {
      const tabHasAddress = target.to !== at.home().to || Boolean(target.params);
      // Home keeps what you open (features/home/home-keeps.ts): arriving at Home shows the tabs
      // opened here or elsewhere, the latest in view, and the address follows it. Home's New screen
      // shows for + New (`?ask=1`), with nothing open, or when the address goes Home from a file.
      if (first ? Boolean(search.ask) : before !== undefined && tabHasAddress) filesStore(workspace.id).goHome();
      else if (first && files.tabs.active === null && !urlChat) {
        const chat = chatTabStore.getSnapshot().tabs.active;
        if (chat) showChatTab(chat);
      }
      return;
    }
    if (!first && linked === files.tabs.active) return;
    // A file or a design as itself: a file inside a design too, raw (the problem bar's link to a broken one).
    if (linkedNode?.kind === "file" || isDesignNode(linkedNode, state) || isSkillNode(linkedNode, state)) actions.show(linked);
    // A table, the Guide, a teamspace's page or a pull request: a tab of its own, kept (Home keeps what you open).
    else if (isTableTab(linked) || isPageTab(linked) || isPullTab(linked)) filesStore(workspace.id).openFile(linked);
    // Only a new URL opens a file here; tab changes update the URL below.
  }, [state.loaded, linked]);

  // The address of the open tab, with the name the reader sees now (a rename puts it right).
  const tableOpen = isTableTab(files.tabs.active);
  const sources = useQuery({ ...sourcesQuery(workspace.id), enabled: tableOpen });
  const activeNode = files.tabs.active ? state.nodes.get(files.tabs.active) : undefined;
  const sourceName = tableOpen ? sources.data?.find((source) => source.id === parseTableTab(files.tabs.active)?.sourceId)?.name : undefined;
  const teams = useQuery({ ...teamsQuery(workspace.id), enabled: teamspaceOfTab(files.tabs.active) !== null });
  const pullOpen = isPullTab(files.tabs.active);
  const mounts = useQuery({ ...mountsQuery(workspace.id), enabled: pullOpen });
  const target = tabTarget(files.tabs.active, {
    file: () => activeNode?.name,
    source: () => sourceName,
    team: (id) => teams.data?.find((team) => team.id === id)?.name,
    repo: (id) => mounts.data?.find((mount) => mount.id === id)?.repo,
  });
  const targetKey = target.params ? `${target.to}|${Object.values(target.params).join("|")}` : target.to;
  // A teamspace's name comes with the teams: until then its address stays as it is.
  const showing = showsTarget(params, target) || (teamspaceOfTab(files.tabs.active) !== null && teams.isPending);
  // A repo folder's `?tab=` on an address that isn't a folder's (a pull request opened from its list) goes.
  const strayTab = Boolean(search.tab) && !target.params?.file;
  useEffect(() => {
    if (!linkHandled.current || (showing && !strayTab)) return;
    // The store moved on since this render (Home took the tab out of view): the next render decides.
    if (filesStore(workspace.id).getSnapshot().tabs.active !== files.tabs.active) return;
    // `?ask=1` focused an ask box as its page opened: it doesn't follow to another tab, nor a pull request's `?path=`,
    // nor a repo folder's `?tab=` (it stays while the address names the same folder, renamed).
    const sameFile = Boolean(target.params?.file) && idFromSlug(target.params?.file) === idFromSlug(params.file);
    void navigate({
      ...target,
      search: (previous: FilesSearch) => ({ ...previous, ask: undefined, ...(pullOpen ? {} : { path: undefined }), ...(sameFile ? {} : { tab: undefined }) }),
      replace: true,
    });
  }, [targetKey, showing, strayTab, navigate]);

  const active = files.tabs.active ? getNode(state, files.tabs.active) : undefined;
  // A design's selected layer rides along on its chip (W105).
  const focus = useDesignFocus(active && isDesignNode(active, state) ? active.id : null);
  const activeFile = useMemo<ChatPanelFile | null>(() => {
    // A teamspace's tab offers its folder as the chat's context; the Guide's offers nothing.
    const page = pageTabContext(files.tabs.active, teams.data ?? []);
    if (page) return { ...page, version: null, detail: null };
    // A skill's tab offers the skill as the chat's context, as a file's does ("Launch email").
    return active && (active.kind === "file" || isDesignNode(active, state) || isSkillNode(active, state))
      ? { nodeId: active.id, name: active.name, path: pathOf(state, active.id) ?? active.path, version: active.version ?? null, detail: focus?.label ?? null }
      : null;
  }, [active, state, focus?.label, files.tabs.active, teams.data]);

  // The layout's buttons (the chat header, the tab bar) and the Layout submenu (W78–W79), while a file is open beside the chat.
  const hasFile = files.tabs.active !== null;
  // A file opened while the chat was alone (from the chat, the tree, a link) shows in its panel.
  const lastActive = useRef(files.tabs.active);
  useEffect(() => {
    const opened = files.tabs.active !== null && files.tabs.active !== lastActive.current;
    lastActive.current = files.tabs.active;
    if (opened) setLayout(showFile);
  }, [files.tabs.active, setLayout]);
  // The chat beside the file: shown, hidden (File only), or none open. ⌘J and the tab bar's chat
  // button show it, or with no chat open start a New chat about the file (its chip in the composer).
  const chatShown = hasChat && !layout.maximized;
  const focusComposer = () =>
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-pane=chat] textarea")?.focus()));
  const showOrStartChat = () => {
    if (!hasChat) {
      chatTabStore.openNew();
      showChatTab(NEW_CHAT);
    }
    setLayout((previous) => ({ ...previous, maximized: false, fileHidden: false }));
    focusComposer();
  };
  /** ⌘J: show the chat (or start one); in the chat already, hide it, as before. */
  const chatKey = () => {
    if (!chatShown) return showOrStartChat();
    const inChat = document.activeElement instanceof Element && document.activeElement.closest("[data-pane=chat]");
    if (inChat) setLayout(toggleChat);
    else focusComposer();
  };
  const chatKeyRef = useRef(chatKey);
  chatKeyRef.current = chatKey;
  const panels: PanelControl[] = hasFile
    ? [
        {
          id: "chat",
          label: "Chat",
          place: "middle",
          open: chatShown,
          toggle: () => (chatShown ? setLayout(toggleChat) : showOrStartChat()),
          shortcut: CHAT_KEY,
        },
        { id: "file", label: "File panel", place: "right", open: !layout.fileHidden, toggle: () => setLayout(toggleFile), shortcut: FILE_KEY },
      ]
    : [];
  const swapped = swappedOf(chatSide);
  const side = swapped ? (["file", "chat"] as const) : (["chat", "file"] as const);
  const presets: LayoutPreset[] = hasFile
    ? [
        {
          id: "both",
          label: "Chat and file",
          panes: side,
          active: !layout.maximized && !layout.fileHidden,
          select: () => setLayout((previous) => ({ ...previous, maximized: false, fileHidden: false })),
        },
        { id: "file", label: "File only", panes: ["file"], active: layout.maximized, select: () => setLayout((previous) => ({ ...previous, maximized: true, fileHidden: false })) },
        { id: "chat", label: "Chat only", panes: ["chat"], active: Boolean(layout.fileHidden), select: () => setLayout((previous) => ({ ...previous, fileHidden: true, maximized: false })) },
        {
          id: "swap",
          label: "Swap sides",
          panes: swapped ? ["chat", "file"] : ["file", "chat"],
          active: false,
          select: swapSides,
        },
        {
          id: "reset",
          label: "Reset layout",
          panes: ["chat", "file"],
          active: false,
          select: () => {
            setLayout(DEFAULT_LAYOUT);
            setChatSide(DEFAULT_CHAT_SIDE);
          },
        },
      ]
    : [];
  useRegisterLayout(panels, presets);

  // ⌘J shows the chat (or starts one) or hides it, ⌥⌘B the file panel.
  useEffect(() => {
    if (!hasFile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchesShortcut(event, CHAT_KEY)) {
        event.preventDefault();
        chatKeyRef.current();
      } else if (matchesShortcut(event, FILE_KEY)) {
        event.preventDefault();
        setLayout(toggleFile);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasFile, setLayout]);

  const selected = files.selectedId ? getNode(state, files.selectedId) : undefined;
  const emptyFolder =
    state.loaded && files.tabs.active === null && selected?.kind === "folder" && childrenOf(state, selected.id).length === 0
      ? selected
      : null;
  if (emptyFolder) return <FirstRun folder={emptyFolder} team={byRoot.get(emptyFolder.rootId)} />;
  // No file in view and no chat named: Files Home (W139).
  if (workbenchView({ activeTab: files.tabs.active, chatId: search.chat }) === "home") return <FilesHome />;

  const chat = (
    <ChatPanel
      workspaceId={workspace.id}
      activeFile={activeFile}
      openFile={(nodeId) => actions.open(nodeId)}
      chatId={shownChat}
      setChatId={(chatId) => {
        // A chat opens in a tab (or takes the place of an untouched New chat); null is a New chat.
        if (chatId) chatTabStore.open(chatId);
        else chatTabStore.openNew();
        showChatTab(chatId ?? NEW_CHAT);
      }}
      // A deleted chat (or one gone from reach) closes its tab rather than leaving a New chat.
      onChatGone={(chatId) => chatTabActions.onClose([chatId])}
      onSent={(chatId) => chatTabStore.keep(chatId)}
      tabs={<ChatTabStrip {...chatTabActions} />}
    />
  );
  const editor =
    files.tabs.active !== null ? (
      <EditorPanel
        chatButton={chatShown ? null : { kind: hasChat ? "show" : "new", onClick: showOrStartChat }}
        maximized={layout.maximized}
        onToggleMaximize={() => setLayout((previous) => ({ ...previous, maximized: !previous.maximized }))}
        swapped={swapped}
        onSwap={swapSides}
      />
    ) : null;

  // The chat's ✕ beside a file closes it: the file takes the whole width (3T06-0).
  const closableChat = editor ? <ChatCloseContext.Provider value={() => setLayout(closeChat)}>{chat}</ChatCloseContext.Provider> : chat;
  const panes = panesOf(layout, chatSide, editor !== null, hasChat);
  let content: ReactNode;
  if (panes.length === 1 && panes[0] === "file") {
    // The chat column isn't mounted here, so this keeps ⌘. stopping the chat's run.
    content = (
      <>
        {editor}
        <ChatStopKey chatId={shownChat} />
      </>
    );
  } else if (panes.length === 1) {
    content = chat;
  } else {
    // The chat in the center and the file in a panel at the right (3T06-0), or the file at the
    // left with the chat at the right (3TJ2-0); one width for the file panel either way.
    content = (
      <SplitView
        storageKey="files-panel"
        primary={closableChat}
        secondary={editor ?? undefined}
        secondarySide={panes[0] === "file" ? "left" : "right"}
        defaultWidth={FILE_PANEL_WIDTH}
        minWidth={360}
        minPrimaryWidth={360}
        extraWidth={files.historyOpen ? 280 : 0}
        label="Resize the file panel"
        syncedWidth={layoutSettings?.filePanelWidth ?? null}
        onWidthChange={(width) => changeLayoutSettings({ filePanelWidth: width === null ? null : clampFilePanelWidth(width) })}
      />
    );
  }
  // The page's shortcut scope: the chat column's buttons (⌘. to stop) use it. The editor keeps
  // its own scope inside, and the first-run state above is a page scope of its own.
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1">
      {content}
    </ShortcutScope>
  );
}
