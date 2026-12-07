import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ChatStopKey } from "@/features/chats/chat-stop-key";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { sourcesQuery } from "@/features/sources/api";
import { isTableTab, parseTableTab, tableTabId } from "@/features/sources/table-tab";
import { at, idFromSlug, type Target, workspaceRelativePath } from "@/lib/links";
import { isMapTab, MAP_TAB_ID } from "@/features/workspace-map/map-tab";
import { isCodeTab } from "@/features/github/format";
import { childrenOf, getNode, pathOf } from "@/lib/tree/tree-state";
import { useDesignFocus } from "@/features/design/design-focus";
import { isDesignNode } from "./display-name";
import type { ChatPanelFile } from "@/shell/slots";
import { useRegisterLayout, type LayoutPreset, type PanelControl } from "@/shell/layout-store";
import { useShellSlot } from "@/shell/slots";
import { SplitView } from "@/shell/split-view";
import { EditorPanel } from "./editor/editor-panel";
import { filesStore, useFilesState } from "./files-store";
import { FirstRun } from "./first-run";
import { FilesHome } from "./home/home-page";
import { workbenchView } from "./home/home-tab";
import { useFileActions } from "./use-file-actions";
import { useTeamsByRoot } from "./use-teams";

/** The files routes' search: `?chat=` is the chat beside the file. The file is in the path. */
export interface FilesSearch {
  chat?: string;
}

export function validateFilesSearch(search: Record<string, unknown>): FilesSearch {
  return { chat: typeof search.chat === "string" && search.chat ? search.chat : undefined };
}

/** The files routes' params: a file (`{name}-{id}`), or a table (`{source}-{id}` and `schema.table`). */
export interface FilesParams {
  file?: string;
  source?: string;
  table?: string;
  /** The address is the workspace map's, `/w/{ws}/map` (W116): no router param, read from the path. */
  map?: boolean;
  /** The address is a design's preview, `/w/{ws}/files/{name}-{id}/preview`: read from the path. */
  preview?: boolean;
}

/** The tab an address opens: the file's node id, or the table's tab id. */
export function linkedTab(params: FilesParams): string | undefined {
  if (params.map) return MAP_TAB_ID;
  if (params.file) return idFromSlug(params.file) ?? undefined;
  const sourceId = idFromSlug(params.source);
  return sourceId && params.table ? tableTabId(sourceId, params.table) : undefined;
}

/** Where a tab lives: its file, its table, or the workspace's home with no tab open. */
export function tabTarget(
  tabId: string | null | undefined,
  names: { file: (id: string) => string | undefined; source: (id: string) => string | undefined; design?: (id: string) => boolean },
): Target {
  if (!tabId) return at.home();
  if (isMapTab(tabId)) return at.map();
  // A repo's file at a branch (W114b) has no address of its own yet: the workspace's home.
  if (isCodeTab(tabId)) return at.home();
  // A design's tab shows its preview, at an address of its own: the design's file address opens
  // it in Design (contracts/design.md, "Where a design opens").
  if (names.design?.(tabId)) return at.designPreview({ id: tabId, name: names.file(tabId) });
  const table = parseTableTab(tabId);
  if (table) return at.table({ id: table.sourceId, name: names.source(table.sourceId) }, table.tableId);
  return at.file({ id: tabId, name: names.file(tabId) });
}

const PREVIEW_TO = at.designPreview({ id: "" }).to;
const PREVIEW_PATH = /^\/files\/[^/]+\/preview$/;

