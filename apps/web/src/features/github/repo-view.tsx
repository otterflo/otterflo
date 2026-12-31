import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { Spinner } from "@otterflo/ui/components/spinner";
import { TreeRow } from "@otterflo/ui/components/tree";
import { cn } from "@otterflo/ui/lib/utils";
import { Breadcrumb, FileTop, useFolderPlaces } from "@/features/files/editor/file-bar";
import { FileIcon, FolderIcon } from "@/features/files/file-icon";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { usePreviewTabs } from "@/features/files/preview-tabs";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { mountsQuery, treeQuery } from "./api";
import { baseName, codeTabId, parseCodeTab, pathParts } from "./format";
import { PrivateFilePage, PrivateIcon } from "./private-files/private-file";
import { usePrivateFile, usePrivateFiles } from "./private-files/use-private-files";
import { withPrivateFiles } from "./private-files/words";
import { BranchMenu } from "./repo-branches";
import { BranchLine, changeWord, RepoFileText, useReading } from "./repo-code";
import { RepoContent } from "./repo-content";
import { RepoMenu } from "./repo-menu";
import { useRepoInFiles } from "./repo-place";
import type { RepoMount } from "./types";

/*
 * A repository in Files: its folder has the page it has in Code (./repo-content.tsx), its files are in the
 * tree, and each opens in a tab of its own.
 */

/** Its folder: where that is, then the repository's page. */
export function RepoFolderView({ node, mount }: { node: TreeNode; mount: RepoMount }) {
  const place = useRepoInFiles(mount);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Breadcrumb node={node} trailing={<RepoMenu mount={mount} spot={place} inFiles />} />
      <RepoContent mount={mount} place={place} />
    </div>
  );
}

// --- its files in the tree --------------------------------------------------------------------------------

/** An open repo folder's files, at the branch in view, under its row in the tree. */
export function RepoTreeRows({ mount, depth, refName }: { mount: RepoMount; depth: number; refName: string | null }) {
  return <RepoTreeLevel mount={mount} depth={depth} refName={refName} path="" />;
}

function RepoTreeLevel({ mount, depth, refName, path }: { mount: RepoMount; depth: number; refName: string | null; path: string }) {
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const [previewTabs] = usePreviewTabs();
  const tree = useQuery(treeQuery(workspace.id, mount.id, refName, path));
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const privateFiles = usePrivateFiles(mount)?.files ?? [];
  const lines = withPrivateFiles(tree.data?.entries ?? [], privateFiles, path);
  if (tree.isPending) return <TreeRow depth={depth} icon={<Spinner variant="current" className="size-3 text-muted-foreground" />} tabIndex={-1} aria-hidden><span className="text-xs text-muted-foreground">Loading</span></TreeRow>;
  if (!tree.data && !lines.length) return null;
  const ref = refName ?? mount.defaultBranch ?? "main";
  return (
    <>
      {lines.map((line) => {
        // Files only this computer has stand among git's own.
        const own = line.kind === "entry" ? line.entry : null;
        const at = line.kind === "private" ? line.file.path : line.kind === "private-folder" ? line.path : line.entry.path;
        const folder = line.kind === "private-folder" || own?.kind === "folder";
        const tabId = codeTabId(mount.id, ref, at);
        const expanded = folder ? open.has(at) : undefined;
        return (
          <Fragment key={at}>
            <TreeRow
              depth={depth}
              expanded={expanded}
              selected={files.tabs.active === tabId}
              icon={folder ? <FolderIcon /> : line.kind === "private" ? <PrivateIcon /> : <FileIcon name={baseName(at)} />}
              trailing={null}
              tabIndex={-1}
              title={own ? at : `${at}, only on this computer`}
              onToggle={() => setOpen((paths) => toggle(paths, at))}
              // A single click: the preview tab; a double click keeps it.
              onClick={() => (folder ? setOpen((paths) => toggle(paths, at)) : store.openFile(tabId, { preview: previewTabs }))}
              onDoubleClick={() => (folder ? undefined : store.keepTab(tabId))}
            >
              <span className="truncate">{baseName(at)}</span>
              {own?.change ? <span className="ml-auto shrink-0 pl-2 text-2xs text-muted-foreground">{changeWord(own)}</span> : null}
            </TreeRow>
            {expanded ? <RepoTreeLevel mount={mount} depth={depth + 1} refName={refName} path={at} /> : null}
          </Fragment>
        );
      })}
    </>
  );
}

