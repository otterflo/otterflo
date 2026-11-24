import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { ChatStopKey } from "@/features/chats/chat-stop-key";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { isTableTab } from "@/features/sources/table-tab";
import { childrenOf, getNode, pathOf } from "@/lib/tree/tree-state";
import type { ChatPanelFile } from "@/shell/slots";
import { useShellSlot } from "@/shell/slots";
import { SplitView } from "@/shell/split-view";
import { EditorPanel } from "./editor/editor-panel";
import { filesStore, useFilesState } from "./files-store";
import { FirstRun } from "./first-run";
import { useFileActions } from "./use-file-actions";
import { useTeamsByRoot } from "./use-teams";

/** The files route's search: `?file=` is the file in view, `?chat=` the chat beside it. */
export interface FilesSearch {
  file?: string;
  chat?: string;
}

export function validateFilesSearch(search: Record<string, unknown>): FilesSearch {
  return {
    file: typeof search.file === "string" && search.file ? search.file : undefined,
    chat: typeof search.chat === "string" && search.chat ? search.chat : undefined,
  };
}

interface Layout {
  swapped: boolean;
  maximized: boolean;
}

const isLayout = (value: unknown): value is Layout =>
  Boolean(value) &&
  typeof (value as Layout).swapped === "boolean" &&
  typeof (value as Layout).maximized === "boolean";

/**
 * The files workbench (W04): the chat column and the editor side by side, with a handle to
 * resize them. An empty folder shows the first-run state (W03) instead. The URL follows the file
 * in view, so links to `/?file=<id>` open it.
 */
export function FilesWorkbench() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const actions = useFileActions();
  const { byRoot } = useTeamsByRoot();
  const ChatPanel = useShellSlot("chatPanel");
  const search = useSearch({ strict: false }) as FilesSearch;
  const navigate = useNavigate();
  const [layout, setLayout] = useStoredState<Layout>("otterflo.files.layout", { swapped: false, maximized: false }, isLayout);

  // A link to a file opens it once the tree has loaded; then the URL follows the open tab.
  const linkHandled = useRef(false);
  useEffect(() => {
    if (!state.loaded) return;
    if (!linkHandled.current) {
      linkHandled.current = true;
      if (search.file && state.nodes.get(search.file)?.kind === "file") actions.open(search.file);
      else if (isTableTab(search.file)) filesStore(workspace.id).openFile(search.file!);
      return;
    }
    if (search.file && search.file !== files.tabs.active && state.nodes.get(search.file)?.kind === "file") {
      actions.open(search.file);
    } else if (search.file && search.file !== files.tabs.active && isTableTab(search.file)) {
      filesStore(workspace.id).openFile(search.file);
    }
    // Only a new URL opens a file here; tab changes update the URL below.
  }, [state.loaded, search.file]);

  useEffect(() => {
    if (!linkHandled.current) return;
    const active = files.tabs.active ?? undefined;
    if (active === search.file) return;
    void navigate({ to: ".", search: (previous: FilesSearch) => ({ ...previous, file: active }), replace: true });
  }, [files.tabs.active, search.file, navigate]);

  const active = files.tabs.active ? getNode(state, files.tabs.active) : undefined;
  const activeFile = useMemo<ChatPanelFile | null>(
    () =>
      active && active.kind === "file"
        ? { nodeId: active.id, name: active.name, path: pathOf(state, active.id) ?? active.path, version: active.version ?? null }
        : null,
    [active, state],
  );

  const selected = files.selectedId ? getNode(state, files.selectedId) : undefined;
  const emptyFolder =
    state.loaded && files.tabs.tabs.length === 0 && selected?.kind === "folder" && childrenOf(state, selected.id).length === 0
      ? selected
      : null;
  if (emptyFolder) return <FirstRun folder={emptyFolder} team={byRoot.get(emptyFolder.rootId)} />;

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
    files.tabs.tabs.length > 0 ? (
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
