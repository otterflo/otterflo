import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { KeyboardIcon, SourceCodeIcon } from "@otterflo/ui/lib/icons";
import { lazyPart } from "@/lib/lazy-part";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useOnline } from "@/lib/online";
import { authorLabel } from "@/lib/storage/authors";
import type { ConflictError, StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode } from "@/lib/tree/tree-state";
import { MissingPage } from "@/features/empty/missing-page";
import { isTableTab } from "@/features/sources/table-tab";
import { TableTabView } from "@/features/sources/table-tab-view";
import { isCodeTab } from "@/features/github/format";
import { isPageTab } from "../page-tabs";
import { PageTabView } from "./page-tab";
import { useRepoFolders } from "@/features/github/repo-folders";
import { RepoCodeView, RepoFolderView } from "@/features/github/repo-view";
import { useTaskSaveGuard, type TaskSaveHold } from "@/features/tasks/task-save-guard";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery } from "../content";
import { currentPath, displayName, isDesignNode, isSkillNode, isTaskFilePath } from "../display-name";
import { itemTitleOf } from "../item-titles";
import { fileKind, isSheetKind, isTextKind, maxEditableBytes } from "../file-kinds";
import { filesStore, useFilesState, type Draft, type FilesState } from "../files-store";
import { blobPreview } from "../preview";
import { useFileActions, type SaveOutcome } from "../use-file-actions";
import { useCanWrite } from "../use-teams";
import type { BodyMode, FileBodyProps } from "./file-body";
import { DocKeysCard, MarkdownBody } from "./markdown-body";
import { MarkerFileBar } from "./marker-bar";
import { FileCard, ImagePreview, PdfPreview } from "./media-views";
import { SheetBody } from "./sheet-body";
import { TableKeysCard } from "./sheet/table-keys";
import { SheetView } from "./sheet-view";
import { TaskFileBody } from "./task-file-body";
import { CodeView, TextEditor } from "./text-views";
import { useCursorWhenMade } from "./use-made-cursor";
import { useShownChange } from "./use-shown-change";
import { useLastChange } from "@/features/changes/use-last-change";
import { DocPresence } from "@/features/live/doc-presence";
import { useFollow } from "@/features/live/hooks";
import { LiveConnectionNotice, LiveDraftBar, SourceReadOnlyNotice, useRoomPeople } from "@/features/live/page-notices";
import { pageMode, useLivePage } from "@/features/live/use-live-page";
import { retryDelay } from "./autosave";
import { Breadcrumb, FileBarControls, FileTime, SaveStatus } from "./file-bar";
import { FileMenu, type FileMenuEntry, type FileMenuExtra } from "./file-menu";
import { useFileHistory } from "./history/use-file-history";
import { OpenFilesContext, type OpenFiles } from "./open-files";
import { OpenFilesList } from "./open-files-list";
import { TabTop } from "./tab-top";
import { flipByKey, EditButton, otherViewLabel, viewKindOf, viewSwitchSpec } from "./view-switch";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cycleTab } from "../tabs";

/** A design and a brand kit, loaded when one opens (features/design). */
const AnyDesignView = lazyPart(() => import("@/features/design/kinds/open-design").then((module) => ({ default: module.AnyDesignView })));
const KitFolderView = lazyPart(() => import("@/features/design/brand-kit/kit-view").then((module) => ({ default: module.KitFolderView })));
/** A skill's page in its tab (features/skills), loaded when one opens. */
const SkillTab = lazyPart(() => import("@/features/skills/skill-tab").then((module) => ({ default: module.SkillTab })));

// Autosave's timing lives in ./autosave, which the design canvas shares.
export { retryDelay } from "./autosave";

/**
 * What is open in Files, one thing at a time, under a row that says where it is (./file-bar.tsx). The
 * others that are open are a list under its name (./open-files-list.tsx). The chat beside it is the
 * app's (features/chats/beside).
 */
