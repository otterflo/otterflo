import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@otterflo/ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { KeepBar } from "@otterflo/ui/components/keep-bar";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDataTransferHorizontalIcon,
  Add01Icon,
  Cancel01Icon,
  HistoryIcon,
  HugeiconsIcon,
  KeyboardIcon,
} from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { authorLabel } from "@/lib/storage/authors";
import type { ConflictError, StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, descendantIds, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { isTableTab } from "@/features/sources/table-tab";
import { TableFileTab, TableTabView } from "@/features/sources/table-tab-view";
import { isCodeTab } from "@/features/github/format";
import { isChangesTab, isPageTab, isPullTab, parseChangesTab, parsePullTab, pullPageAt } from "../page-tabs";
import { gitPreview } from "@/features/github/git-preview";
import { ChangesFileTab } from "@/features/github/changes/changes-file-tab";
import { PullFileTab } from "@/features/github/pull/pull-file-tab";
import { PageFileTab, PageTabView } from "./page-tab";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { useRepoFolders } from "@/features/github/repo-folders";
import { CodeFileTab, RepoCodeView, RepoFolderView } from "@/features/github/repo-view";
import { KitFolderView } from "@/features/design/brand-kit/kit-view";
import { AnyDesignView } from "@/features/design/kinds/open-design";
import { useTaskFiles } from "@/features/tasks/task-files";
import { useTaskSaveGuard, type TaskSaveHold } from "@/features/tasks/task-save-guard";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery, versionsQuery } from "../content";
import { currentPath, displayName, fileRole, isDesignNode, isSkillNode, isTaskFilePath } from "../display-name";
import { itemTitleOf } from "../item-titles";
import { fileKind, isSheetKind, isTextKind, maxEditableBytes } from "../file-kinds";
import { filesStore, useFilesState, type Draft, type FilesState } from "../files-store";
import { tabHints } from "../tabs";
import { NodeIcon } from "../node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { recordFileReviews, refreshReviews } from "../file-reviews";
import { blobPreview, viewedMediaType } from "../preview";
import { showsAgentEdit } from "../review";
import { useFileActions, type SaveOutcome } from "../use-file-actions";
import { useCanWrite } from "../use-teams";
import { HistoryDrawer } from "./history-drawer";
import { FileTabsMenu } from "./tab-menu";
import type { BodyMode, FileBodyProps } from "./file-body";
import { DocKeysCard, MarkdownBody } from "./markdown-body";
import { MarkerFileBar } from "./marker-bar";
import { FileCard, ImagePreview, PdfPreview } from "./media-views";
import { SheetBody, sheetReview } from "./sheet-body";
import { TableKeysCard } from "./sheet/table-keys";
import { SheetView } from "./sheet-view";
import { TaskFileBody, type TaskPageSlots } from "./task-file-body";
import { CodeView, TextEditor } from "./text-views";
import { useAgentReview } from "./use-review";
import { KeepAllFiles } from "@/features/runs/keep-all-files";
import { DocPresence } from "@/features/live/doc-presence";
import { useFollow } from "@/features/live/hooks";
import { NodeFaces } from "@/features/live/node-faces";
import { LiveConnectionNotice, LiveDraftBar, SourceReadOnlyNotice, useRoomPeople } from "@/features/live/page-notices";
import { pageMode, useLivePage } from "@/features/live/use-live-page";
import { useReviewActions, useToReview } from "@/features/runs/use-review";
import { retryDelay } from "./autosave";
import { Breadcrumb, FileBarControls, SaveStatus } from "./file-bar";
import { AskAboutFileButton, AskAboutFileContext } from "./ask-about-file";
import { FileMenu, type FileMenuEntry, type FileMenuExtra } from "./file-menu";
import { ViewSwitch, viewKindOf, viewSwitchSpec } from "./view-switch";
import { ViewingVersion } from "./viewing-version";
import { PanelToggle, usePanelControl } from "@/shell/layout-controls";
import { useLeadingInset, WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cycleTab } from "../tabs";
import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { Kbd } from "@otterflo/ui/components/kbd";
import { ChatsActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { LeadingPanelToggle } from "@/shell/side-panel-header";

/** A skill's page in its tab (features/skills), loaded when one opens. */
const SkillTab = lazy(() => import("@/features/skills/skill-tab").then((module) => ({ default: module.SkillTab })));
/** A turn's changes (contracts/git-changes.md, G1's panel) and a pull request's page (contracts/pull-request-review.md), loaded when one opens. */
const ChangesTab = lazy(() => import("@/features/github/changes/changes-tab").then((module) => ({ default: module.ChangesTab })));
const PullTab = lazy(() => import("@/features/github/pull/pull-tab").then((module) => ({ default: module.PullTab })));

/** A turn's changes or a pull request: tabs of their own, while they are built in development only (features/github/git-preview.ts). */
const isGitTab = (id: string): boolean => (isChangesTab(id) || isPullTab(id)) && gitPreview();

// Autosave's timing lives in ./autosave, which the design canvas shares.
export { retryDelay } from "./autosave";

/**
 * The editor panel (W04, W05): file tabs on a 40px bar (the window's top, which moves the window
 * in the Otterflo app, with the panel's show and hide buttons), the file's place in its team folder,
 * then the file itself. History opens as a drawer at the right. While an agent's changes wait
 * for review, the Keep / Rewind bar floats over the bottom (a page has them under its changes
 * instead); its keys work anywhere in the panel.
 */
export function EditorPanel({
  chatButton = null,
  maximized,
  onToggleMaximize,
  swapped = false,
  onSwap,
}: {
  /**
   * While no chat shows beside the file: the tab bar's first button, a New chat about this file
   * (none open), or Show chat (hidden). ⌘J does the same.
   */
  chatButton?: { kind: "new" | "show"; onClick: () => void } | null;
  maximized: boolean;
  onToggleMaximize: () => void;
  /** The file sits at the left and the chat at the right (3TJ2-0): ⇄ shows pressed. */
  swapped?: boolean;
  onSwap: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const agents = useAgentActivity();
  const taskFiles = useTaskFiles();
  const navigate = useNavigate();
  const [closing, setClosing] = useState<string[] | null>(null);
  // The layout's buttons for the chat and this panel (W78), from the workbench (../workbench.tsx).
  const filePanel = usePanelControl("file");
  // The tab bar is the window's top: clear of the Mac's traffic lights when it's beside the activity bar.
  const inset = useLeadingInset();

  const activeId = files.tabs.active;
  const node = activeId ? getNode(state, activeId) : undefined;
  // A folder where a GitHub repo is mounted opens as the repo (features/github).
  const repos = useRepoFolders(workspace.id, state);
  const repoMount = repos.mountOf(node?.kind === "folder" ? node : null);

  // Warn before leaving with unsaved text.
  const dirty = Object.keys(files.drafts).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // Tabs with the same name (four mark.svg) also name the folder that tells them apart.
  const hints = useMemo(
    () =>
      tabHints(
        files.tabs.tabs.flatMap((id) => {
          const tab = getNode(state, id);
          return tab ? [{ id, label: itemTitleOf(tab, state), folders: ancestorsOf(state, id).map((folder) => displayName(folder, state)).reverse() }] : [];
        }),
      ),
    [files.tabs.tabs, state],
  );

  function requestClose(ids: string[]) {
    if (ids.some((id) => files.drafts[id])) setClosing(ids);
    else for (const id of ids) store.closeFile(id);
  }

  // ⌘W closes the active tab and ⌃Tab / ⌃⇧Tab move between tabs, while the file panel has focus
  // (the chat column does the same for its tabs, ../workbench.tsx).
  const closeActive = useRef(requestClose);
  closeActive.current = requestClose;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const inFiles = document.activeElement instanceof Element && document.activeElement.closest("[data-pane=file]");
      if (!inFiles) return;
      const tabs = store.getSnapshot().tabs;
      if (matchesShortcut(event, "mod+w")) {
        if (!tabs.active) return;
        event.preventDefault();
        closeActive.current([tabs.active]);
      } else if (matchesShortcut(event, "ctrl+tab") || matchesShortcut(event, "ctrl+shift+tab")) {
        event.preventDefault();
        const next = cycleTab(tabs, event.shiftKey ? -1 : 1).active;
        if (next && next !== tabs.active) store.activate(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  return (
    <section
      aria-label="Editor"
      data-pane="file"
      // The first edit makes a preview tab stick (live pages too, whose edits go to their room).
      onInputCapture={() => (activeId && files.tabs.preview === activeId ? store.keepTab(activeId) : undefined)}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <FileTabs
        {...windowDragRegion()}
        leadingInset={inset}
        leading={<LeadingPanelToggle />}
        actions={
          <>
            {chatButton ? <ChatButton kind={chatButton.kind} onClick={chatButton.onClick} /> : null}
            <PanelButton
              label="History"
              icon={HistoryIcon}
              pressed={files.historyOpen}
              onClick={() => store.setHistoryOpen(!files.historyOpen)}
            />
            {/* ⇄ moves the chat to the other side of the file (3T06-0, 3TJ2-0); the chat's own ✕ gives the file the whole width. */}
            {chatButton ? null : <PanelButton label="Swap sides" icon={ArrowDataTransferHorizontalIcon} pressed={swapped} onClick={onSwap} />}
            {/* Hides the file panel, its tabs kept, for the chat alone (⌥⌘B); the chat header brings it back. */}
            {!chatButton && filePanel?.open ? <PanelToggle control={filePanel} /> : null}
            <PanelButton label="Close files" icon={Cancel01Icon} onClick={() => requestClose([...files.tabs.tabs])} />
            <WindowControlsSlot />
          </>
        }
      >
        <FileTabsMenu tabs={files.tabs} onClose={requestClose} onAddToChat={() => (chatButton ? chatButton.onClick() : maximized ? onToggleMaximize() : undefined)}>
        {files.tabs.tabs.map((id) => {
          // Each tab in a span the tab menu finds it by (./tab-menu.tsx).
          const wrap = (tab: ReactNode) => (
            <span key={id} data-tab-id={id} className="contents">
              {tab}
            </span>
          );
          // A database table opened from the tree (W39).
          if (isTableTab(id)) {
            return wrap(<TableFileTab id={id} active={id === activeId} preview={files.tabs.preview === id} onKeep={() => store.keepTab(id)} onSelect={() => store.activate(id)} onClose={() => requestClose([id])} />);
          }
          // The Guide or a teamspace's page (../page-tabs.ts).
          if (isPageTab(id))
            return wrap(<PageFileTab id={id} active={id === activeId} preview={files.tabs.preview === id} onKeep={() => store.keepTab(id)} onSelect={() => store.activate(id)} onClose={() => requestClose([id])} />);
          // A repo's file at a branch (W114b, features/github).
          if (isCodeTab(id))
            return wrap(<CodeFileTab id={id} active={id === activeId} preview={files.tabs.preview === id} onKeep={() => store.keepTab(id)} onSelect={() => store.activate(id)} onClose={() => requestClose([id])} />);
          // A turn's changes and a pull request (features/github/changes, features/github/pull).
          if (isGitTab(id)) {
            const GitFileTab = isPullTab(id) ? PullFileTab : ChangesFileTab;
            return wrap(<GitFileTab id={id} active={id === activeId} preview={files.tabs.preview === id} onKeep={() => store.keepTab(id)} onSelect={() => store.activate(id)} onClose={() => requestClose([id])} />);
          }
          const tab = getNode(state, id);
          if (!tab) return null;
          const working = agents.nodes.has(id) || (isDesignNode(tab, state) && descendantIds(state, id).some((each) => agents.nodes.has(each)));
          const signal = working ? (
            <HalftoneSea state="working" size="row" label="An agent is working on this" />
          ) : files.drafts[id] ? (
            <FileTabDot variant="unsaved" />
          ) : showsAgentEdit(tab, files.kept[id] ?? null) ? (
            <FileTabDot variant="agent" />
          ) : null;
          // W74: pages without ".md", tasks with their status, project.md as its project.
          const role = fileRole(tab, state);
          // What it is, by its title: a project.md its project, a MEMORY.md "Fernway memory", a SKILL.md its skill (../item-titles.ts).
          const name = itemTitleOf(tab, state);
          const hint = hints.get(id);
          const label = hint ? `${name} — ${hint}` : name;
          // Who else has it open (the live view): faces before the tab's own signal.
          const faces = tab.kind === "file" || isDesignNode(tab, state) || isSkillNode(tab, state) ? <NodeFaces nodeId={id} edgeClassName={id === activeId ? "border-background" : "border-sidebar"} /> : null;
          return wrap(
            <FileTab
              active={id === activeId}
              // A single click in the tree opens the preview tab (italic); a double click on it keeps it.
              preview={files.tabs.preview === id}
              onDoubleClick={() => store.keepTab(id)}
              icon={
                repos.mountOf(tab) ? (
                  <RepoFolderIcon />
                ) : (
                  <ItemIcon
                    nodeId={iconNodeId(tab, role)}
                    fallback={
                      <NodeIcon
                        nodeId={tab.id}
                        name={tab.name}
                        mediaType={tab.mediaType}
                        role={role}
                        status={role === "task" ? taskFiles.taskOf(tab)?.status : null}
                        strokeWidth={1.5}
                      />
                    }
                  />
                )
              }
              label={label}
              title={tab.path}
              signal={
                faces ? (
                  <span className="flex items-center gap-1.5 empty:hidden">
                    {faces}
                    {signal}
                  </span>
                ) : (
                  signal
                )
              }
              onSelect={() => store.activate(id)}
              onClose={() => requestClose([id])}
              closeLabel={`Close ${label}`}
            />,
          );
        })}
        </FileTabsMenu>
      </FileTabs>

      {/* Ask about this file, in the bar above the file: the tab menu's Add to chat (./ask-about-file.tsx). */}
      <AskAboutFileContext value={() => (chatButton ? chatButton.onClick() : maximized ? onToggleMaximize() : undefined)}>
      <ShortcutScope className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {activeId && isTableTab(activeId) ? (
            <TableTabView key={activeId} id={activeId} />
          ) : activeId && isCodeTab(activeId) ? (
            <RepoCodeView key={activeId} id={activeId} />
          ) : activeId && isGitTab(activeId) ? (
            // A turn's changes or a pull request's page, beside the chat (../page-tabs.ts).
            <GitTabView key={activeId} id={activeId} />
          ) : activeId && isPageTab(activeId) ? (
            // The Guide or a teamspace's page, beside the chat (../page-tabs.ts).
            <PageTabView key={activeId} id={activeId} />
          ) : node && session && repoMount ? (
            // A GitHub repo's folder (W113d, W114a): the repo, not a folder of Otterflo files.
            <RepoFolderView key={node.id} node={node} mount={repoMount} />
          ) : node && session && isDesignNode(node, state) ? (
            // A design opens in its editor here, beside the tree; Open in Design shows it full width (contracts/design.md, "Where a design opens").
            // A CAD model or a circuit board opens in KindView (features/design/kinds).
            <AnyDesignView key={node.id} node={node} onOpenInDesign={() => void navigate(at.design(node))} />
          ) : node && session && isSkillNode(node, state) ? (
            // A skill opens as its page here, beside the chat (contracts/skills.md, "The skill page").
            <Suspense fallback={<ContentSkeleton />}>
              <SkillTab key={node.id} node={node} />
            </Suspense>
          ) : node && session && node.kind === "folder" && !isDesignNode(node, state) ? (
            // A folder opens in a tab only as a brand kit: its Kit view (W107, features/design/brand-kit).
            <KitFolderView key={node.id} node={node} />
          ) : node && session ? (
            <FileEditor key={node.id} node={node} storage={session.storage} workspaceId={workspace.id} files={files} />
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              {state.loaded ? "That file is gone." : <Spinner variant="current" className="text-muted-foreground" />}
            </div>
          )}
        </div>
        {files.historyOpen && node?.kind === "file" && session ? (
          <HistoryPanel node={node} storage={session.storage} workspaceId={workspace.id} files={files} />
        ) : null}
      </ShortcutScope>
      </AskAboutFileContext>

      <UnsavedDialog
        ids={closing}
        names={(closing ?? []).map((id) => { const closed = getNode(state, id); return closed ? itemTitleOf(closed, state) : "file"; })}
        onCancel={() => setClosing(null)}
        onDiscard={() => {
          for (const id of closing ?? []) store.closeFile(id);
          setClosing(null);
        }}
      />
    </section>
  );
}

/** The chat's button in the tab bar: the Chats icon, with a + for a New chat about this file. */
function ChatButton({ kind, onClick }: { kind: "new" | "show"; onClick: () => void }) {
  const label = kind === "new" ? "New chat about this file" : "Show chat";
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} aria-keyshortcuts="Meta+J" onClick={onClick} className="text-foreground" />}>
        <span className="relative flex size-4">
          <ActivityIcon icon={ChatsActivityIcon} size={16} aria-hidden />
          {kind === "new" ? (
            <span aria-hidden className="absolute -right-1 -bottom-1 flex size-2.5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-sidebar">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={3} className="size-2" />
            </span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        {label}
        <Kbd keys="mod+j" size="xs" variant="quiet" />
      </TooltipContent>
    </Tooltip>
  );
}

function PanelButton({
  label,
  icon,
  pressed,
  onClick,
}: {
  label: string;
  icon: Parameters<typeof HugeiconsIcon>[0]["icon"];
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} aria-pressed={pressed} onClick={onClick} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function HistoryPanel({
  node,
  storage,
  workspaceId,
  files,
}: {
  node: TreeNode;
  storage: StorageClient;
  workspaceId: string;
  files: FilesState;
}) {
  const store = filesStore(workspaceId);
  const actions = useFileActions();
  const tree = useTreeState();
  const [rewinding, setRewinding] = useState<number | null>(null);
  return (
    <HistoryDrawer
      storage={storage}
      workspaceId={workspaceId}
      node={node}
      viewing={files.viewing[node.id] ?? null}
      rewinding={rewinding}
      onView={(version) => store.view(node.id, version)}
      onRewind={async (version) => {
        setRewinding(version);
        const ok = await actions.restore(node.id, version);
        setRewinding(null);
        if (ok) toast.success(`Rewound ${displayName(node, tree)} to version ${version}`);
      }}
      onClose={() => store.setHistoryOpen(false)}
    />
  );
}

/**
 * One open file: its breadcrumb, then the view for its kind. Home's tabs show it here, and pages
 * elsewhere show the same editor through ./file-page.tsx (a task's page in Tasks, a project's
 * project.md), so a file edits and saves the same wherever it opens.
 */
export function FileEditor({
  node,
  storage,
  workspaceId,
  files,
  bar,
  action,
  menu,
  taskPage,
}: {
  node: TreeNode;
  storage: StorageClient;
  workspaceId: string;
  files: FilesState;
  /** Draws the bar above the file around its controls (./file-bar.tsx, `FileBarControls`). Default: the file's breadcrumb. */
  bar?: (controls: ReactNode) => ReactNode;
  /** The page's one action, in the bar's action slot (a task's Start with an agent). */
  action?: ReactNode;
  /** The page's own items for the ···, above the common ones, and the link Copy link copies. */
  menu?: { extra?: FileMenuExtra; linkOf?: () => string };
  /** What a task's page adds around the description, where it shows (features/tasks/task-page.tsx). */
  taskPage?: TaskPageSlots;
}) {
  const store = filesStore(workspaceId);
  const actions = useFileActions();
  const queryClient = useQueryClient();
  const viewing = files.viewing[node.id] ?? null;
  const version = viewing ?? node.version ?? null;
  // A past version can be another kind of file than the latest: its own media type decides how
  // it shows (and the fetched content's type has the last word, in blobPreview).
  const versions = useQuery({ ...versionsQuery(storage, workspaceId, node.id, node.version ?? null), enabled: viewing !== null });
  const mediaType = viewedMediaType(node.mediaType, viewing, versions.data);
  const waitingForType = mediaType === undefined && versions.isPending;
  const kind = fileKind(node.name, mediaType === undefined ? node.mediaType : mediaType);
  const size = viewing === null ? node.size : (versions.data?.find((item) => item.version === viewing)?.size ?? node.size);
  const kept = files.kept[node.id] ?? null;
  const draft = files.drafts[node.id];
  // Pages and sheets show an agent's changes to everyone for a day (use-review.ts); Keep and Rewind stay
  // its person's: under the passage in a page, in the footer of a sheet.
  const review = useAgentReview(storage, workspaceId, viewing === null ? node : undefined, kind, kept, { others: kind === "markdown" || isSheetKind(kind) });
  const reviewing = Boolean(review) && !draft;
  const tooLarge = (node.size ?? 0) > maxEditableBytes(kind);
  const canWrite = useCanWrite();
  const editable = isTextKind(kind) && viewing === null && !tooLarge && canWrite(node.rootId, node.id);
  // A file opens as its page, task or table, and a text or code file in View, read only, until
  // Edit turns the editor on (First Light, "File header (unified)").
  const mode = editable ? (files.modes[node.id] ?? "preview") : "preview";
  const editing = mode === "edit";
  const bodyMode: BodyMode = editing ? "source" : "rich";
  const setBodyMode = (next: BodyMode) => store.setMode(node.id, next === "source" ? "edit" : "preview");

  // A task file (W71): its own view, and a check before its raw text is saved (W71c).
  const tree = useTreeState();
  const taskPath = kind === "markdown" && viewing === null && isTaskFilePath(currentPath(node, tree)) ? currentPath(node, tree) : null;
  const beforeSave = useTaskSaveGuard(workspaceId, taskPath);
  const [held, setHeld] = useState<TaskSaveHold | null>(null);
  const hold = draft ? held : null;

  const [conflict, setConflict] = useState<ConflictError | null>(null);
  const [saving, setSaving] = useState(false);
  // Failed saves in a row (not conflicts): autosave backs off, and the bar says "Not saved".
  const [failures, setFailures] = useState(0);
  const [keeping, setKeeping] = useState(false);
  const [rewinding, setRewinding] = useState(false);
  const [confirmDiscardNew, setConfirmDiscardNew] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hunkIndex = useRef(-1);

  // Editing together (contracts/live.md): a page joins its room in the background and goes live
  // once the room is ready and nothing waits to be saved as a version. Versions first: with live
  // off, unreachable or refused, the page works on versions as it always has.
  const live = useLivePage({ nodeId: node.id, body: taskPath ? "description" : "whole", enabled: kind === "markdown" && viewing === null && !tooLarge && !waitingForType });
  const [wasLive, setWasLive] = useState(false);
  const liveMode = pageMode({ wasLive, snapshot: live?.snapshot ?? null, versionsBusy: Boolean(draft) || saving || Boolean(conflict) });
  useEffect(() => {
    const now = liveMode !== "versions";
    if (now !== wasLive) setWasLive(now);
  }, [liveMode, wasLive]);
  const livePage = liveMode === "live" ? live : null;
  const roomPeople = useRoomPeople(live?.room);
  // The raw text doesn't edit the live page: read only while someone else is in it.
  const sourceLocked = Boolean(livePage) && roomPeople.length > 0;

  // While a newer version loads (someone else's save), the body keeps the text it has instead of
  // unmounting, so an editor keeps its selection and history and just reloads.
  const text = useQuery({
    ...fileTextQuery(storage, workspaceId, node.id, version),
    enabled: isTextKind(kind) && !waitingForType,
    placeholderData: keepPreviousData,
  });
  // A textarea's value always uses LF: a CRLF file keeps its CRLF when edited as raw text.
  const crlf = (text.data?.text ?? "").includes("\r\n");
  // CSV and TSV are text, read by their body; XLSX is read here, as rows, and stays read-only.
  const rows = useQuery({
    ...sheetRowsQuery(storage, workspaceId, node.id, version, kind),
    enabled: kind === "xlsx" && !waitingForType,
  });
  const blob = useQuery({
    ...fileBlobQuery(storage, workspaceId, node.id, version),
    enabled: (kind === "image" || kind === "pdf") && !waitingForType,
  });
  const preview = useMemo(() => (blob.data ? blobPreview(node.name, blob.data) : null), [blob.data, node.name]);

  /**
   * Saves a draft and settles the store. Text typed while the save was on its way stays a draft,
   * now based on the saved version, so autosave never drops a keystroke.
   */
  async function persist(saving: Draft, base: number, quiet: boolean): Promise<SaveOutcome> {
    const outcome = await actions.save(node.id, saving.text, base, undefined, { quiet });
    if (outcome.result) {
      const saved = outcome.result.version;
      queryClient.setQueryData(fileTextQuery(storage, workspaceId, node.id, saved.version).queryKey, {
        text: saving.text,
        version: saved.version,
        mediaType: saved.mediaType ?? null,
        contentHash: saved.contentHash,
      });
      const now = store.getSnapshot().drafts[node.id];
      if (!now || now.text === saving.text) store.setDraft(node.id, null);
      else store.setDraft(node.id, { text: now.text, baseVersion: saved.version });
    }
    return outcome;
  }

  async function save(force = false) {
    if (!draft || saving) return;
    setSaving(true);
    // A task file's text that wouldn't read as a task is held: the draft stays, the bar says "Not saved".
    if (beforeSave) {
      const stopped = await beforeSave(draft.text, text.data?.text);
      setHeld(stopped);
      if (stopped) {
        setSaving(false);
        return;
      }
    }
    const base = force && conflict ? conflict.current.version : draft.baseVersion;
    const outcome = await persist(draft, base, failures > 0);
    setSaving(false);
    if (outcome.conflict) {
      setConflict(outcome.conflict);
      return;
    }
    if (outcome.result) {
      setConflict(null);
      setFailures(0);
    } else {
      setFailures((count) => count + 1);
    }
  }

  // Autosave: a moment after the last change, then backing off after failures. A conflict waits
  // for the person (Show theirs / Keep mine).
  useEffect(() => {
    if (!draft || saving || conflict || held?.text === draft.text) return;
    const timer = setTimeout(() => void save(), retryDelay(failures));
    return () => clearTimeout(timer);
  }, [draft, saving, conflict, failures, held]);

  // Leaving the file (another tab, closing the panel) saves what's left, unless a save is on its
  // way or a conflict is waiting.
  const latest = useRef({ draft, saving, conflict, beforeSave, saved: text.data?.text });
  latest.current = { draft, saving, conflict, beforeSave, saved: text.data?.text };
  useEffect(
    () => () => {
      const { draft: left, saving: busy, conflict: waiting, beforeSave: guard, saved } = latest.current;
      if (!left || busy || waiting) return;
      void (async () => {
        // A task file's held text stays a draft.
        if (guard && (await guard(left.text, saved))) return;
        await persist(left, left.baseVersion, true);
      })();
    },
    [],
  );

  function setDraftText(next: string) {
    // Back to the saved text: nothing to save.
    if (!draft && next === text.data?.text) return;
    if (draft && next === text.data?.text && draft.baseVersion === text.data?.version) {
      store.setDraft(node.id, null);
      return;
    }
    store.setDraft(node.id, { text: next, baseVersion: draft?.baseVersion ?? text.data?.version ?? node.version ?? 1 });
  }

  function step(direction: 1 | -1) {
    const marks = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-hunk-index]") ?? []);
    if (marks.length === 0) return;
    hunkIndex.current = (hunkIndex.current + direction + marks.length) % marks.length;
    marks[hunkIndex.current]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  async function keep() {
    if (!review?.mine) return;
    setKeeping(true);
    store.keep(node.id, review.changes.latestVersion);
    setKeeping(false);
    // On the server too, so the Keep follows the person and the Inbox counts it.
    void recordFileReviews(workspaceId, [{ nodeId: node.id, version: review.changes.latestVersion, decision: "kept", agent: review.changes.agent }]).then(() =>
      refreshReviews(queryClient, workspaceId),
    );
  }

  async function rewind() {
    if (!review?.mine) return;
    const { baseVersion, latestVersion, agent } = review.changes;
    if (baseVersion === null) {
      setConfirmDiscardNew(true);
      return;
    }
    setRewinding(true);
    const ok = await actions.restore(node.id, baseVersion);
    setRewinding(false);
    if (ok) {
      void recordFileReviews(workspaceId, [{ nodeId: node.id, version: latestVersion, decision: "rewound", agent, rewoundTo: baseVersion }]).then(() =>
        refreshReviews(queryClient, workspaceId),
      );
      toast(`Rewound ${agent.name}'s changes`, {
        action: { label: "Undo", onClick: () => void actions.restore(node.id, latestVersion) },
      });
    }
  }

  // The same agent's changes waiting in other files: Keep all of them from here.
  const toReview = useToReview();
  const reviewActions = useReviewActions();
  const group = review ? toReview.groupOf(node.id) : null;
  const keepAllExtra =
    group && group.files.length > 1 ? (
      <KeepAllFiles
        group={group}
        currentId={node.id}
        onKeepAll={() => reviewActions.keepAll(group.files)}
        onOpenFile={(file) => actions.open(file.nodeId)}
      />
    ) : undefined;

  const versionsState = conflict || failures > 0 || hold ? "unsaved" : draft || saving ? "saving" : "saved";
  // A live page is saved by its room: "Saving…" while your own edits wait for a save.
  const saveState = livePage && versionsState === "saved" ? (livePage.snapshot.unsaved ? "saving" : "saved") : versionsState;
  const textValue = draft?.text ?? text.data?.text ?? "";
  const hunks = reviewing ? (review?.hunks ?? []) : [];

  const bodyProps: FileBodyProps = {
    node,
    value: textValue,
    onChange: setDraftText,
    // ⌘S: a live page's writer saves now; a draft (the raw text) saves as a version.
    onSaveNow: () => (livePage && !draft ? void livePage.room.flushNow() : void save()),
    editable: editable && !(livePage?.snapshot.readOnly ?? false),
    review,
    reviewing,
    reviewControls: { keep: () => void keep(), rewind: () => void rewind(), keeping, rewinding, extra: keepAllExtra },
    live: livePage,
  };

  // Following an agent: its latest change in view.
  const follow = useFollow();
  const followingAgent = follow.status === "following" && follow.target.kind === "agent";
  const latestReview = reviewing ? (review?.changes.latestVersion ?? null) : null;
  useEffect(() => {
    if (!followingAgent || latestReview === null) return;
    const frame = requestAnimationFrame(() => {
      const marks = bodyRef.current?.querySelectorAll<HTMLElement>("[data-hunk-index]");
      marks?.[marks.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [followingAgent, latestReview]);

  let body: ReactNode;
  if (waitingForType) body = <ContentSkeleton />;
  else if (isTextKind(kind)) {
    if (text.isPending) body = <ContentSkeleton />;
    else if (text.isError) body = <LoadError onRetry={() => void text.refetch()} />;
    else if (liveMode === "resync") body = <ContentSkeleton />;
    else if (taskPath)
      body = (
        <TaskFileBody
          {...bodyProps}
          mode={bodyMode}
          workspaceId={workspaceId}
          // Property changes needn't wait for a live description: its room merges them.
          saveState={livePage && versionsState === "saved" ? "saved" : versionsState}
          hold={hold}
          slots={taskPage}
          sourceLocked={sourceLocked}
          sourceNotice={sourceLocked ? <SourceReadOnlyNotice people={roomPeople} onSwitch={() => setBodyMode("rich")} className="-mx-10 mb-3.5 px-10" /> : null}
        />
      );
    else if (editing)
      body = (
        <>
          {sourceLocked ? <SourceReadOnlyNotice people={roomPeople} onSwitch={() => setBodyMode("rich")} className="px-7" /> : null}
          <TextEditor
            label={`Edit ${displayName(node, tree)}`}
            value={textValue}
            readOnly={sourceLocked}
            onSave={() => void save()}
            onChange={(next) => setDraftText(crlf ? next.replace(/\r?\n/g, "\r\n") : next)}
          />
        </>
      );
    else if (kind === "markdown") body = <MarkdownBody {...bodyProps} />;
    else if (kind === "csv" || kind === "tsv") body = <SheetBody {...bodyProps} />;
    else body = <CodeView text={textValue} hunks={hunks} />;
  } else if (isSheetKind(kind)) {
    if (rows.isPending) body = <ContentSkeleton />;
    else if (rows.isError)
      body = (
        <FileCard
          name={node.name}
          mediaType={mediaType ?? node.mediaType}
          size={size}
          note="This sheet can't be read here"
          onDownload={() => void actions.download(node.id, viewing ?? undefined)}
        />
      );
    else body = <SheetView rows={rows.data} changes={reviewing ? review?.sheet : null} review={sheetReview(review, bodyProps.reviewControls)} />;
  } else if (kind === "image" || kind === "pdf") {
    if (blob.isError) body = <LoadError onRetry={() => void blob.refetch()} />;
    else if (!preview) body = <ContentSkeleton />;
    else if (preview.kind === "image")
      body = (
        <ImagePreview
          blob={preview.blob}
          name={node.name}
          fallback={
            <FileCard
              name={node.name}
              mediaType={preview.blob.type || mediaType || node.mediaType}
              size={size}
              note="This image can't be shown here"
              onDownload={() => void actions.download(node.id, viewing ?? undefined)}
            />
          }
        />
      );
    else if (preview.kind === "pdf") body = <PdfPreview blob={preview.blob} name={node.name} />;
    else
      body = (
        <FileCard
          name={node.name}
          mediaType={preview.mediaType}
          size={size}
          note={viewing === null ? "No preview for this kind of file" : "No preview for this version"}
          onDownload={() => void actions.download(node.id, viewing ?? undefined)}
        />
      );
  } else {
    body = (
      <FileCard
        name={node.name}
        mediaType={mediaType ?? node.mediaType}
        size={size}
        onDownload={() => void actions.download(node.id, viewing ?? undefined)}
      />
    );
  }

  // One inset for every kind, 16px (the founder's "unify them", 2026-12-13); a page no longer gets 28.
  // The bar's slots (First Light, "File header (unified)"): who's here, the save state, the view
  // switch for the kind, the page's action, Ask about this file, and ···.
  const viewKind = viewKindOf(kind, { task: Boolean(taskPath) });
  const spec = viewKind ? viewSwitchSpec(viewKind, kind) : null;
  // A text file says "Saved" only while it is edited, or while a save waits or failed.
  const showSaved = editable && (viewKind !== "text" || editing || saveState !== "saved");
  // A page's and a table's keys are in the ··· (they had a keyboard button of their own).
  const more = useRef<HTMLButtonElement>(null);
  const [keys, setKeys] = useState<"doc" | "table" | null>(null);
  const keyItems: FileMenuEntry[] =
    !editable ? [] : viewKind === "page" || viewKind === "task" ? [{ id: "doc-keys", label: "Doc keys", icon: KeyboardIcon, onSelect: () => setKeys("doc") }]
    : viewKind === "sheet" && !editing ? [{ id: "table-keys", label: "Table keys", icon: KeyboardIcon, onSelect: () => setKeys("table") }]
    : [];
  const controls = (
    <FileBarControls
      // Who's here, and the follow chip (the live view).
      presence={<DocPresence nodeId={node.id} room={live?.room ?? null} />}
      saved={showSaved ? <SaveStatus status={saveState} onRetry={conflict || hold ? undefined : () => void save()} /> : null}
      viewSwitch={editable && spec ? <ViewSwitch spec={spec} value={bodyMode} onChange={setBodyMode} /> : null}
      action={action}
      ask={<AskAboutFileButton node={node} />}
      more={<FileMenu node={node} extra={[...(keyItems.length ? [keyItems] : []), ...(menu?.extra ?? [])]} linkOf={menu?.linkOf} triggerRef={more} />}
    />
  );
  return (
    <>
      {bar ? bar(controls) : <Breadcrumb node={node} className="pr-2 pl-4" trailing={controls} />}
      <DocKeysCard open={keys === "doc"} onOpenChange={(open) => setKeys(open ? "doc" : null)} anchor={more} />
      <TableKeysCard open={keys === "table"} onOpenChange={(open) => setKeys(open ? "table" : null)} anchor={more} />
      {/* Under a page's own bar, the file is a shortcut scope of its own (Keep and Rewind's keys), apart from the page's header. */}
      <BodyScope scoped={Boolean(bar)}>
        {/* A memory file's or a skill's SKILL.md bar (./marker-bar.tsx). */}
        <MarkerFileBar node={node} className="pr-3 pl-4" />
        {viewing !== null ? (
          <ViewingVersion
            node={node}
            storage={storage}
            workspaceId={workspaceId}
            version={viewing}
            className="pr-3 pl-4"
            onBack={() => store.view(node.id, null)}
            onRewind={async () => {
              const ok = await actions.restore(node.id, viewing);
              if (ok) toast.success(`Rewound ${displayName(node, tree)} to version ${viewing}`);
            }}
          />
        ) : null}
        {conflict ? (
          <div className="px-4 pb-2">
            <Alert variant="warning" className="pr-56">
              <AlertTitle>{authorLabel(conflict.current.createdBy)} saved a newer version</AlertTitle>
              <AlertDescription>Your changes aren't saved.</AlertDescription>
              <AlertAction className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    store.setDraft(node.id, null);
                    setConflict(null);
                  }}
                >
                  Show theirs
                </Button>
                <Button size="sm" variant="outline" onClick={() => void save(true)}>
                  Keep mine
                </Button>
              </AlertAction>
            </Alert>
          </div>
        ) : null}
        {livePage ? <LiveConnectionNotice snapshot={livePage.snapshot} className="pr-3 pl-4" /> : null}
        {livePage?.snapshot.draft ? <LiveDraftBar room={livePage.room} className="px-4 pb-2" /> : null}
        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col">
          {body}
        </div>
        {/* A page keeps and rewinds under its changes (page/review-layer.tsx), a sheet in its footer (./sheet/sheet-footer.tsx). */}
        {review && reviewing && !editing && kind !== "markdown" && !isSheetKind(kind) ? (
          <KeepBar
            className="absolute bottom-5 left-1/2 z-10 -translate-x-1/2"
            count={review.count}
            onPrevious={review.hunks.length + (review.sheet?.hunks.length ?? 0) > 1 ? () => step(-1) : undefined}
            onNext={review.hunks.length + (review.sheet?.hunks.length ?? 0) > 0 ? () => step(1) : undefined}
            onRewind={() => void rewind()}
            onKeep={() => void keep()}
            rewinding={rewinding}
            keeping={keeping}
            extra={keepAllExtra}
          />
        ) : null}
      </BodyScope>
      <AlertDialog open={confirmDiscardNew} onOpenChange={setConfirmDiscardNew}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rewind “{displayName(node, tree)}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {review ? authorLabel({ name: review.changes.userName, agent: review.changes.agent, device: review.changes.device }) : "The agent"} made this
              file, so rewinding deletes it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              shortcut="mod+backspace"
              onClick={async () => {
                setConfirmDiscardNew(false);
                // Recorded first: once the file is gone, it can't be.
                if (review) await recordFileReviews(workspaceId, [{ nodeId: node.id, version: review.changes.latestVersion, decision: "rewound", agent: review.changes.agent }]);
                await actions.remove(node.id);
                refreshReviews(queryClient, workspaceId);
              }}
            >
              Delete file
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The file under a page's own bar: a shortcut scope, positioned for the Keep bar. Home's panel is one already. */
function BodyScope({ scoped, children }: { scoped: boolean; children: ReactNode }) {
  if (!scoped) return <>{children}</>;
  return <ShortcutScope className="relative flex min-h-0 min-w-0 flex-1 flex-col">{children}</ShortcutScope>;
}

/** A `changes:` tab's ChangesTab or a `pull:` tab's PullTab, given its ids, and a pull request the tab and file its address names. */
function GitTabView({ id }: { id: string }) {
  const params = useParams({ strict: false }) as { repo?: string; number?: string; pullTab?: string };
  const search = useSearch({ strict: false }) as { path?: string };
  const changes = parseChangesTab(id);
  const pull = parsePullTab(id);
  const page = pull ? pullPageAt(pull, { ...params, path: search.path }) : null;
  return (
    <Suspense fallback={<ContentSkeleton />}>
      {changes ? <ChangesTab runId={changes.runId} turn={changes.turn} mountId={changes.mountId} /> : null}
      {pull && page ? <PullTab mountId={pull.mountId} number={pull.number} tab={page.tab} path={page.path} /> : null}
    </Suspense>
  );
}

function ContentSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-7 pt-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-3 w-48" />
      <Skeleton className="h-2.5 w-80" />
      <Skeleton className="h-2.5 w-72" />
      <Skeleton className="h-2.5 w-64" />
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-16 text-xs text-muted-foreground">
      Couldn't open the file.
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function UnsavedDialog({
  ids,
  names,
  onCancel,
  onDiscard,
}: {
  ids: string[] | null;
  names: string[];
  onCancel: () => void;
  onDiscard: () => void;
}) {
  const many = names.length > 1;
  return (
    <AlertDialog open={ids !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{many ? "Close without saving?" : `Close “${names[0] ?? ""}” without saving?`}</AlertDialogTitle>
          <AlertDialogDescription>Your unsaved changes will be lost.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" onClick={onDiscard}>
            Discard changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