function toggle(set: ReadonlySet<string>, value: string): ReadonlySet<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

// --- one of its files in a tab ----------------------------------------------------------------------------

/** The tab of a repo's file: its name and the file's mark. */
export function CodeFileTab({
  id,
  active,
  preview = false,
  onKeep,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** The preview tab (italic, the next single click in a tree replaces it). */
  preview?: boolean;
  /** Double-click: the tab sticks. */
  onKeep?: () => void;
  onSelect: () => void;
  onClose: () => void;
}) {
  const tab = parseCodeTab(id);
  const name = tab ? baseName(tab.path) : "File";
  return (
    <FileTab
      active={active}
      preview={preview}
      onDoubleClick={onKeep}
      icon={<FileIcon name={name} />}
      label={name}
      title={tab ? `${tab.path} on ${tab.ref}` : undefined}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${name}`}
    />
  );
}

/** One of its files at a branch, only to read. */
export function RepoCodeView({ id }: { id: string }) {
  const { workspace } = useActiveWorkspace();
  const tab = parseCodeTab(id);
  const mounts = useQuery(mountsQuery(workspace.id));
  const mount = mounts.data?.find((each) => each.id === tab?.mountId) ?? null;
  if (!tab || !mount) {
    return (
      <>
        <FileTop id={id} places={tab ? [{ icon: <FileIcon name={tab.path} />, label: baseName(tab.path) }] : []} />
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">{tab && mounts.isPending ? <Spinner variant="current" className="text-muted-foreground" /> : "This repo isn't in Files anymore."}</div>
      </>
    );
  }
  return <CodeAtBranch key={id} mount={mount} branch={tab.ref} path={tab.path} />;
}

function CodeAtBranch({ mount, branch, path }: { mount: RepoMount; branch: string; path: string }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const id = codeTabId(mount.id, branch, path);
  const around = useFolderPlaces(state.loaded ? nodeAtPath(state, mount.path) : null);
  const places = [...(around.length ? around : pathParts(mount.path).map((label) => ({ label }))), ...pathParts(path).slice(0, -1).map((label) => ({ label }))];
  const privately = usePrivateFile(mount, path);
  if (privately === "reading") return <FileTop id={id} places={[...places, { label: baseName(path) }]} />;
  if (!privately) return <GitFileAtBranch mount={mount} branch={branch} path={path} places={places} />;
  const { here, file } = privately;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FileTop id={id} places={[...places, { icon: <PrivateIcon />, label: baseName(path) }]} actions={<RepoMenu mount={mount} spot={{ branch }} inFiles />} />
      <PrivateFilePage mount={mount} here={here} file={file} onTakenOut={() => filesStore(workspace.id).closeFile(id)} />
    </div>
  );
}

function GitFileAtBranch({ mount, branch, path, places }: { mount: RepoMount; branch: string; path: string; /** The folders around it. */ places: ReturnType<typeof useFolderPlaces> }) {
  const { workspace } = useActiveWorkspace();
  const store = filesStore(workspace.id);
  const id = codeTabId(mount.id, branch, path);
  const switchTo = (to: string) => {
    if (to === branch) return;
    store.closeFile(id);
    store.openFile(codeTabId(mount.id, to, path));
  };
  const { asText, choice } = useReading(mount, branch, path);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FileTop
        id={id}
        places={[...places, { icon: <FileIcon name={path} />, label: baseName(path) }]}
        actions={
          <>
            {choice}
            <BranchMenu mount={mount} current={branch} onPick={switchTo} align="end" />
            <RepoMenu mount={mount} spot={{ branch, file: path }} inFiles />
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto pb-6">
        <BranchLine mount={mount} branch={branch} className="sticky left-0 px-4 pt-1.5" />
        <div className={cn(asText && "mx-auto max-w-[840px]")}>
          <RepoFileText mount={mount} branch={branch} path={path} asText={asText} />
        </div>
      </div>
    </div>
  );
}
