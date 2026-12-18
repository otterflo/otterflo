import { useMemo, useState, type ReactElement } from "react";
import type { DiffFileSummary, FileViewed } from "@otterflo/diff";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FileIcon, FolderIcon } from "@/features/files/file-icon";
import { DiffStat } from "./diff-stat";
import { isViewed, splitPath } from "./model";

/*
 * A diff's files beside it (contracts/git-changes.md, "The shared DiffView"): G2's tree, with
 * folders (a chain of single folders reads as one, `src/middleware`) and "New to you" dots, and the
 * pull request page's flat list with Viewed checkboxes and "1 of 3 viewed". A row picks the file
 * the diff shows; the picked row is tinted, never bolder.
 */

type TreeFile = Pick<DiffFileSummary, "path" | "additions" | "deletions"> & Partial<Pick<DiffFileSummary, "status" | "oldPath">>;

export interface DiffFileTreeProps {
  files: readonly TreeFile[];
  variant: "tree" | "list";
  activePath: string | null;
  onSelect: (path: string) => void;
  viewed?: Readonly<Record<string, FileViewed>>;
  onToggleViewed?: (path: string, viewed: boolean) => void;
  newToYou?: ReadonlySet<string>;
  className?: string;
}

export function DiffFileTree(props: DiffFileTreeProps) {
  return props.variant === "list" ? <FileList {...props} /> : <FileTree {...props} />;
}

// --- the tree (G2) -------------------------------------------------------------------------------

export interface TreeFolder {
  kind: "folder";
  /** Its path, `src/middleware`. */
  path: string;
  /** What the row says: one folder, or a chain of single folders (`src/middleware`). */
  name: string;
  children: TreeNode[];
}
export interface TreeLeaf {
  kind: "file";
  path: string;
  name: string;
  file: TreeFile;
}
export type TreeNode = TreeFolder | TreeLeaf;

/** The files as folders and files, folders first, each by name; a folder holding only one folder joins it. */
export function buildTree(files: readonly TreeFile[]): TreeNode[] {
  const root: TreeFolder = { kind: "folder", path: "", name: "", children: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let folder = root;
    for (let index = 0; index < parts.length - 1; index++) {
      const path = parts.slice(0, index + 1).join("/");
      let next = folder.children.find((child): child is TreeFolder => child.kind === "folder" && child.path === path);
      if (!next) {
        next = { kind: "folder", path, name: parts[index]!, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }
    folder.children.push({ kind: "file", path: file.path, name: parts[parts.length - 1]!, file });
  }
  const tidy = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((node) => {
        if (node.kind === "file") return node;
        let folder = node;
        while (folder.children.length === 1 && folder.children[0]!.kind === "folder") {
          const only = folder.children[0] as TreeFolder;
          folder = { kind: "folder", path: only.path, name: `${folder.name}/${only.name}`, children: only.children };
        }
        return { ...folder, children: tidy(folder.children) };
      })
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "en", { sensitivity: "base" }) : a.kind === "folder" ? -1 : 1));
  return tidy(root.children);
}

