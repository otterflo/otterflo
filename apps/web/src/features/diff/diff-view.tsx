import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DiffAnchor, DiffFile, DiffLine, FileViewed } from "@otterflo/diff";
import { ArrowDown01Icon, ArrowUp01Icon, ArrowUpDownIcon, HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FileIcon } from "@/features/files/file-icon";
import { highlight } from "@/features/github/highlight";
import { DiffStat } from "./diff-stat";
import {
  anchorOf,
  BIG_FILE_LINES,
  commentAnchor,
  navigationStep,
  stepFile,
  collapsedByDefault,
  count,
  CONTEXT_STEP,
  gapOfAnchor,
  hiddenCount,
  isProse,
  isViewed,
  lineAt,
  lineCount,
  nextLoad,
  positionOf,
  splitPath,
  splitRows,
  SPLIT_MIN_WIDTH,
  totalLines,
  unifiedRows,
  HIGHLIGHT_LIMIT,
  type LinePoint,
  type LoadedLines,
  type Row,
  type SplitRow,
} from "./model";

/*
 * The shared diff (contracts/git-changes.md, "The shared DiffView (web)"): G1's panel, G2's Code tab
 * and the pull request page's Files tab draw files with it. Files stack, each under a sticky header;
 * hunks show their lines on light green and red with two gutters (unified) or one a side (split);
 * the lines between hunks hide behind "Show N more lines"; generated, lock and too-large files
 * start collapsed. "1 of 3" and ] / [ move between files. The view scrolls by itself: give it a
 * height (a flex parent).
 */

export interface DiffAnnotation {
  id: string;
  anchor: DiffAnchor;
  /** Its line is gone: shown at the file's top under "On lines that changed since". */
  outdated?: boolean;
  render: () => ReactNode;
}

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
  /** Shows the Viewed checkbox. */
  onToggleViewed?: (path: string, viewed: boolean) => void;
  /** A dot on the file's header. */
  newToYou?: ReadonlySet<string>;
  /** Blocks drawn under an anchored line: the pull request page's threads and draft comments. */
  annotations?: readonly DiffAnnotation[];
  /** Shows "+" on hovered lines; dragging over lines makes a range. */
  onAddComment?: (anchor: DiffAnchor) => void;
  /** Lines of one side of a file at the compared head, 1-based and inclusive: "Show N more lines". */
  loadContext?: (file: DiffFile, side: "LEFT" | "RIGHT", from: number, to: number) => Promise<string[]>;
  /** A collapsed file in full (lock, generated, too large): "Show diff". */
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  /** The right of each file's header, before Viewed: the pull request page's comment button. */
  fileActions?: (file: DiffFile) => ReactNode;
  emptyText?: string;
  /** Where "1 of 3" goes instead of the active file's header (a toolbar the page owns). */
  toolbarSlot?: HTMLElement | null;
  className?: string;
}

type Side = "LEFT" | "RIGHT";
type Point = LinePoint;

/** Files rendered before the view has measured anything. */
const FIRST_RENDERED = 6;

const hasObserver = () => typeof IntersectionObserver !== "undefined";

