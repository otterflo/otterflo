import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDataTransferHorizontalIcon,
  ArrowExpand01Icon,
  ArrowRight01Icon,
  ArrowShrink02Icon,
  Cancel01Icon,
  HistoryIcon,
  HugeiconsIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authorLabel } from "@/lib/storage/authors";
import type { ConflictError, StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { isTableTab } from "@/features/sources/table-tab";
import { TableFileTab, TableTabView } from "@/features/sources/table-tab-view";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery, versionsQuery } from "../content";
import { FileIcon, TeamFolderSquare } from "../file-icon";
import { fileKind, isSheetKind, isTextKind, MAX_EDITABLE_BYTES, type FileKind } from "../file-kinds";
import { filesStore, useFilesState, type FilesState } from "../files-store";
import { blobPreview, viewedMediaType } from "../preview";
import { showsAgentEdit } from "../review";
import { useFileActions } from "../use-file-actions";
import { useTeamsByRoot } from "../use-teams";
import { HistoryDrawer } from "./history-drawer";
import { FileCard, ImagePreview, PdfPreview } from "./media-views";
import { SheetView } from "./sheet-view";
import { CodeView, TextEditor } from "./text-views";
import { useAgentReview } from "./use-review";
import { ViewingVersion } from "./viewing-version";

// Loaded on first use: it brings react-markdown, which the rest of the app doesn't need up front.
const MarkdownPreview = lazy(() => import("./markdown-preview").then((module) => ({ default: module.MarkdownPreview })));

/** How a file opens when nobody chose: documents and sheets as previews, other text in the editor. */
function defaultMode(kind: FileKind, reviewing: boolean): "preview" | "edit" {
  if (reviewing) return "preview";
  return kind === "text" ? "edit" : "preview";
}

/**
 * The editor panel (W04, W05): file tabs on a 32px bar, the file's place in its team folder,
 * then the file itself. History opens as a drawer at the right. While an agent's changes wait
 * for review, the Keep / Rewind bar floats over the bottom; its keys work anywhere in the panel.
 */
export function EditorPanel({
  maximized,
  onToggleMaximize,
  onSwap,
}: {
  maximized: boolean;
  onToggleMaximize: () => void;
  onSwap: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const agents = useAgentActivity();
  const [closing, setClosing] = useState<string[] | null>(null);

  const activeId = files.tabs.active;
  const node = activeId ? getNode(state, activeId) : undefined;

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

  return (
    <section aria-label="Editor" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <FileTabs
        actions={
          <>
            <PanelButton
              label="History"
              icon={HistoryIcon}
              pressed={files.historyOpen}
              onClick={() => store.setHistoryOpen(!files.historyOpen)}
            />
            <PanelButton label="Swap sides" icon={ArrowDataTransferHorizontalIcon} onClick={onSwap} />
            <PanelButton
              label={maximized ? "Show the chat" : "Expand"}
              icon={maximized ? ArrowShrink02Icon : ArrowExpand01Icon}
              onClick={onToggleMaximize}
            />
            <PanelButton label="Close files" icon={Cancel01Icon} onClick={() => requestClose([...files.tabs.tabs])} />
          </>
        }
      >
        {files.tabs.tabs.map((id) => {
          // A database table opened from the tree (W39).
          if (isTableTab(id)) {
            return <TableFileTab key={id} id={id} active={id === activeId} onSelect={() => store.activate(id)} onClose={() => requestClose([id])} />;
          }
          const tab = getNode(state, id);
          if (!tab) return null;
          const signal = agents.nodes.has(id) ? (
            <Spinner className="size-3" aria-label="An agent is working on this" />
          ) : files.drafts[id] ? (
            <FileTabDot variant="unsaved" />
          ) : showsAgentEdit(tab, files.kept[id] ?? null) ? (
            <FileTabDot variant="agent" />
          ) : null;
          return (
            <FileTab
              key={id}
              active={id === activeId}
              icon={<FileIcon name={tab.name} mediaType={tab.mediaType} strokeWidth={1.5} />}
              label={tab.name}
              title={tab.path}
              signal={signal}
              onSelect={() => store.activate(id)}
              onClose={() => requestClose([id])}
              closeLabel={`Close ${tab.name}`}
            />
          );
        })}
      </FileTabs>

      <ShortcutScope className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {activeId && isTableTab(activeId) ? (
            <TableTabView key={activeId} id={activeId} />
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

      <UnsavedDialog
        ids={closing}
        names={(closing ?? []).map((id) => getNode(state, id)?.name ?? "file")}
        onCancel={() => setClosing(null)}
        onDiscard={() => {
          for (const id of closing ?? []) store.closeFile(id);
          setClosing(null);
        }}
      />
    </section>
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
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} aria-pressed={pressed} onClick={onClick} />}>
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
        if (ok) toast.success(`Rewound ${node.name} to version ${version}`);
      }}
      onClose={() => store.setHistoryOpen(false)}
    />
  );
}

