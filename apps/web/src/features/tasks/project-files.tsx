import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Tree, TreeAgentDot, TreeAgentWorking, TreeRow } from "@otterflo/ui/components/tree";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, childrenOf, getNode, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { at } from "@/lib/links";
import { fileTextQuery } from "@/features/files/content";
import { displayName, fileRole, isDesignNode } from "@/features/files/display-name";
import { FolderIcon } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { fileKind } from "@/features/files/file-kinds";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { useOpenNode } from "@/features/files/open-node";
import { showsAgentEdit } from "@/features/files/review";
import { Markdown } from "@/lib/markdown";
import { authorLabel } from "@/lib/storage/authors";
import { folderLabel, formatDay } from "./format";
import type { Project, TaskSummary } from "./types";

/*
 * A project's files (W15, Files tab): the explorer's rows on the project's folder at the left,
 * the file in view at the right. Task files show their status instead of a file icon.
 */

/** `project.md` front matter and body. */
export function splitFrontMatter(text: string): { front: string | null; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? { front: match[1] ?? "", body: text.slice(match[0].length) } : { front: null, body: text };
}

/** A project's one line of purpose: the first paragraph of `project.md`'s body. */
export function projectBlurb(body: string): string | null {
  return blurbBlock(body)?.text ?? null;
}

/** The body without its first paragraph, when that paragraph is the blurb a header shows already. */
export function bodyAfterBlurb(body: string): string {
  const blurb = blurbBlock(body);
  if (!blurb || blurb.index !== 0) return body;
  return body.split(/\n\s*\n/).slice(1).join("\n\n");
}