/** Whether the address in the bar is already where `target` points. */
export function showsTarget(params: FilesParams, target: Target): boolean {
  const want = target.params ?? {};
  if (want.file) return params.file === want.file && Boolean(params.preview) === (target.to === PREVIEW_TO);
  if (want.source) return params.source === want.source && params.table === want.table;
  if (target.to === at.map().to) return Boolean(params.map);
  return !params.file && !params.source && !params.map;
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

const CHAT_KEY = "mod+j";
const FILE_KEY = "alt+mod+b";

/**
 * The files workbench (W04): the chat column and the editor side by side, with a handle to
 * resize them. An empty folder shows the first-run state (W03) instead. The URL follows the file
 * in view (`/w/{ws}/files/{name}-{id}`, its name kept up to date), so links to it open it.
 */
export function FilesWorkbench() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const actions = useFileActions();
  const { byRoot } = useTeamsByRoot();
  const ChatPanel = useShellSlot("chatPanel");
  const search = useSearch({ strict: false }) as FilesSearch;
  const routeParams = useParams({ strict: false }) as FilesParams;
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const rest = workspaceRelativePath(pathname);
  const params: FilesParams = rest === "/map" ? { ...routeParams, map: true } : PREVIEW_PATH.test(rest) ? { ...routeParams, preview: true } : routeParams;
  const linked = linkedTab(params);
  const navigate = useNavigate();
  const [layout, setLayout] = useStoredState<Layout>("otterflo.files.layout", { swapped: false, maximized: false }, isLayout);

  // A link to a file opens it once the tree has loaded; then the URL follows the open tab. The
  // workspace's own address is Files Home (W139): arriving there takes the tab out of view, its tabs
  // kept, unless the tab in view has no address of its own (a repo's file at a branch) and Files was open.
  // A design's file address is its old one: it opens the design in Design instead, in place of this
  // history entry (contracts/web-addresses.md, "Redirects"); its preview's address opens the preview.
  const linkedNode = linked ? state.nodes.get(linked) : undefined;
  const linkedDesign = state.loaded && !params.preview && isDesignNode(linkedNode, state) ? linkedNode! : null;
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
      if (first || (before !== undefined && tabHasAddress)) filesStore(workspace.id).goHome();
      return;
    }
    if (linkedDesign) {
      void navigate({ ...at.design(linkedDesign), replace: true });
      return;
    }
    if (!first && linked === files.tabs.active) return;
    // A design's preview, or a file as itself: inside a design too, raw (the problem bar's link to a broken one).
    if (linkedNode?.kind === "file" || isDesignNode(linkedNode, state)) actions.preview(linked);
    else if (isTableTab(linked) || isMapTab(linked)) filesStore(workspace.id).openFile(linked);
    // Only a new URL opens a file here; tab changes update the URL below.
  }, [state.loaded, linked]);

  // The address of the open tab, with the name the reader sees now (a rename puts it right).
  const tableOpen = isTableTab(files.tabs.active);
  const sources = useQuery({ ...sourcesQuery(workspace.id), enabled: tableOpen });
  const activeNode = files.tabs.active ? state.nodes.get(files.tabs.active) : undefined;
  const sourceName = tableOpen ? sources.data?.find((source) => source.id === parseTableTab(files.tabs.active)?.sourceId)?.name : undefined;
  const target = tabTarget(files.tabs.active, { file: () => activeNode?.name, source: () => sourceName, design: () => isDesignNode(activeNode, state) });
  const targetKey = target.params ? `${target.to}|${target.params.file ?? ""}|${target.params.source ?? ""}|${target.params.table ?? ""}` : target.to;
  const showing = showsTarget(params, target);
  useEffect(() => {
    // A design's old address is on its way to Design (above).
    if (!linkHandled.current || showing || linkedDesign) return;
    // The store moved on since this render (Home took the tab out of view): the next render decides.
    if (filesStore(workspace.id).getSnapshot().tabs.active !== files.tabs.active) return;
    void navigate({ ...target, search: (previous: FilesSearch) => previous, replace: true });
  }, [targetKey, showing, navigate, linkedDesign]);

  const active = files.tabs.active ? getNode(state, files.tabs.active) : undefined;
  // A design's selected layer rides along on its chip (W105).
  const focus = useDesignFocus(active && isDesignNode(active, state) ? active.id : null);
  const activeFile = useMemo<ChatPanelFile | null>(
    () =>
      active && (active.kind === "file" || isDesignNode(active, state))
        ? { nodeId: active.id, name: active.name, path: pathOf(state, active.id) ?? active.path, version: active.version ?? null, detail: focus?.label ?? null }
        : null,
    [active, state, focus?.label],
  );

  // The title bar's layout buttons and menu (W78–W79), while a file is open beside the chat.
  const hasFile = files.tabs.active !== null;
  const panels: PanelControl[] = hasFile
    ? [
        { id: "chat", label: "Chat", place: "middle", open: !layout.maximized, toggle: () => setLayout(toggleChat), shortcut: CHAT_KEY },
        { id: "file", label: "File panel", place: "right", open: !layout.fileHidden, toggle: () => setLayout(toggleFile), shortcut: FILE_KEY },
      ]
    : [];
  const side = layout.swapped ? (["file", "chat"] as const) : (["chat", "file"] as const);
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
          panes: layout.swapped ? ["chat", "file"] : ["file", "chat"],
          active: false,
          select: () => setLayout((previous) => ({ ...previous, swapped: !previous.swapped, maximized: false, fileHidden: false })),
        },
        { id: "reset", label: "Reset layout", panes: ["chat", "file"], active: false, select: () => setLayout(DEFAULT_LAYOUT) },
      ]
    : [];
  useRegisterLayout(panels, presets);

  // ⌘J shows or hides the chat, ⌥⌘B the file panel.
  useEffect(() => {
    if (!hasFile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchesShortcut(event, CHAT_KEY)) {
        event.preventDefault();
        setLayout(toggleChat);
      } else if (matchesShortcut(event, FILE_KEY)) {
        event.preventDefault();
        setLayout(toggleFile);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasFile, setLayout]);

  // On its way to Design: nothing of Files shows meanwhile.
  if (linkedDesign) return null;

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
      chatId={search.chat ?? null}
      setChatId={(chatId) =>
        void navigate({ to: ".", search: (previous: FilesSearch) => ({ ...previous, chat: chatId ?? undefined }) })
      }
    />
  );
  const editor =
    files.tabs.active !== null ? (
      <EditorPanel
        maximized={layout.maximized}
        onToggleMaximize={() => setLayout((previous) => ({ ...previous, maximized: !previous.maximized }))}
        onSwap={() => setLayout((previous) => ({ ...previous, swapped: !previous.swapped, maximized: false }))}
      />
    ) : null;

  let content: ReactNode;
  if (editor && layout.maximized) {
    // The chat column isn't mounted here, so this keeps ⌘. stopping the chat's run.
    content = (
      <>
        {editor}
        <ChatStopKey chatId={search.chat ?? null} />
      </>
    );
  } else if (editor && layout.fileHidden) {
    content = chat;
  } else if (editor && layout.swapped) {
    content = (
      <SplitView
        storageKey="files-swapped"
        primary={editor}
        secondary={chat}
        defaultWidth={420}
        minWidth={320}
        minPrimaryWidth={360}
        label="Resize the chat"
      />
    );
  } else {
    content = (
      <SplitView
        storageKey="files"
        primary={chat}
        secondary={editor ?? undefined}
        extraWidth={files.historyOpen ? 280 : 0}
        label="Resize the editor"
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
