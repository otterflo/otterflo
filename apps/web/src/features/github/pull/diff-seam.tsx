/*
 * TEMPORARY SEAM. Stream D's shared `DiffView`, `DiffFileTree` and `useDiffLayout`
 * (contracts/git-changes.md, "The shared DiffView (web)") haven't landed yet, so the pull request
 * page draws through this file only. Once stream D lands, this file becomes one line:
 *
 *   export { DiffView, DiffFileTree, useDiffLayout } from "@/features/diff";
 *
 * (and the types: `export type { DiffAnnotation, DiffViewProps } from "@/features/diff";`).
 *
 * Until then it is a modest renderer that keeps the contract's props: files stacked with a header
 * (the folder dimmed, the name, "+N −M", badges, `fileActions`, Viewed), unified hunks with two
 * gutters and add/del tints, annotations under their anchored line (outdated ones at the file's
 * top), "+" on a hovered line for `onAddComment`, and a flat list with checkboxes and "1 of 3
 * viewed". Split falls back to unified; no context loading, no virtual scrolling.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, HugeiconsIcon, PlusSignIcon, UnfoldMoreIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { readStored, writeStored } from "@/lib/local-storage";
import { FileIcon } from "@/features/files/file-icon";
import type { DiffAnchor, DiffFile, DiffLine, FileViewed } from "@/features/diff";

export interface DiffViewProps {
  files: readonly DiffFile[];
  layout: "unified" | "split";
  /** Which files show their hunks. Default: all but generated, omitted and viewed ones. */
  expanded?: ReadonlySet<string>;
  onExpandedChange?: (path: string, open: boolean) => void;
  /** The file in view; "1 of 3" counts from it. Scrolls to it when it changes from outside. */
  activePath?: string | null;
  onActivePathChange?: (path: string) => void;
  /** Shows "1 of 3" and the previous and next arrows, into `toolbarSlot` or above the files. */
  navigation?: boolean;
  viewed?: Readonly<Record<string, FileViewed>>;
  onToggleViewed?: (path: string, viewed: boolean) => void;
  newToYou?: ReadonlySet<string>;
  /** Blocks drawn under an anchored line: the pull request page's threads and draft comments. */
  annotations?: readonly DiffAnnotation[];
  /** Shows "+" on hovered lines. */
  onAddComment?: (anchor: DiffAnchor) => void;
  loadContext?: (file: DiffFile, side: "LEFT" | "RIGHT", from: number, to: number) => Promise<string[]>;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  /** The right of each file's header, before Viewed. */
  fileActions?: (file: DiffFile) => ReactNode;
  emptyText?: string;
}

export interface DiffAnnotation {
  id: string;
  anchor: DiffAnchor;
  /** Its line is gone: shown at the file's top under "On lines that changed since". */
  outdated?: boolean;
  render: () => ReactNode;
}

const LAYOUT_KEY = "otterflo.diff.layout";

/** Unified or Split, kept per device. */
export function useDiffLayout(): [layout: "unified" | "split", setLayout: (layout: "unified" | "split") => void] {
  const [layout, setState] = useState<"unified" | "split">(() =>
    readStored<"unified" | "split">(LAYOUT_KEY, "unified", (value): value is "unified" | "split" => value === "unified" || value === "split"),
  );
  const set = (next: "unified" | "split") => {
    setState(next);
    writeStored(LAYOUT_KEY, next);
  };
  return [layout, set];
}

/** "+22 −4", additions green and deletions red; a side with nothing left out. */
export function DiffStat({ additions, deletions, className }: { additions: number; deletions: number; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-[5px] text-[12px] leading-4 tabular-nums", className)}>
      {additions > 0 || deletions === 0 ? <span className="text-success">+{additions}</span> : null}
      {deletions > 0 ? <span className="text-destructive">−{deletions}</span> : null}
    </span>
  );
}

const viewedOf = (mark: FileViewed | undefined) => Boolean(mark?.viewed && !mark.stale);

function badgeOf(file: DiffFile): string | null {
  if (file.status === "added") return "New file";
  if (file.status === "deleted") return "Deleted";
  if (file.status === "renamed" && file.oldPath) return `Renamed from ${file.oldPath}`;
  if (file.binary) return "Binary";
  if (file.omitted === "lock") return "Lock file";
  if (file.generated || file.omitted === "generated") return "Generated";
  return null;
}