function FileTree({ files, activePath, onSelect, newToYou, viewed, className }: DiffFileTreeProps) {
  const nodes = useMemo(() => buildTree(files), [files]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (path: string) =>
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const rows: ReactElement[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      const indent = { paddingLeft: 4 + depth * 18 };
      if (node.kind === "folder") {
        const open = !closed.has(node.path);
        rows.push(
          <button
            key={`d:${node.path}`}
            type="button"
            role="treeitem"
            aria-expanded={open}
            aria-level={depth + 1}
            onClick={() => toggle(node.path)}
            style={indent}
            className="flex h-7 w-full shrink-0 items-center gap-[5px] rounded-[6px] pr-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.8} aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
            <FolderIcon className="size-[15px] shrink-0" />
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{node.name}</span>
          </button>,
        );
        if (open) walk(node.children, depth + 1);
      } else {
        const selected = node.path === activePath;
        const fresh = newToYou?.has(node.path);
        const seen = isViewed(viewed?.[node.path]);
        rows.push(
          <button
            key={`f:${node.path}`}
            type="button"
            role="treeitem"
            aria-selected={selected}
            aria-level={depth + 1}
            title={node.path}
            onClick={() => onSelect(node.path)}
            style={indent}
            className={cn(
              "flex h-7 w-full shrink-0 items-center gap-[5px] rounded-[6px] pr-1.5 text-left outline-none",
              selected ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent",
            )}
          >
            <span aria-hidden className="w-3.5 shrink-0" />
            <FileIcon name={node.name} className={cn("size-[15px] shrink-0", selected && "text-primary")} />
            <span className={cn("min-w-0 flex-1 truncate text-xs", selected ? "text-primary" : seen ? "text-muted-foreground" : "text-foreground")}>{node.name}</span>
            <DiffStat additions={node.file.additions} deletions={node.file.deletions} className="w-[50px] justify-end gap-1" />
            <span className="flex w-2 shrink-0 justify-center">
              {fresh ? <span aria-label="New to you" title="New to you" className="size-1.5 rounded-full bg-primary" /> : null}
            </span>
          </button>,
        );
      }
    }
  };
  walk(nodes, 0);
  return (
    <div role="tree" aria-label="Changed files" className={cn("flex flex-col gap-px", className)}>
      {rows}
    </div>
  );
}

// --- the list (the pull request page) ------------------------------------------------------------

function FileList({ files, activePath, onSelect, viewed, onToggleViewed, newToYou, className }: DiffFileTreeProps) {
  const done = files.filter((file) => isViewed(viewed?.[file.path])).length;
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const share = files.length ? (done / files.length) * 100 : 0;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex flex-col gap-2 px-1.5 pb-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">
            {done} of {files.length} viewed
          </span>
          <DiffStat additions={additions} deletions={deletions} className="font-normal" />
        </div>
        <div className="flex h-1 overflow-hidden rounded-full bg-accent" role="progressbar" aria-label="Files viewed" aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={done}>
          <div className="h-1 rounded-full bg-primary transition-[width]" style={{ width: `${share}%` }} />
        </div>
      </div>
      <div role="listbox" aria-label="Changed files" className="flex flex-col gap-px">
        {files.map((file) => {
          const { folder, name } = splitPath(file.path);
          const selected = file.path === activePath;
          const mark = viewed?.[file.path];
          const checked = isViewed(mark);
          return (
            <div
              key={file.path}
              role="option"
              aria-selected={selected}
              tabIndex={0}
              onClick={() => onSelect(file.path)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(file.path);
                }
              }}
              className={cn(
                "flex cursor-default items-center gap-2 rounded-[6px] py-1.5 pr-2 pl-1.5 outline-none",
                selected ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent",
              )}
            >
              {onToggleViewed ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={`Viewed ${file.path}`}
                  title={mark?.stale ? "Changed since you viewed it" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleViewed(file.path, !checked);
                  }}
                  className={cn(
                    "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border-[1.5px] outline-none",
                    checked ? "border-primary bg-primary text-primary-foreground" : "border-[#B7BDC8] bg-background focus-visible:border-muted-foreground",
                  )}
                >
                  {checked ? (
                    <svg viewBox="0 0 24 24" className="size-2.5" aria-hidden>
                      <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : null}
                </button>
              ) : null}
              <FileIcon name={name} className={cn("size-4 shrink-0", checked && "opacity-60")} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("truncate text-xs", selected ? "text-primary" : checked ? "text-muted-foreground" : "text-foreground")}>{name}</span>
                {folder ? <span className="truncate text-[12px] leading-4 text-muted-foreground">{folder.replace(/\/$/, "")}</span> : null}
              </span>
              {newToYou?.has(file.path) ? <span aria-label="New to you" title="New to you" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
              <DiffStat additions={file.additions} deletions={file.deletions} className="gap-[5px] font-normal" />
            </div>
          );
        })}
      </div>
    </div>
  );
}