export function EditorPanel() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const [closing, setClosing] = useState<string[] | null>(null);
  const [listed, setListed] = useState(false);
  const activeId = files.tabs.active;

  // Warn before leaving with unsaved text.
  const dirty = Object.keys(files.drafts).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function requestClose(ids: string[]) {
    if (ids.some((id) => files.drafts[id])) setClosing(ids);
    else for (const id of ids) store.closeFile(id);
  }
  const open: OpenFiles = { tabs: files.tabs, close: requestClose, listed, setListed };

  // ⌘W closes the file in view and ⌃Tab / ⌃⇧Tab go through the open ones, while the cursor is in
  // the file or in the list of them (in the chat they close it and go through the recent chats,
  // features/chats/beside/keys.ts).
  // What had the cursor goes with the file, so the file that comes takes it, or the next press would do nothing.
  const panel = useRef<HTMLElement>(null);
  const keyed = useRef(false);
  useEffect(() => {
    if (!keyed.current) return;
    keyed.current = false;
    panel.current?.focus({ preventScroll: true });
  }, [activeId]);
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
        keyed.current = true;
        closeActive.current([tabs.active]);
      } else if (matchesShortcut(event, "ctrl+tab") || matchesShortcut(event, "ctrl+shift+tab")) {
        event.preventDefault();
        const next = cycleTab(tabs, event.shiftKey ? -1 : 1).active;
        if (!next || next === tabs.active) return;
        keyed.current = true;
        store.activate(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  return (
    <OpenFilesContext value={open}>
      <section
        ref={panel}
        aria-label="Editor"
        data-pane="file"
        // The cursor comes here when a file is picked in the list.
        tabIndex={-1}
        // The first edit makes a preview stick (live pages too, whose edits go to their room).
        onInputCapture={() => (activeId && files.tabs.preview === activeId ? store.keepTab(activeId) : undefined)}
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
      >
        <TabView id={activeId} />
        <OpenFilesList files={open} />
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
    </OpenFilesContext>
  );
}

/**
 * One open thing, by its id (../page-tabs.ts), with its row on top: in Files the one in view, on Chats
 * the one beside the chat (./opened-item.tsx).
 */
export function TabView({ id }: { id: string | null }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const navigate = useNavigate();
  const node = id ? getNode(state, id) : undefined;
  const repos = useRepoFolders(workspace.id, state);
  const repoMount = repos.mountOf(node?.kind === "folder" ? node : null);
  return (
    <ShortcutScope className="flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {id && isTableTab(id) ? (
          <TableTabView key={id} id={id} />
        ) : id && isCodeTab(id) ? (
          <RepoCodeView key={id} id={id} />
        ) : id && isPageTab(id) ? (
          // The Guide or a teamspace's page (../page-tabs.ts).
          <PageTabView key={id} id={id} />
        ) : node && session && repoMount ? (
          // A GitHub repo's folder (W113d, W114a): the repo, not a folder of Otterflo files.
          <RepoFolderView key={node.id} node={node} mount={repoMount} />
        ) : node && session && isDesignNode(node, state) ? (
          // A design opens in its editor here, beside the tree; Open in Designs shows it full width (contracts/design.md, "Where a design opens").
          // A CAD model or a circuit board opens in KindView (features/design/kinds).
          <Suspense fallback={<OpeningTab id={node.id} />}>
            <AnyDesignView key={node.id} node={node} onOpenInDesign={() => void navigate(at.design(node))} />
          </Suspense>
        ) : node && session && isSkillNode(node, state) ? (
          // A skill opens as its page here (contracts/skills.md, "The skill page").
          <Suspense fallback={<OpeningTab id={node.id} />}>
            <SkillTab key={node.id} node={node} />
          </Suspense>
        ) : node && session && node.kind === "folder" ? (
          // A folder opens in a tab only as a brand kit: its Kit view (W107, features/design/brand-kit).
          <Suspense fallback={<OpeningTab id={node.id} />}>
            <KitFolderView key={node.id} node={node} />
          </Suspense>
        ) : node && session ? (
          <FileEditor key={node.id} node={node} storage={session.storage} workspaceId={workspace.id} files={files} />
        ) : (
          <>
            <TabTop id={id} />
            {state.loaded ? (
              <MissingPage />
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <Spinner variant="current" className="text-muted-foreground" />
              </div>
            )}
          </>
        )}
      </div>
    </ShortcutScope>
  );
}

/** A file's place while the code that shows it is fetched. */
function OpeningTab({ id }: { id: string }) {
  return (
    <>
      <TabTop id={id} />
      <ContentSkeleton />
    </>
  );
}

/**
 * One open file: its row on top, then the view for its kind. Files shows it here, and pages elsewhere
 * show the same editor through ./file-page.tsx (a task's page in Tasks, a project's project.md), so a
 * file edits and saves the same wherever it opens. A change of its History lies over it
 * (./history/use-file-history.tsx).
 */