/** One open file: its breadcrumb, then the view for its kind. */
function FileEditor({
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
  const review = useAgentReview(storage, workspaceId, viewing === null ? node : undefined, kind, kept);
  const reviewing = Boolean(review) && !draft;
  const tooLarge = (node.size ?? 0) > MAX_EDITABLE_BYTES;
  const editable = isTextKind(kind) && viewing === null && !tooLarge;
  const mode = editable ? (files.modes[node.id] ?? defaultMode(kind, Boolean(review))) : "preview";
  const editing = mode === "edit";

  const [conflict, setConflict] = useState<ConflictError | null>(null);
  const [saving, setSaving] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [rewinding, setRewinding] = useState(false);
  const [confirmDiscardNew, setConfirmDiscardNew] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hunkIndex = useRef(-1);

  const text = useQuery({ ...fileTextQuery(storage, workspaceId, node.id, version), enabled: isTextKind(kind) && !waitingForType });
  const rows = useQuery({
    ...sheetRowsQuery(storage, workspaceId, node.id, version, kind),
    enabled: isSheetKind(kind) && !editing && !waitingForType,
  });
  const blob = useQuery({
    ...fileBlobQuery(storage, workspaceId, node.id, version),
    enabled: (kind === "image" || kind === "pdf") && !waitingForType,
  });
  const preview = useMemo(() => (blob.data ? blobPreview(node.name, blob.data) : null), [blob.data, node.name]);

  async function save(force = false) {
    if (!draft || saving) return;
    setSaving(true);
    const base = force && conflict ? conflict.current.version : draft.baseVersion;
    const outcome = await actions.save(node.id, draft.text, base);
    setSaving(false);
    if (outcome.conflict) {
      setConflict(outcome.conflict);
      return;
    }
    if (outcome.result) {
      const saved = outcome.result.version;
      queryClient.setQueryData(fileTextQuery(storage, workspaceId, node.id, saved.version).queryKey, {
        text: draft.text,
        version: saved.version,
        mediaType: saved.mediaType ?? null,
        contentHash: saved.contentHash,
      });
      store.setDraft(node.id, null);
      setConflict(null);
    }
  }

  function step(direction: 1 | -1) {
    const marks = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-hunk-index]") ?? []);
    if (marks.length === 0) return;
    hunkIndex.current = (hunkIndex.current + direction + marks.length) % marks.length;
    marks[hunkIndex.current]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  async function keep() {
    if (!review) return;
    setKeeping(true);
    store.keep(node.id, review.changes.latestVersion);
    setKeeping(false);
  }

  async function rewind() {
    if (!review) return;
    const { baseVersion, latestVersion, agent } = review.changes;
    if (baseVersion === null) {
      setConfirmDiscardNew(true);
      return;
    }
    setRewinding(true);
    const ok = await actions.restore(node.id, baseVersion);
    setRewinding(false);
    if (ok) {
      toast(`Rewound ${agent.name}'s changes`, {
        action: { label: "Undo", onClick: () => void actions.restore(node.id, latestVersion) },
      });
    }
  }

  const textValue = draft?.text ?? text.data?.text ?? "";
  const hunks = reviewing ? (review?.hunks ?? []) : [];

  let body: ReactNode;
  if (waitingForType) body = <ContentSkeleton />;
  else if (isTextKind(kind) && (editing || (kind !== "csv" && kind !== "tsv"))) {
    if (text.isPending) body = <ContentSkeleton />;
    else if (text.isError) body = <LoadError onRetry={() => void text.refetch()} />;
    else if (editing)
      body = (
        <TextEditor
          label={`Edit ${node.name}`}
          value={textValue}
          onSave={() => void save()}
          onChange={(value) =>
            store.setDraft(node.id, { text: value, baseVersion: draft?.baseVersion ?? text.data?.version ?? node.version ?? 1 })
          }
        />
      );
    else if (kind === "markdown")
      body = (
        <div className="min-h-0 flex-1 overflow-y-auto px-7 pt-2 pb-24">
          <Suspense fallback={<div className="text-sm leading-[18px] whitespace-pre-wrap text-foreground">{textValue}</div>}>
            <MarkdownPreview text={textValue} hunks={hunks} />
          </Suspense>
        </div>
      );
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
    else body = <SheetView rows={rows.data} changes={reviewing ? review?.sheet : null} />;
  } else if (kind === "image" || kind === "pdf") {
    if (blob.isError) body = <LoadError onRetry={() => void blob.refetch()} />;
    else if (!preview) body = <ContentSkeleton />;
    else if (preview.kind === "image") body = <ImagePreview blob={preview.blob} name={node.name} />;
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

  const roomy = kind === "markdown" && !editing;
  return (
    <>
      <Breadcrumb
        node={node}
        className={roomy ? "pr-4 pl-7" : "pr-3 pl-4"}
        trailing={
          <>
            {draft ? (
              <Button size="sm" shortcut="mod+enter" loading={saving} onClick={() => void save()}>
                Save
              </Button>
            ) : null}
            {editable && (kind === "markdown" || kind === "csv" || kind === "tsv") ? (
              <Tabs value={mode} onValueChange={(value) => store.setMode(node.id, value as "preview" | "edit")}>
                <TabsList>
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                  <TabsTrigger value="edit">Edit</TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
          </>
        }
      />
      {viewing !== null ? (
        <ViewingVersion
          node={node}
          storage={storage}
          workspaceId={workspaceId}
          version={viewing}
          className={roomy ? "pr-4 pl-7" : "pr-3 pl-4"}
          onBack={() => store.view(node.id, null)}
          onRewind={async () => {
            const ok = await actions.restore(node.id, viewing);
            if (ok) toast.success(`Rewound ${node.name} to version ${viewing}`);
          }}
        />
      ) : null}
      {conflict ? (
        <div className="px-4 pb-2">
          <Alert variant="warning" className="pr-56">
            <AlertTitle>{authorLabel(conflict.current.createdBy)} saved a newer version</AlertTitle>
            <AlertDescription>Your changes aren't saved yet.</AlertDescription>
            <AlertAction className="flex gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  store.setDraft(node.id, null);
                  setConflict(null);
                }}
              >
                Use theirs
              </Button>
              <Button size="sm" variant="outline" onClick={() => void save(true)}>
                Save mine
              </Button>
            </AlertAction>
          </Alert>
        </div>
      ) : null}
      <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col">
        {body}
      </div>
      {review && reviewing && !editing ? (
        <KeepBar
          className="absolute bottom-5 left-1/2 z-10 -translate-x-1/2"
          count={review.count}
          onPrevious={review.hunks.length + (review.sheet?.hunks.length ?? 0) > 1 ? () => step(-1) : undefined}
          onNext={review.hunks.length + (review.sheet?.hunks.length ?? 0) > 0 ? () => step(1) : undefined}
          onRewind={() => void rewind()}
          onKeep={() => void keep()}
          rewinding={rewinding}
          keeping={keeping}
        />
      ) : null}
      <AlertDialog open={confirmDiscardNew} onOpenChange={setConfirmDiscardNew}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rewind “{node.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {review ? authorLabel({ name: review.changes.userName, agent: review.changes.agent }) : "The agent"} made this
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
                await actions.remove(node.id);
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

/** Where the file is: its team folder, its folders, its name. */
function Breadcrumb({ node, trailing, className }: { node: TreeNode; trailing?: ReactNode; className?: string }) {
  const state = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const chain = ancestorsOf(state, node.id);
  return (
    <div className={cn("flex h-8 shrink-0 items-center gap-1.5", className)}>
      <nav aria-label="File location" className="flex min-w-0 flex-1 items-center gap-1.5">
        {chain.map((ancestor, index) => (
          <Fragment key={ancestor.id}>
            {index === 0 ? <TeamFolderSquare team={byRoot.get(ancestor.id) ?? { color: "indigo" }} size={14} /> : null}
            <span className="truncate text-xs text-muted-foreground">{ancestor.name}</span>
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </Fragment>
        ))}
        <span className="truncate text-xs font-medium text-foreground">{node.name}</span>
      </nav>
      <div className="flex shrink-0 items-center gap-2">{trailing}</div>
    </div>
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