function blurbBlock(body: string): { text: string; index: number } | null {
  const blocks = body.split(/\n\s*\n/);
  let index = 0;
  for (const block of blocks) {
    const line = block.trim();
    if (!line) continue;
    if (/^(#|[-*+]\s|\d+\.\s|>|```|\|)/.test(line)) return null;
    return { text: line.replace(/\s+/g, " "), index };
  }
  return null;
}

const MAX_PER_FOLDER = 8;

export function ProjectFiles({
  project,
  tasks,
  selectedId,
  onSelect,
}: {
  project: Project;
  tasks: readonly TaskSummary[];
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const files = useFilesState(workspace.id);
  const agents = useAgentActivity();
  const navigate = useNavigate();
  const openNode = useOpenNode();
  const folder = nodeAtPath(tree, project.path);
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.tasks.${workspace.id}.project-open.${project.id}`, [], isStringArray);
  const [showAll, setShowAll] = useStoredState<string[]>(`otterflo.tasks.${workspace.id}.project-all.${project.id}`, [], isStringArray);
  const statusByPath = useMemo(() => new Map(tasks.map((task) => [task.path, task.status])), [tasks]);

  // Folders start open the first time, as on the board.
  const open = useMemo(() => {
    if (!folder) return new Set<string>();
    if (expanded.length > 0) return new Set(expanded);
    return new Set(childrenOf(tree, folder.id).filter((child) => child.kind === "folder").map((child) => child.id));
  }, [expanded, folder, tree]);

  const rows = useMemo(
    () => (folder ? projectRows(tree, folder.id, open, new Set(showAll)) : []),
    [folder, tree, open, showAll],
  );

  const selected = selectedId ? getNode(tree, selectedId) : undefined;

  if (!tree.loaded) {
    return (
      <div className="flex flex-col gap-2 p-4" aria-busy="true">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }
  if (!folder) {
    return <p className="p-6 text-sm text-muted-foreground">The project's folder, {folderLabel(project.path)}, isn't in the files.</p>;
  }

  const openInFiles = (node: TreeNode) => {
    const store = filesStore(workspace.id);
    // A file opens in the workbench, a design full width in Design (features/files/open-node.ts).
    if (node.kind === "file" || isDesignNode(node, tree)) {
      openNode(node.id);
    } else {
      store.expand([...ancestorsOf(tree, node.id).map((ancestor) => ancestor.id), node.id]);
      store.select(node.id);
      void navigate(at.home());
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-border px-2 py-2.5">
        <div className="flex h-6 shrink-0 items-center gap-1.5 pb-1 pl-1.5">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{folderLabel(project.path)}</span>
          <button type="button" className="shrink-0 rounded-sm text-xs font-medium text-link underline-offset-4 outline-none hover:underline focus-visible:underline" onClick={() => openInFiles(folder)}>
            Open in Files
          </button>
        </div>
        {rows.length === 0 ? <p className="px-1.5 py-2 text-xs text-muted-foreground">This folder is empty.</p> : null}
        <Tree aria-label={`${project.name} files`}>
          {rows.map((row) => {
            if (row.type === "more") {
              return (
                <TreeRow
                  key={`more-${row.parentId}`}
                  depth={row.depth}
                  className="text-muted-foreground"
                  onClick={() => setShowAll((current) => [...current, row.parentId])}
                >
                  {row.count} more
                </TreeRow>
              );
            }
            const node = row.node;
            const status = node.kind === "file" ? statusByPath.get(node.path) : undefined;
            const childCount = node.kind === "folder" ? childrenOf(tree, node.id).length : 0;
            return (
              <TreeRow
                key={node.id}
                depth={row.depth}
                expanded={node.kind === "folder" ? open.has(node.id) : undefined}
                selected={selectedId === node.id}
                icon={
                  status ? (
                    <TaskStatusIcon status={status} className="size-3.5" />
                  ) : node.kind === "folder" ? (
                    <FolderIcon />
                  ) : (
                    <NodeIcon name={node.name} mediaType={node.mediaType} role={fileRole(node, tree)} />
                  )
                }
                trailing={
                  agents.nodes.has(node.id) ? (
                    <TreeAgentWorking />
                  ) : showsAgentEdit(node, files.kept[node.id] ?? null) ? (
                    <TreeAgentDot />
                  ) : node.kind === "folder" && childCount > 0 ? (
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">{childCount}</span>
                  ) : null
                }
                title={displayName(node, tree)}
                onToggle={() => setExpanded([...toggled(open, node.id)])}
                onClick={() => (node.kind === "folder" ? setExpanded([...toggled(open, node.id)]) : onSelect(node.id))}
                onDoubleClick={() => openInFiles(node)}
              >
                <span className={cn("truncate", node.kind === "folder" ? "font-medium" : "font-normal")}>{displayName(node, tree)}</span>
              </TreeRow>
            );
          })}
        </Tree>
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">
        {selected && selected.kind === "file" ? (
          <FilePreview node={selected} onEdit={() => openInFiles(selected)} />
        ) : (
          <p className="p-6 text-sm text-muted-foreground">Pick a file to see it here.</p>
        )}
      </div>
    </div>
  );
}

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type ProjectRow =
  | { type: "node"; node: TreeNode; depth: number }
  | { type: "more"; parentId: string; count: number; depth: number };

/** The folder's rows, depth first, open folders expanded. Long folders show their first files, then "N more". */
function projectRows(tree: TreeState, folderId: string, open: ReadonlySet<string>, showAll: ReadonlySet<string>): ProjectRow[] {
  const rows: ProjectRow[] = [];
  const visit = (parentId: string, depth: number) => {
    const limit = parentId === folderId || showAll.has(parentId) ? Number.POSITIVE_INFINITY : MAX_PER_FOLDER;
    let files = 0;
    let hidden = 0;
    for (const child of childrenOf(tree, parentId)) {
      if (child.kind === "file") {
        if (files >= limit) {
          hidden += 1;
          continue;
        }
        files += 1;
      }
      rows.push({ type: "node", node: child, depth });
      if (child.kind === "folder" && open.has(child.id)) visit(child.id, depth + 1);
    }
    if (hidden > 0) rows.push({ type: "more", parentId, count: hidden, depth });
  };
  visit(folderId, 0);
  return rows;
}

/** The file in view (W15): its name, who changed it last, then a Markdown or text preview. */
function FilePreview({ node, onEdit }: { node: TreeNode; onEdit: () => void }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const kind = fileKind(node.name, node.mediaType);
  const readable = kind === "markdown" || kind === "text" || kind === "csv" || kind === "tsv";
  const text = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, node.id, node.version ?? null),
    enabled: Boolean(session) && readable,
  });
  const parts = useMemo(() => (text.data ? splitFrontMatter(text.data.text) : null), [text.data]);
  const by = node.updatedBy;
  return (
    <div className="flex flex-col gap-4 px-6 pt-3 pb-10">
      <div className="flex h-8 items-center gap-2">
        <span className="truncate text-sm font-medium text-foreground">{node.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {authorLabel(by)} · {formatDay(node.updatedAt.slice(0, 10))}
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="outline" onClick={onEdit}>
          Edit
        </Button>
      </div>
      {!readable ? (
        <p className="text-sm text-muted-foreground">Open it in Files to see it.</p>
      ) : text.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-64" />
          <Skeleton className="h-3 w-80" />
        </div>
      ) : text.isError || !parts ? (
        <p className="text-sm text-muted-foreground">Couldn't open the file.</p>
      ) : kind === "markdown" ? (
        <div className="flex max-w-[600px] flex-col gap-4">
          {parts.front !== null ? (
            <pre className="overflow-x-auto rounded-lg border border-border bg-muted px-3.5 py-3 font-mono text-xs leading-5 text-foreground">
              {parts.front}
            </pre>
          ) : null}
          <Markdown text={parts.body} />
        </div>
      ) : (
        <pre className="max-w-full overflow-x-auto font-mono text-xs leading-5 whitespace-pre text-foreground">{text.data?.text}</pre>
      )}
    </div>
  );
}