export function DiffView({
  files,
  layout,
  expanded,
  onExpandedChange,
  activePath,
  onActivePathChange,
  navigation = false,
  viewed = EMPTY_VIEWED,
  onToggleViewed,
  newToYou,
  annotations = EMPTY_ANNOTATIONS,
  onAddComment,
  loadContext,
  loadFile,
  fileActions,
  emptyText = "No changes",
  toolbarSlot,
  className,
}: DiffViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sections = useRef(new Map<string, HTMLElement>());
  const [width, setWidth] = useState<number | null>(null);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [full, setFull] = useState<Record<string, DiffFile>>({});
  const [context, setContext] = useState<Record<string, LoadedLines>>({});
  const [ends, setEnds] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [inner, setInner] = useState<string | null>(activePath ?? null);
  const [rendered, setRendered] = useState<ReadonlySet<string>>(() => new Set(files.slice(0, FIRST_RENDERED).map((file) => file.path)));

  const shown = useMemo(() => files.map((file) => full[file.path] ?? file), [files, full]);
  const paths = useMemo(() => files.map((file) => file.path), [files]);
  const colored = useMemo(() => totalLines(shown) <= HIGHLIGHT_LIMIT, [shown]);
  const split = layout === "split" && (width === null || width >= SPLIT_MIN_WIDTH);
  const active = inner && paths.includes(inner) ? inner : (paths[0] ?? null);
  const position = positionOf(paths, active);

  // What the view last said was active, so a parent echoing it back doesn't scroll.
  const said = useRef<string | null>(null);

  const scrollTo = useCallback((path: string) => {
    const element = sections.current.get(path);
    const box = scroller.current;
    if (!element || !box) return;
    box.scrollTop = element.offsetTop;
  }, []);

  const report = useCallback(
    (path: string) => {
      said.current = path;
      setInner(path);
      onActivePathChange?.(path);
    },
    [onActivePathChange],
  );

  // From outside: scroll to it.
  useLayoutEffect(() => {
    if (!activePath || activePath === said.current) return;
    said.current = activePath;
    setInner(activePath);
    setRendered((previous) => (previous.has(activePath) ? previous : new Set([...previous, activePath])));
    scrollTo(activePath);
  }, [activePath, scrollTo]);

  // Split falls back to unified in a narrow view.
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? null));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // Files render as they come near the view.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    if (!hasObserver()) {
      setRendered(new Set(paths));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((entry) => entry.isIntersecting).map((entry) => (entry.target as HTMLElement).dataset.diffFile!);
        if (near.length) setRendered((previous) => (near.every((path) => previous.has(path)) ? previous : new Set([...previous, ...near])));
      },
      { root: box, rootMargin: "800px 0px" },
    );
    for (const element of sections.current.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [paths]);

  // The file scrolled to becomes active.
  const frame = useRef<number | null>(null);
  const onScroll = () => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const box = scroller.current;
      if (!box) return;
      let current: string | null = paths[0] ?? null;
      for (const path of paths) {
        const element = sections.current.get(path);
        if (element && element.offsetTop <= box.scrollTop + 4) current = path;
      }
      if (current && current !== said.current) report(current);
    });
  };
  useEffect(() => () => void (frame.current !== null && cancelAnimationFrame(frame.current)), []);

  const go = (step: number) => {
    const next = stepFile(paths, active, step);
    if (!next) return;
    setRendered((previous) => (previous.has(next) ? previous : new Set([...previous, next])));
    report(next);
    scrollTo(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!navigation || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    const step = navigationStep(event.key);
    if (step === null) return;
    event.preventDefault();
    go(step);
  };

  const isOpen = (file: DiffFile) => (expanded ? expanded.has(file.path) : (overrides[file.path] ?? !collapsedByDefault(file, viewed[file.path])));
  const setOpen = (path: string, open: boolean) => {
    if (!expanded) setOverrides((previous) => ({ ...previous, [path]: open }));
    onExpandedChange?.(path, open);
  };

  const openFull = async (file: DiffFile) => {
    if (!loadFile) return;
    setBusy((previous) => ({ ...previous, [file.path]: true }));
    setFailed((previous) => ({ ...previous, [file.path]: false }));
    try {
      const whole = await loadFile(file);
      setFull((previous) => ({ ...previous, [file.path]: whole }));
      setOpen(file.path, true);
    } catch {
      setFailed((previous) => ({ ...previous, [file.path]: true }));
    } finally {
      setBusy((previous) => ({ ...previous, [file.path]: false }));
    }
  };

  const loadLines = async (file: DiffFile, from: number, to: number, key: string) => {
    if (!loadContext) return;
    const last = to === Infinity ? from + CONTEXT_STEP - 1 : to;
    setBusy((previous) => ({ ...previous, [key]: true }));
    try {
      const lines = await loadContext(file, "RIGHT", from, last);
      setContext((previous) => ({ ...previous, [file.path]: [...(previous[file.path] ?? []), { from, lines }] }));
      // Past the last hunk, a short answer is the file's end.
      if (to === Infinity && lines.length < last - from + 1) setEnds((previous) => ({ ...previous, [file.path]: from + lines.length - 1 }));
    } catch {
      setFailed((previous) => ({ ...previous, [key]: true }));
    } finally {
      setBusy((previous) => ({ ...previous, [key]: false }));
    }
  };

  // An annotation whose line is hidden between hunks opens that gap.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!loadContext) return;
    for (const annotation of annotations) {
      if (annotation.outdated) continue;
      const file = shown.find((each) => each.path === annotation.anchor.path);
      if (!file || asked.current.has(`${file.path}:${annotation.id}`)) continue;
      const gap = gapOfAnchor(file, annotation.anchor);
      if (!gap) continue;
      asked.current.add(`${file.path}:${annotation.id}`);
      const line = annotation.anchor.side === "RIGHT" ? annotation.anchor.line : annotation.anchor.line - gap.delta;
      const from = Math.max(gap.from, line - 3);
      const to = gap.to === Infinity ? line + 3 : Math.min(gap.to, line + 3);
      void loadLines(file, from, to, `${file.path}:${gap.key}:${from}`);
    }
    // loadLines reads the latest props itself; the annotations and files say when to look.
  }, [annotations, shown, loadContext]); // eslint-disable-line react-hooks/exhaustive-deps

  // A range of lines being dragged over for a comment.
  const [drag, setDrag] = useState<{ path: string; start: Point; end: Point } | null>(null);
  useEffect(() => {
    if (!drag) return;
    const up = () => {
      setDrag(null);
      if (!onAddComment) return;
      onAddComment(commentAnchor(drag.path, drag.start, drag.end));
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, [drag, onAddComment]);

  const nav = navigation && paths.length > 0 ? <Navigation position={position} total={paths.length} onPrevious={() => go(-1)} onNext={() => go(1)} /> : null;

  if (files.length === 0) {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-8 text-xs text-muted-foreground", className)} role="status">
        {emptyText}
      </div>
    );
  }

  return (
    <div
      ref={scroller}
      data-slot="diff-view"
      tabIndex={-1}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      className={cn("relative min-h-0 flex-1 overflow-auto bg-background outline-none", className)}
    >
      {toolbarSlot && nav ? createPortal(nav, toolbarSlot) : null}
      {shown.map((file, index) => (
        <FileSection
          key={file.path}
          refOf={(element) => {
            if (element) sections.current.set(file.path, element);
            else sections.current.delete(file.path);
          }}
          file={file}
          first={index === 0}
          open={isOpen(file)}
          rendered={rendered.has(file.path)}
          split={split}
          colored={colored && !isProse(file.path)}
          viewed={viewed[file.path]}
          showViewed={Boolean(onToggleViewed)}
          newToYou={Boolean(newToYou?.has(file.path))}
          nav={file.path === active && !toolbarSlot ? nav : null}
          actions={fileActions?.(file) ?? null}
          annotations={annotations}
          loaded={context[file.path]}
          end={ends[file.path] ?? null}
          busy={busy}
          failed={failed}
          canLoadContext={Boolean(loadContext)}
          canLoadFile={Boolean(loadFile)}
          drag={drag?.path === file.path ? drag : null}
          commenting={Boolean(onAddComment)}
          onComment={(anchor) => onAddComment?.({ path: file.path, ...anchor })}
          onToggle={() => setOpen(file.path, !isOpen(file))}
          onShowDiff={() => (file.hunks.length > 0 ? setOpen(file.path, true) : void openFull(file))}
          onViewed={(next) => {
            onToggleViewed?.(file.path, next);
            setOpen(file.path, !next);
          }}
          onLoadGap={(row) => {
            const range = nextLoad(row);
            void loadLines(file, range.from, range.to, `${file.path}:${row.gap.key}:${row.from}`);
          }}
          onDragStart={(point) => setDrag({ path: file.path, start: point, end: point })}
          onDragOver={(point) => setDrag((previous) => (previous && previous.path === file.path ? { ...previous, end: point } : previous))}
        />
      ))}
    </div>
  );
}

