import { useMemo, useState, type ReactElement } from "react";
import type { DiffFileSummary, FileViewed } from "@otterflo/diff";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { FileName } from "@otterflo/ui/components/file-name";
import { PanelRow } from "@otterflo/ui/components/panel-row";
import { cn } from "@otterflo/ui/lib/utils";
import { FileIcon, FolderIcon } from "@/features/files/file-icon";
import { DiffStat } from "./diff-stat";
import { isViewed, splitPath } from "./model";

/*
 * The changed files beside their lines, as rows of a side panel: in their folders (a chain of single
 * folders reads as one, `src/middleware`), or one under the other with the folder below the name. A row
 * brings its file into view, a dot says that something in it is new to the reader, and the box at its end
 * says they have read it.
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

export function DiffFileTree({ variant, className, ...props }: DiffFileTreeProps) {
  return (
    <ul aria-label="Changed files" className={cn("@container/panel flex min-w-0 flex-col gap-px", className)}>
      {variant === "list" ? props.files.map((file) => <FileRow key={file.path} file={file} withFolder {...props} />) : <Folders {...props} />}
    </ul>
  );
}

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

type RowsProps = Omit<DiffFileTreeProps, "variant" | "className">;

/** How far in a row stands: under its folder's name. */
const indent = (depth: number) => ({ paddingLeft: 7 + depth * 16 });

function Folders({ files, ...props }: RowsProps) {
  const nodes = useMemo(() => buildTree(files), [files]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (path: string) =>
    setClosed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const rows: ReactElement[] = [];
  const walk = (list: readonly TreeNode[], depth: number) => {
    for (const node of list) {
      if (node.kind === "file") {
        rows.push(<FileRow key={node.path} file={node.file} depth={depth} {...props} />);
        continue;
      }
      const open = !closed.has(node.path);
      rows.push(
        <li key={`${node.path}/`} className="min-w-0">
          <PanelRow icon={<FolderIcon className="size-4" />} label={node.name} open={open} onToggle={() => toggle(node.path)} style={indent(depth)} />
        </li>,
      );
      if (open) walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return rows;
}

function FileRow({
  file,
  depth = null,
  withFolder = false,
  activePath,
  onSelect,
  viewed,
  onToggleViewed,
  newToYou,
}: Omit<RowsProps, "files"> & { file: TreeFile; depth?: number | null; withFolder?: boolean }) {
  const { folder, name } = splitPath(file.path);
  const within = withFolder ? folder.replace(/\/$/, "") : "";
  const mark = viewed?.[file.path];
  const read = isViewed(mark);
  const selected = file.path === activePath;
  return (
    <li className="min-w-0">
      <PanelRow
        icon={<FileIcon name={name} className="size-4" />}
        label={name}
        file
        aria-label={file.path}
        note={within ? <FileName name={within} /> : undefined}
        count={<DiffStat additions={file.additions} deletions={file.deletions} className="gap-1 font-normal" />}
        selected={selected}
        onClick={() => onSelect(file.path)}
        title={file.path}
        // Under a folder it stands where the folder's icon is, past the room of its chevron.
        style={depth === null ? undefined : { paddingLeft: indent(depth).paddingLeft + 21 }}
        className={cn(depth === null && "pl-2", read && !selected && "text-muted-foreground")}
        end={
          <>
            {newToYou?.has(file.path) ? <span role="img" aria-label="New to you" title="New to you" className="size-1.5 rounded-full bg-primary" /> : null}
            {onToggleViewed ? (
              <Checkbox
                aria-label={`Viewed ${file.path}`}
                title={mark?.stale ? "Changed since you viewed it" : "Viewed"}
                checked={read}
                onCheckedChange={(next) => onToggleViewed(file.path, next)}
              />
            ) : null}
          </>
        }
      />
    </li>
  );
}