function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? { dir: "", name: path } : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

/** Whether `anchor` sits on `line` of its side. */
function anchoredTo(anchor: DiffAnchor, line: DiffLine): boolean {
  return anchor.side === "LEFT" ? line.oldLine === anchor.line && line.kind !== "add" : line.newLine === anchor.line && line.kind !== "del";
}

/** Whether `line` is inside an annotation's range (a range comment marks every line it covers). */
function inRange(anchor: DiffAnchor, line: DiffLine): boolean {
  const number = anchor.side === "LEFT" ? line.oldLine : line.newLine;
  if (number === null) return false;
  const start = anchor.startLine ?? anchor.line;
  return number >= Math.min(start, anchor.line) && number <= Math.max(start, anchor.line);
}

/** Files stacked, each with its hunks and the annotations under their lines. */
export function DiffView({
  files,
  expanded,
  onExpandedChange,
  activePath,
  onActivePathChange,
  navigation = false,
  viewed,
  onToggleViewed,
  newToYou,
  annotations = [],
  onAddComment,
  fileActions,
  emptyText = "No changes.",
}: DiffViewProps) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const sections = useRef(new Map<string, HTMLElement>());
  const isOpen = (file: DiffFile) => {
    if (expanded) return expanded.has(file.path);
    if (file.path in open) return open[file.path]!;
    return !(file.generated || file.omitted || viewedOf(viewed?.[file.path]));
  };
  const setFileOpen = (path: string, next: boolean) => {
    setOpen((before) => ({ ...before, [path]: next }));
    onExpandedChange?.(path, next);
  };

  // A file chosen from outside scrolls into view.
  useEffect(() => {
    if (!activePath) return;
    sections.current.get(activePath)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [activePath]);

  const byPath = useMemo(() => {
    const map = new Map<string, DiffAnnotation[]>();
    for (const annotation of annotations) map.set(annotation.anchor.path, [...(map.get(annotation.anchor.path) ?? []), annotation]);
    return map;
  }, [annotations]);

  if (files.length === 0) return <p className="px-6 py-10 text-center text-sm text-muted-foreground">{emptyText}</p>;

  const index = Math.max(0, files.findIndex((file) => file.path === activePath));
  const move = (step: number) => {
    const next = files[Math.min(files.length - 1, Math.max(0, index + step))];
    if (next) onActivePathChange?.(next.path);
  };

  return (
    <div className="flex min-w-0 flex-col">
      {navigation && files.length > 1 ? (
        <div className="flex h-9 items-center justify-end gap-1 border-b border-border px-3 text-xs text-muted-foreground">
          <button type="button" aria-label="Previous file" onClick={() => move(-1)} className="flex size-6 items-center justify-center rounded-sm hover:bg-accent">
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} className="size-3.5" />
          </button>
          <span className="tabular-nums">
            {index + 1} of {files.length}
          </span>
          <button type="button" aria-label="Next file" onClick={() => move(1)} className="flex size-6 items-center justify-center rounded-sm hover:bg-accent">
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="size-3.5" />
          </button>
        </div>
      ) : null}
      {files.map((file) => {
        const fileOpen = isOpen(file);
        const marks = byPath.get(file.path) ?? [];
        const lines = file.hunks.flatMap((hunk) => hunk.lines);
        const placed = new Set<string>();
        for (const mark of marks) if (!mark.outdated && lines.some((line) => anchoredTo(mark.anchor, line))) placed.add(mark.id);
        const outdated = marks.filter((mark) => mark.outdated);
        const elsewhere = marks.filter((mark) => !mark.outdated && !placed.has(mark.id));
        const { dir, name } = splitPath(file.path);
        const badge = badgeOf(file);
        const isViewed = viewedOf(viewed?.[file.path]);
        return (
          <section
            key={file.path}
            data-path={file.path}
            ref={(node) => {
              if (node) sections.current.set(file.path, node);
              else sections.current.delete(file.path);
            }}
            className="scroll-mt-0 border-b border-border last:border-b-0"
          >
            <header className="sticky top-0 z-[1] flex h-11 items-center gap-2 border-b border-border bg-background pr-3.5 pl-4">
              <button
                type="button"
                aria-label={fileOpen ? `Collapse ${file.path}` : `Expand ${file.path}`}
                aria-expanded={fileOpen}
                onClick={() => setFileOpen(file.path, !fileOpen)}
                className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent"
              >
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className={cn("size-3.5 transition-transform", !fileOpen && "-rotate-90")} />
              </button>
              <button type="button" onClick={() => onActivePathChange?.(file.path)} className="min-w-0 truncate text-left text-xs text-muted-foreground">
                {dir}
                <span className="font-medium text-foreground">{name}</span>
              </button>
              <DiffStat additions={file.additions} deletions={file.deletions} className="ml-1" />
              {badge ? <span className="shrink-0 truncate rounded-sm bg-muted px-1.5 text-2xs leading-[18px] text-muted-foreground">{badge}</span> : null}
              {newToYou?.has(file.path) ? <span aria-label="New to you" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
              <span className="flex-1" />
              {fileActions?.(file)}
              {onToggleViewed ? (
                <label className="flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-border px-2 text-xs text-foreground hover:bg-accent">
                  <Checkbox
                    checked={isViewed}
                    onCheckedChange={(checked) => {
                      onToggleViewed(file.path, checked);
                      if (checked) setFileOpen(file.path, false);
                    }}
                    className="size-[13px]"
                  />
                  Viewed
                </label>
              ) : null}
            </header>
            {fileOpen ? (
              <div className="flex flex-col">
                {outdated.length > 0 || elsewhere.length > 0 ? (
                  <div className="flex flex-col border-b border-border">
                    {outdated.length > 0 ? <p className="bg-sidebar px-5 pt-2 text-xs text-muted-foreground">On lines that changed since</p> : null}
                    {outdated.map((mark) => (
                      <Fragment key={mark.id}>{mark.render()}</Fragment>
                    ))}
                    {elsewhere.map((mark) => (
                      <Fragment key={mark.id}>{mark.render()}</Fragment>
                    ))}
                  </div>
                ) : null}
                {file.binary ? (
                  <p className="px-5 py-3 text-xs text-muted-foreground">Binary file changed</p>
                ) : file.hunks.length === 0 ? (
                  <p className="px-5 py-3 text-xs text-muted-foreground">
                    {file.omitted === "lock" || file.omitted === "generated"
                      ? `${badge ?? "Generated"} · ${(file.additions + file.deletions).toLocaleString("en-US")} lines changed`
                      : "Not shown: too large to show here"}
                  </p>
                ) : (
                  file.hunks.map((hunk, hunkIndex) => (
                    <div key={hunkIndex} className="flex flex-col">
                      <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted">
                        <span className="flex w-24 shrink-0 justify-center text-muted-foreground">
                          <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.8} aria-hidden className="size-[13px]" />
                        </span>
                        <span className="min-w-0 truncate font-mono text-[12px] leading-4 text-muted-foreground">
                          @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@{hunk.section ? ` ${hunk.section}` : ""}
                        </span>
                      </div>
                      {hunk.lines.map((line, lineIndex) => {
                        const here = marks.filter((mark) => placed.has(mark.id) && anchoredTo(mark.anchor, line));
                        const marked = marks.some((mark) => placed.has(mark.id) && inRange(mark.anchor, line));
                        return (
                          <Fragment key={lineIndex}>
                            <DiffRow file={file} line={line} marked={marked} onAddComment={onAddComment} />
                            {here.map((mark) => (
                              <Fragment key={mark.id}>{mark.render()}</Fragment>
                            ))}
                          </Fragment>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function DiffRow({ file, line, marked, onAddComment }: { file: DiffFile; line: DiffLine; marked: boolean; onAddComment?: (anchor: DiffAnchor) => void }) {
  const add = line.kind === "add";
  const del = line.kind === "del";
  const anchor: DiffAnchor | null = del ? (line.oldLine ? { path: file.path, side: "LEFT", line: line.oldLine } : null) : line.newLine ? { path: file.path, side: "RIGHT", line: line.newLine } : null;
  return (
    <div
      data-line={add ? `R${line.newLine}` : del ? `L${line.oldLine}` : `R${line.newLine}`}
      className={cn("group/line relative flex h-[22px] shrink-0 items-center", add && "bg-callout-tip", del && "bg-callout-caution", marked && "shadow-[inset_2px_0_0_var(--color-primary)]")}
    >
      <span className={cn("w-[38px] shrink-0 pr-1.5 text-right font-mono text-[12px] leading-4 select-none", del ? "text-destructive/70" : "text-border-focus")}>{add ? "" : line.oldLine}</span>
      <span className={cn("w-[38px] shrink-0 pr-1.5 text-right font-mono text-[12px] leading-4 select-none", add ? "text-success/75" : "text-border-focus")}>{del ? "" : line.newLine}</span>
      <span className={cn("w-5 shrink-0 text-center font-mono text-[12px] leading-4 select-none", add ? "text-success" : del ? "text-destructive" : "")}>{add ? "+" : del ? "−" : ""}</span>
      <code className="min-w-0 flex-1 overflow-hidden font-mono text-[12px] leading-4 whitespace-pre text-foreground">{line.text || " "}</code>
      {onAddComment && anchor ? (
        <button
          type="button"
          aria-label={`Comment on line ${anchor.line}`}
          onClick={() => onAddComment(anchor)}
          className="absolute top-[3px] left-[60px] hidden size-4 items-center justify-center rounded-[4px] bg-primary text-primary-foreground group-hover/line:flex focus-visible:flex"
        >
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2.5} className="size-3" />
        </button>
      ) : null}
    </div>
  );
}

export interface DiffFileTreeProps {
  files: readonly DiffFile[];
  variant: "tree" | "list";
  activePath?: string | null;
  onSelect: (path: string) => void;
  viewed?: Readonly<Record<string, FileViewed>>;
  onToggleViewed?: (path: string, viewed: boolean) => void;
  newToYou?: ReadonlySet<string>;
}

/** The pull request page's flat list: "1 of 3 viewed" with a bar and the totals, then each file with its checkbox. */
export function DiffFileTree({ files, activePath, onSelect, viewed, onToggleViewed, newToYou }: DiffFileTreeProps) {
  const count = files.filter((file) => viewedOf(viewed?.[file.path])).length;
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const share = files.length ? count / files.length : 0;
  return (
    <div className="flex flex-col gap-1">
      {onToggleViewed ? (
        <div className="flex flex-col gap-2 px-1.5 pb-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">
              {count} of {files.length} viewed
            </span>
            <DiffStat additions={additions} deletions={deletions} className="gap-1.5" />
          </div>
          <div role="progressbar" aria-label="Files viewed" aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={count} className="flex h-1 shrink-0 overflow-hidden rounded-full bg-accent">
            <span className="h-1 rounded-full bg-primary transition-[width]" style={{ width: `${share * 100}%` }} />
          </div>
        </div>
      ) : null}
      {files.map((file) => {
        const { dir, name } = splitPath(file.path);
        const active = file.path === activePath;
        const isViewed = viewedOf(viewed?.[file.path]);
        return (
          <div
            key={file.path}
            data-file-row={file.path}
            className={cn("flex items-center gap-2 rounded-sm py-1.5 pr-2 pl-1.5", active ? "bg-tint" : "hover:bg-accent")}
          >
            {onToggleViewed ? <Checkbox aria-label={`Viewed ${file.path}`} checked={isViewed} onCheckedChange={(checked) => onToggleViewed(file.path, checked)} className="size-3.5" /> : null}
            <button type="button" onClick={() => onSelect(file.path)} aria-current={active ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none">
              <FileIcon name={name} className={cn("size-4 shrink-0", isViewed && "opacity-60")} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("truncate text-xs", active ? "text-selected-foreground" : isViewed ? "text-muted-foreground" : "text-foreground")}>{name}</span>
                {dir ? <span className="truncate text-[12px] leading-4 text-muted-foreground">{dir.replace(/\/$/, "")}</span> : null}
              </span>
              {newToYou?.has(file.path) ? <span aria-label="New to you" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
              <DiffStat additions={file.additions} deletions={file.deletions} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