const EMPTY_VIEWED: Readonly<Record<string, FileViewed>> = {};
const EMPTY_ANNOTATIONS: readonly DiffAnnotation[] = [];

// --- one file ------------------------------------------------------------------------------------

interface FileSectionProps {
  refOf: (element: HTMLElement | null) => void;
  file: DiffFile;
  first: boolean;
  open: boolean;
  rendered: boolean;
  split: boolean;
  colored: boolean;
  viewed: FileViewed | undefined;
  showViewed: boolean;
  newToYou: boolean;
  nav: ReactNode;
  actions: ReactNode;
  annotations: readonly DiffAnnotation[];
  loaded: LoadedLines | undefined;
  end: number | null;
  busy: Readonly<Record<string, boolean>>;
  failed: Readonly<Record<string, boolean>>;
  canLoadContext: boolean;
  canLoadFile: boolean;
  drag: { start: Point; end: Point } | null;
  commenting: boolean;
  /** A comment on one line, from the keyboard. */
  onComment: (anchor: { side: Side; line: number }) => void;
  onToggle: () => void;
  onShowDiff: () => void;
  onViewed: (viewed: boolean) => void;
  onLoadGap: (row: Extract<Row, { kind: "gap" }>) => void;
  onDragStart: (point: Point) => void;
  onDragOver: (point: Point) => void;
}