export function FileEditor({
  node,
  storage,
  workspaceId,
  files,
  bar,
  inner,
  action,
  menu,
}: {
  node: TreeNode;
  storage: StorageClient;
  workspaceId: string;
  files: FilesState;
  /** Draws the row above the file around its controls (./file-bar.tsx, `FileBarControls`). Default: the file's own. */
  bar?: (controls: ReactNode) => ReactNode;
  /** Its own row stands inside another page, not on top of the window. */
  inner?: boolean;
  /** The page's one action, in the bar's action slot (a task's Start with an agent). */
  action?: ReactNode;
  /** The page's own items for the ···, above the common ones, and the link Copy link copies. */
  menu?: { extra?: FileMenuExtra; linkOf?: () => string };
}) {
  const store = filesStore(workspaceId);
  const actions = useFileActions();
  const queryClient = useQueryClient();
  const history = useFileHistory(node);
  const version = node.version ?? null;
  const kind = fileKind(node.name, node.mediaType);
  const draft = files.drafts[node.id];
  const change = useLastChange(node, { isDraft: Boolean(draft) });
  const tooLarge = (node.size ?? 0) > maxEditableBytes(kind);
  const canWrite = useCanWrite();
  const editable = isTextKind(kind) && !tooLarge && canWrite(node.rootId, node.id);
  // A file opens as its page, task or table, and a text or code file in View, read only, until
  // Edit turns the editor on (First Light, "File header (unified)").
  const mode = editable ? (files.modes[node.id] ?? "preview") : "preview";
  const editing = mode === "edit";
  const bodyMode: BodyMode = editing ? "source" : "rich";
  const setBodyMode = (next: BodyMode) => store.setMode(node.id, next === "source" ? "edit" : "preview");

  // A task file (W71): its own view, and a check before its raw text is saved (W71c).
  const tree = useTreeState();
  const taskPath = kind === "markdown" && isTaskFilePath(currentPath(node, tree)) ? currentPath(node, tree) : null;
  const beforeSave = useTaskSaveGuard(workspaceId, taskPath);
  const [held, setHeld] = useState<TaskSaveHold | null>(null);
  const hold = draft ? held : null;

  const [conflict, setConflict] = useState<ConflictError | null>(null);
  const [saving, setSaving] = useState(false);
  // Failed saves in a row (not conflicts): autosave backs off, and the bar says "Not saved".
  const [failures, setFailures] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Editing together (contracts/live.md): a page joins its room in the background and goes live
  // once the room is ready and nothing waits to be saved as a version. Versions first: with live
  // off, unreachable or refused, the page works on versions as it always has.
  const live = useLivePage({ nodeId: node.id, body: taskPath ? "description" : "whole", enabled: kind === "markdown" && !tooLarge });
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
    enabled: isTextKind(kind),
    placeholderData: keepPreviousData,
  });
  // A textarea's value always uses LF: a CRLF file keeps its CRLF when edited as raw text.
  const crlf = (text.data?.text ?? "").includes("\r\n");
  // CSV and TSV are text, read by their body; XLSX is read here, as rows, and stays read-only.
  const rows = useQuery({
    ...sheetRowsQuery(storage, workspaceId, node.id, version, kind),
    enabled: kind === "xlsx",
  });
  const blob = useQuery({
    ...fileBlobQuery(storage, workspaceId, node.id, version),
    enabled: kind === "image" || kind === "pdf",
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

  // The connection is back: what couldn't be saved goes out now, not at the next try half a minute on.
  const online = useOnline();
  useEffect(() => {
    if (online) setFailures(0);
  }, [online]);

  // Leaving the file (another one, closing the panel) saves what's left, unless a save is on its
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

  const versionsState = conflict || failures > 0 || hold ? "unsaved" : draft || saving ? "saving" : "saved";
  // A live page is saved by its room: "Saving…" while your own edits wait for a save.
  const saveState = livePage && versionsState === "saved" ? (livePage.snapshot.unsaved ? "saving" : "saved") : versionsState;
  const textValue = draft?.text ?? text.data?.text ?? "";

  const bodyProps: FileBodyProps = {
    node,
    value: textValue,
    onChange: setDraftText,
    // ⌘S: a live page's writer saves now; a draft (the raw text) saves as a version.
    onSaveNow: () => (livePage && !draft ? void livePage.room.flushNow() : void save()),
    editable: editable && !(livePage?.snapshot.readOnly ?? false),
    live: livePage,
  };

  // Following an agent: its latest change in view.
  const follow = useFollow();
  const followingAgent = follow.status === "following" && follow.target.kind === "agent";
  const agentVersion = change?.by.agent ? change.version : null;
  useEffect(() => {
    if (!followingAgent || agentVersion === null) return;
    const frame = requestAnimationFrame(() => {
      const marks = bodyRef.current?.querySelectorAll<HTMLElement>("[data-hunk-index]");
      marks?.[marks.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [followingAgent, agentVersion]);

  const textField = useRef<HTMLTextAreaElement>(null);
  useCursorWhenMade(node.id, editing && isTextKind(kind) && text.isSuccess ? () => textField.current?.focus() : null);

  let body: ReactNode;
  if (isTextKind(kind)) {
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
          sourceLocked={sourceLocked}
          sourceNotice={sourceLocked ? <SourceReadOnlyNotice people={roomPeople} onSwitch={() => setBodyMode("rich")} className="-mx-10 mb-3.5 px-10" /> : null}
        />
      );
    else if (editing)
      body = (
        <>
          {sourceLocked ? <SourceReadOnlyNotice people={roomPeople} onSwitch={() => setBodyMode("rich")} className="px-7" /> : null}
          <TextEditor
            ref={textField}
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
    else body = <TextView node={node} value={textValue} />;
  } else if (isSheetKind(kind)) {
    if (rows.isPending) body = <ContentSkeleton />;
    else if (rows.isError)
      body = (
        <FileCard
          name={node.name}
          mediaType={node.mediaType}
          size={node.size}
          note="This sheet can't be read here"
          onDownload={() => void actions.download(node.id)}
        />
      );
    else body = <SheetView rows={rows.data} change={change} />;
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
              mediaType={preview.blob.type || node.mediaType}
              size={node.size}
              note="This image can't be shown here"
              onDownload={() => void actions.download(node.id)}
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
          size={node.size}
          note="No preview for this kind of file"
          onDownload={() => void actions.download(node.id)}
        />
      );
  } else {
    body = (
      <FileCard
        name={node.name}
        mediaType={node.mediaType}
        size={node.size}
        onDownload={() => void actions.download(node.id)}
      />
    );
  }

  // The other view of the file, its raw text or a text file's editor: in the ···, on ⇧⌘M where its
  // kind has that key. A text file has Edit in the row, and the raw text of anything has Done.
  const viewKind = viewKindOf(kind, { task: Boolean(taskPath) });
  const spec = editable && viewKind ? viewSwitchSpec(viewKind, kind) : null;
  const more = useRef<HTMLButtonElement>(null);
  useShortcut(more, spec?.shortcut, () => flipByKey(more.current, () => setBodyMode(editing ? "rich" : "source")), { enabled: history.page === null });
  // A page's and a table's keys are in the ··· too.
  const [keys, setKeys] = useState<"doc" | "table" | null>(null);
  const keyItems: FileMenuEntry[] =
    !editable || history.page ? [] : viewKind === "page" || viewKind === "task" ? [{ id: "doc-keys", label: "Doc keys", icon: KeyboardIcon, onSelect: () => setKeys("doc") }]
    : viewKind === "sheet" && !editing ? [{ id: "table-keys", label: "Table keys", icon: KeyboardIcon, onSelect: () => setKeys("table") }]
    : [];
  const viewItems: FileMenuEntry[] =
    spec && viewKind !== "text" && !history.page ? [{ id: "view", label: otherViewLabel(spec, bodyMode), icon: SourceCodeIcon, shortcut: spec.shortcut, onSelect: () => setBodyMode(editing ? "rich" : "source") }] : [];
  const kindItems = [...viewItems, ...keyItems];
  const controls = (
    <FileBarControls
      // Who's here, and the follow chip (the live view).
      presence={<DocPresence nodeId={node.id} room={live?.room ?? null} />}
      saved={editable ? <SaveStatus status={saveState} onRetry={conflict || hold ? undefined : () => void save()} /> : null}
      viewSwitch={spec && !history.page && (editing || viewKind === "text") ? <EditButton editing={editing} onChange={setBodyMode} /> : null}
      action={action}
      time={<FileTime node={node} open={history.open} onOpen={history.toggle} />}
      more={<FileMenu node={node} extra={[...(kindItems.length ? [kindItems] : []), ...(menu?.extra ?? [])]} linkOf={menu?.linkOf} triggerRef={more} />}
    />
  );
  return (
    <>
      {bar ? bar(controls) : <Breadcrumb node={node} inner={inner} trailing={controls} />}
      <DocKeysCard open={keys === "doc"} onOpenChange={(open) => setKeys(open ? "doc" : null)} anchor={more} />
      <TableKeysCard open={keys === "table"} onOpenChange={(open) => setKeys(open ? "table" : null)} anchor={more} />
      {/* Under a page's own bar, the file is a shortcut scope of its own, apart from the page's header. */}
      <BodyScope scoped={Boolean(bar)}>
        {/* Under a change of its History the file stays as it is, out of reach. */}
        <div inert={history.page !== null} className="isolate flex min-h-0 min-w-0 flex-1 flex-col">
          {/* A memory file's or a skill's SKILL.md bar (./marker-bar.tsx). */}
          <MarkerFileBar node={node} className="pr-3 pl-4" />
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
        </div>
        {history.page}
      </BodyScope>
    </>
  );
}

/** Everything under the file's row: what lies over the file fills it. Under a page's own bar it is a shortcut scope; in Files the tab is one already. */
function BodyScope({ scoped, children }: { scoped: boolean; children: ReactNode }) {
  const className = "relative flex min-h-0 min-w-0 flex-1 flex-col";
  return scoped ? <ShortcutScope className={className}>{children}</ShortcutScope> : <div className={className}>{children}</div>;
}

/** A text or code file to read, with the bar beside what changed last. */
function TextView({ node, value }: { node: TreeNode; value: string }) {
  return <CodeView text={value} change={useShownChange(node, value)} />;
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