function FileSection(props: FileSectionProps) {
  const { file, open, rendered, first } = props;
  const mine = props.annotations.filter((annotation) => annotation.anchor.path === file.path);
  const outdated = mine.filter((annotation) => annotation.outdated);
  // Before it comes near the view: its height, so the scrollbar and "1 of 3" stay true.
  const estimate = open && file.hunks.length ? 40 + lineCount(file) * 20 + file.hunks.length * 32 : 40;
  return (
    <section
      ref={props.refOf}
      data-diff-file={file.path}
      aria-label={file.path}
      className={cn("flex flex-col", !first && "mt-4 border-t border-border")}
      style={rendered ? undefined : { minHeight: estimate }}
    >
      <FileHeader {...props} />
      {rendered ? (
        <>
          {outdated.length > 0 && open ? (
            <div className="flex flex-col">
              <div className="flex h-7 items-center bg-muted px-4 text-[12px] leading-4 font-medium text-muted-foreground">On lines that changed since</div>
              {outdated.map((annotation) => (
                <AnnotationBlock key={annotation.id} annotation={annotation} />
              ))}
            </div>
          ) : null}
          <FileBody {...props} annotations={mine.filter((annotation) => !annotation.outdated)} />
        </>
      ) : null}
    </section>
  );
}

function FileHeader({ file, open, viewed, showViewed, newToYou, nav, actions, onToggle, onViewed }: FileSectionProps) {
  const { folder, name } = splitPath(file.path);
  const checked = isViewed(viewed);
  return (
    <div className="sticky top-0 z-[2] flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background pr-2.5 pl-4">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`${open ? "Collapse" : "Expand"} ${file.path}`}
        className="-ml-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform", !open && "-rotate-90")} />
      </button>
      <FileIcon name={name} className="size-[15px] shrink-0" />
      <span className="min-w-0 truncate text-xs font-medium text-foreground" title={file.oldPath && file.status === "renamed" ? `${file.oldPath} → ${file.path}` : file.path}>
        {folder ? <span className="font-normal text-muted-foreground">{folder}</span> : null}
        {name}
      </span>
      <DiffStat additions={file.additions} deletions={file.deletions} className="pl-1" />
      {newToYou ? <span aria-label="New to you" title="New to you" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      <span className="min-w-2 flex-1" />
      <FileBadge file={file} />
      {nav}
      {actions}
      {showViewed ? (
        <>
          {viewed?.stale ? <span className="min-w-0 shrink truncate text-[12px] leading-4 text-muted-foreground">Changed since you viewed it</span> : null}
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={`Viewed ${file.path}`}
            title={viewed?.stale ? "Changed since you viewed it" : undefined}
            onClick={() => onViewed(!checked)}
            className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-[7px] border border-border pr-2.5 pl-2 text-[12px] leading-4 font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span
              aria-hidden
              className={cn(
                "flex size-[13px] items-center justify-center rounded-[3.5px] border-[1.5px]",
                checked ? "border-primary bg-primary text-primary-foreground" : "border-[#A3AAB8] bg-background",
              )}
            >
              {checked ? (
                <svg viewBox="0 0 24 24" className="size-2.5" aria-hidden>
                  <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </span>
            Viewed
          </button>
        </>
      ) : null}
    </div>
  );
}

/** "New file", "Deleted", "Renamed from …", "Binary", "Lock file", "Generated". */
export function fileBadge(file: Pick<DiffFile, "status" | "oldPath" | "binary" | "generated" | "omitted">): { text: string; tone: "added" | "deleted" | "plain" } | null {
  if (file.status === "added") return { text: "New file", tone: "added" };
  if (file.status === "deleted") return { text: "Deleted", tone: "deleted" };
  if (file.status === "renamed" && file.oldPath) return { text: `Renamed from ${file.oldPath}`, tone: "plain" };
  if (file.status === "copied" && file.oldPath) return { text: `Copied from ${file.oldPath}`, tone: "plain" };
  if (file.binary) return { text: "Binary", tone: "plain" };
  if (file.omitted === "lock") return { text: "Lock file", tone: "plain" };
  if (file.generated) return { text: "Generated", tone: "plain" };
  return null;
}

function FileBadge({ file }: { file: DiffFile }) {
  const badge = fileBadge(file);
  if (!badge) return null;
  return (
    <span
      className={cn(
        "flex h-5 max-w-[40%] shrink-0 items-center truncate rounded-[5px] px-[7px] text-[12px] leading-4 font-medium",
        badge.tone === "added" && "bg-[#EAF6EE] text-success dark:bg-success/15",
        badge.tone === "deleted" && "bg-[#FDECEC] text-destructive dark:bg-destructive/15",
        badge.tone === "plain" && "bg-muted text-muted-foreground",
      )}
    >
      <span className="truncate">{badge.text}</span>
    </span>
  );
}

/** "1 of 3" with the previous and next arrows. */
function Navigation({ position, total, onPrevious, onNext }: { position: number; total: number; onPrevious: () => void; onNext: () => void }) {
  const arrow = (enabled: boolean) =>
    cn("flex size-6 shrink-0 items-center justify-center rounded-[6px] outline-none hover:bg-accent focus-visible:bg-accent disabled:hover:bg-transparent", enabled ? "text-muted-foreground" : "text-[#A3AAB8]");
  return (
    <span className="flex shrink-0 items-center gap-1" data-slot="diff-navigation">
      <span className="pr-1 text-[12px] leading-4 whitespace-nowrap text-muted-foreground" aria-live="polite">
        {position} of {total}
      </span>
      <button type="button" aria-label="Previous file" aria-keyshortcuts="[" disabled={position <= 1} onClick={onPrevious} className={arrow(position > 1)}>
        <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={2} aria-hidden className="size-[13px]" />
      </button>
      <button type="button" aria-label="Next file" aria-keyshortcuts="]" disabled={position >= total} onClick={onNext} className={arrow(position < total)}>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-[13px]" />
      </button>
    </span>
  );
}

/** Why a collapsed file shows no hunks, with Show diff when it can. */
export function collapsedText(file: DiffFile, options: { canLoadFile: boolean }): { text: string; showDiff: boolean } {
  const lines = `${count(file.additions + file.deletions)} ${file.additions + file.deletions === 1 ? "line" : "lines"} changed`;
  const hunks = file.hunks.length > 0;
  if (file.binary || file.omitted === "binary") return { text: "Binary file changed", showDiff: false };
  const can = hunks || options.canLoadFile;
  const label =
    file.omitted === "lock" ? "Lock file" : file.generated || file.omitted === "generated" ? "Generated" : file.omitted === "not_kept" ? "Not kept" : "Large diff";
  if (!can) {
    if (file.omitted === "not_kept") return { text: "Not shown: this diff isn't kept any more", showDiff: false };
    if (file.omitted === "too_large" || file.omitted === "total_cap") return { text: "Not shown: too large to show here", showDiff: false };
    return { text: `${label} · ${lines} · Not shown here`, showDiff: false };
  }
  return { text: `${label} · ${lines}`, showDiff: true };
}

function FileBody(props: FileSectionProps) {
  const { file, open, split, canLoadFile, busy, failed, onShowDiff } = props;
  const isCollapsedKind = file.generated || Boolean(file.omitted) || file.binary || lineCount(file) > BIG_FILE_LINES;
  if (!open) {
    if (!isCollapsedKind) return null;
    const { text, showDiff } = collapsedText(file, { canLoadFile });
    return (
      <div className="flex h-9 items-center gap-1.5 bg-muted/60 px-4 text-[12px] leading-4 text-muted-foreground">
        <span>{text}</span>
        {showDiff ? (
          <>
            <span aria-hidden>·</span>
            <button type="button" onClick={onShowDiff} disabled={busy[file.path]} className="font-medium text-primary outline-none hover:underline focus-visible:underline disabled:opacity-60">
              {busy[file.path] ? "Loading…" : "Show diff"}
            </button>
          </>
        ) : null}
        {failed[file.path] ? <span className="text-destructive">Couldn't load this file.</span> : null}
      </div>
    );
  }
  if (file.hunks.length === 0) {
    const text = file.binary
      ? "Binary file changed"
      : file.mode && file.mode.old && file.mode.new && file.mode.old !== file.mode.new
        ? `File mode changed from ${file.mode.old} to ${file.mode.new}`
        : file.status === "renamed"
          ? "Renamed without changes"
          : file.omitted
            ? collapsedText(file, { canLoadFile }).text
            : "No changes to show";
    return <div className="flex h-9 items-center bg-muted/60 px-4 text-[12px] leading-4 text-muted-foreground">{text}</div>;
  }
  return split ? <SplitBody {...props} /> : <UnifiedBody {...props} />;
}

/** Whether a gap row still hides an anchor's line. */
function hides(row: SplitRow | Row, side: Side, line: number): boolean {
  if (row.kind !== "gap") return false;
  const number = side === "RIGHT" ? line : line - row.gap.delta;
  return number >= row.from && number <= row.to;
}

/** Where each annotation goes: after the row index that holds its line. */
function placeAnnotations<T extends SplitRow | Row>(rows: readonly T[], annotations: readonly DiffAnnotation[], at: (row: T, side: Side, line: number) => boolean): Map<number, DiffAnnotation[]> {
  const placed = new Map<number, DiffAnnotation[]>();
  for (const annotation of annotations) {
    let index = rows.findIndex((row) => at(row, annotation.anchor.side, annotation.anchor.line));
    // Still hidden between hunks (its lines are loading, or can't load): after the gap's row, else at the end.
    if (index < 0) index = rows.findIndex((row) => hides(row, annotation.anchor.side, annotation.anchor.line));
    if (index < 0) index = rows.length - 1;
    placed.set(index, [...(placed.get(index) ?? []), annotation]);
  }
  return placed;
}

/** The rows an annotation's range covers, for the blue bar at their left. */
function markedRows<T>(rows: readonly T[], annotations: readonly DiffAnnotation[], at: (row: T, side: Side, line: number) => boolean): Set<number> {
  const marked = new Set<number>();
  for (const annotation of annotations) {
    const end = rows.findIndex((row) => at(row, annotation.anchor.side, annotation.anchor.line));
    if (end < 0) continue;
    const start =
      annotation.anchor.startLine !== undefined ? rows.findIndex((row) => at(row, annotation.anchor.startSide ?? annotation.anchor.side, annotation.anchor.startLine!)) : end;
    const [from, to] = start >= 0 && start <= end ? [start, end] : [end, end];
    for (let index = from; index <= to; index++) marked.add(index);
  }
  return marked;
}

function inDrag(drag: { start: Point; end: Point } | null, index: number): boolean {
  if (!drag) return false;
  const [from, to] = drag.start.index <= drag.end.index ? [drag.start.index, drag.end.index] : [drag.end.index, drag.start.index];
  return index >= from && index <= to;
}

function UnifiedBody(props: FileSectionProps) {
  const { file, loaded, end, annotations } = props;
  const rows = useMemo(() => unifiedRows(file, loaded ?? [], { lastLine: end }), [file, loaded, end]);
  const at = (row: Row, side: Side, line: number) => row.kind === "line" && lineAt(row.line, side, line);
  const placed = placeAnnotations(rows, annotations, at);
  const marked = markedRows(rows, annotations, at);
  return (
    <div className="overflow-x-auto font-mono text-code" role="table" aria-label={`Changes in ${file.path}`}>
      <div className="flex w-max min-w-full flex-col">
        {rows.map((row, index) => (
          <RowWithAnnotations key={row.key} annotations={placed.get(index)}>
            {row.kind === "hunk" ? (
              <HunkHeader text={row.text} />
            ) : row.kind === "gap" ? (
              <GapRow row={row} {...props} />
            ) : (
              <UnifiedLine line={row.line} index={index} marked={marked.has(index)} selected={inDrag(props.drag, index)} {...props} />
            )}
          </RowWithAnnotations>
        ))}
      </div>
    </div>
  );
}

function SplitBody(props: FileSectionProps) {
  const { file, loaded, end, annotations } = props;
  const rows = useMemo(() => splitRows(unifiedRows(file, loaded ?? [], { lastLine: end })), [file, loaded, end]);
  const at = (row: SplitRow, side: Side, line: number) =>
    row.kind === "pair" && ((side === "LEFT" && row.left !== null && lineAt(row.left, side, line)) || (side === "RIGHT" && row.right !== null && lineAt(row.right, side, line)));
  const placed = placeAnnotations(rows, annotations, at);
  const marked = markedRows(rows, annotations, at);
  return (
    <div className="font-mono text-code" role="table" aria-label={`Changes in ${file.path}`}>
      {rows.map((row, index) => (
        <RowWithAnnotations key={row.key} annotations={placed.get(index)}>
          {row.kind === "hunk" ? (
            <HunkHeader text={row.text} />
          ) : row.kind === "gap" ? (
            <GapRow row={row} {...props} />
          ) : (
            <div role="row" data-diff-row="pair" className={cn("flex min-h-(--code-leading)", marked.has(index) && "shadow-[inset_2px_0_0_var(--color-primary)]")}>
              <SplitHalf line={row.left} side="LEFT" index={index} selected={inDrag(props.drag, index)} {...props} />
              <SplitHalf line={row.right} side="RIGHT" index={index} selected={inDrag(props.drag, index)} {...props} />
            </div>
          )}
        </RowWithAnnotations>
      ))}
    </div>
  );
}

function RowWithAnnotations({ annotations, children }: { annotations: DiffAnnotation[] | undefined; children: ReactNode }) {
  if (!annotations?.length) return <>{children}</>;
  return (
    <>
      {children}
      {annotations.map((annotation) => (
        <AnnotationBlock key={annotation.id} annotation={annotation} />
      ))}
    </>
  );
}

function AnnotationBlock({ annotation }: { annotation: DiffAnnotation }) {
  return (
    <div data-annotation={annotation.id} className="sticky left-0 border-y border-border bg-sidebar px-5 pt-2 pb-2.5 font-sans text-sm leading-5">
      {annotation.render()}
    </div>
  );
}

function HunkHeader({ text }: { text: string }) {
  return (
    <div role="row" data-diff-row="hunk" className="flex h-7 shrink-0 items-center border-b border-[#EEEFF2] bg-muted pl-4 whitespace-pre text-muted-foreground dark:border-border">
      {text}
    </div>
  );
}

function GapRow({ row, file, canLoadContext, busy, failed, onLoadGap }: { row: Extract<Row, { kind: "gap" }> } & FileSectionProps) {
  const hidden = hiddenCount(row);
  const key = `${file.path}:${row.gap.key}:${row.from}`;
  const label = hidden === Infinity ? "Show more lines" : `Show ${count(hidden)} more ${hidden === 1 ? "line" : "lines"}`;
  const load = canLoadContext && !busy[key] ? () => onLoadGap(row) : undefined;
  return (
    <div role="row" data-diff-row="gap" className="flex h-8 shrink-0 items-center gap-2.5 border-y border-[#EEEFF2] bg-muted dark:border-border">
      {canLoadContext ? (
        <button
          type="button"
          aria-label={label}
          onClick={load}
          className="flex h-8 w-[76px] shrink-0 items-center justify-center bg-[#EEEFF3] text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent dark:bg-accent"
        >
          <HugeiconsIcon icon={ArrowUpDownIcon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
        </button>
      ) : (
        <span className="flex h-8 w-[76px] shrink-0 bg-[#EEEFF3] dark:bg-accent" aria-hidden />
      )}
      <span className="shrink-0 pl-3 font-sans">
        {canLoadContext ? (
          <button type="button" onClick={load} disabled={busy[key]} className="text-xs font-medium text-primary outline-none hover:underline focus-visible:underline disabled:opacity-60">
            {busy[key] ? "Loading…" : label}
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">{hidden === Infinity ? "More lines hidden" : `${count(hidden)} ${hidden === 1 ? "line" : "lines"} hidden`}</span>
        )}
        {failed[key] ? <span className="pl-2 text-[12px] text-destructive">Couldn't load them.</span> : null}
      </span>
      {row.header ? <span className="min-w-0 truncate pr-4 whitespace-pre text-[#8A93A6]">{row.header}</span> : null}
    </div>
  );
}

const tone = {
  add: { row: "bg-[#EAF6EE] dark:bg-success/12", gutter: "text-[#6E9C7D] dark:text-success/70", mark: "text-success", sign: "+" },
  del: { row: "bg-[#FDECEC] dark:bg-destructive/12", gutter: "text-[#B4777A] dark:text-destructive/70", mark: "text-destructive", sign: "−" },
  context: { row: "", gutter: "text-[#8A93A6] dark:text-muted-foreground", mark: "", sign: "" },
} as const;

/** A line's text, colored unless the diff is too big. */
function Code({ line, colored }: { line: DiffLine; colored: boolean }) {
  return (
    <code className="pr-4 whitespace-pre text-foreground">
      {colored ? highlight(line.text, "diff") : line.text || " "}
      {line.noNewline ? (
        <span className="pl-2 font-sans text-[11px] text-muted-foreground select-none" title="No newline at end of file">
          ⏎ No newline at end
        </span>
      ) : null}
    </code>
  );
}

/** "+" on a hovered line: click comments on it, drag over lines for a range. */
function AddCommentButton({
  point,
  onDragStart,
  onComment,
  className,
}: {
  point: Point;
  onDragStart: (point: Point) => void;
  onComment: (anchor: { side: Side; line: number }) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={`Comment on line ${point.line}`}
      onMouseDown={(event) => {
        event.preventDefault();
        onDragStart(point);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onComment({ side: point.side, line: point.line });
        }
      }}
      className={cn(
        "absolute top-0.5 z-[1] hidden size-4 items-center justify-center rounded-[4px] bg-primary text-primary-foreground outline-none group-hover/line:flex focus-visible:flex",
        className,
      )}
    >
      <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2.5} aria-hidden className="size-3" />
    </button>
  );
}

function UnifiedLine({
  line,
  index,
  marked,
  selected,
  colored,
  commenting,
  onComment,
  onDragStart,
  onDragOver,
}: { line: DiffLine; index: number; marked: boolean; selected: boolean } & FileSectionProps) {
  const look = tone[line.kind];
  const point = { ...anchorOf(line), index };
  return (
    <div
      role="row"
      data-diff-row={line.kind}
      className={cn("group/line relative flex h-(--code-leading) shrink-0 items-center", look.row, marked && "shadow-[inset_2px_0_0_var(--color-primary)]", selected && "bg-tint")}
      onMouseEnter={commenting ? () => onDragOver(point) : undefined}
    >
      <span aria-hidden className={cn("w-[38px] shrink-0 text-right select-none", look.gutter)}>
        {line.oldLine ?? ""}
      </span>
      <span aria-hidden className={cn("w-[38px] shrink-0 text-right select-none", look.gutter)}>
        {line.newLine ?? ""}
      </span>
      <span aria-hidden className={cn("w-[22px] shrink-0 text-center select-none", look.mark)}>
        {look.sign}
      </span>
      <Code line={line} colored={colored} />
      {commenting ? <AddCommentButton point={point} onDragStart={onDragStart} onComment={onComment} className="left-[79px]" /> : null}
    </div>
  );
}

function SplitHalf({
  line,
  side,
  index,
  selected,
  colored,
  commenting,
  onComment,
  onDragStart,
  onDragOver,
}: { line: DiffLine | null; side: Side; index: number; selected: boolean } & FileSectionProps) {
  if (!line) return <div aria-hidden className={cn("min-w-0 flex-1 bg-muted/70", side === "RIGHT" && "border-l border-border")} />;
  // A context line faces itself; on each side it is that side's line.
  const look = tone[line.kind];
  const number = side === "LEFT" ? line.oldLine : line.newLine;
  const point: Point = { side, line: number ?? 0, index };
  return (
    <div
      data-diff-side={side}
      className={cn("group/line relative flex min-w-0 flex-1 items-start", look.row, side === "RIGHT" && "border-l border-border", selected && "bg-tint")}
      onMouseEnter={commenting ? () => onDragOver(point) : undefined}
    >
      <span aria-hidden className={cn("w-[38px] shrink-0 text-right select-none", look.gutter)}>
        {number ?? ""}
      </span>
      <span aria-hidden className={cn("w-[22px] shrink-0 text-center select-none", look.mark)}>
        {look.sign}
      </span>
      <span className="min-w-0 flex-1 break-all whitespace-pre-wrap [&>code]:whitespace-pre-wrap">
        <Code line={line} colored={colored} />
      </span>
      {commenting && number !== null ? <AddCommentButton point={point} onDragStart={onDragStart} onComment={onComment} className="left-[41px]" /> : null}
    </div>
  );
}
