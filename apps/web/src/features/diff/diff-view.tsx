import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DiffAnchor, DiffFile, FileViewed } from "@otterflo/diff";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { FileName } from "@otterflo/ui/components/file-name";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { ArrowDown01Icon, ArrowRight01Icon, ArrowUp01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { FileIcon } from "@/features/files/file-icon";
import { FileLines, FileNote, useWholeFile, type FileDiffProps } from "./file-diff";
import { closedText, collapsedByDefault, isProse, isViewed, navigationStep, positionOf, splitPath, SPLIT_MIN_WIDTH, stepFile, withoutLines } from "./model";
import type { DiffAnnotation } from "./rows";
import type { DiffLayout } from "./use-diff-layout";

/*
 * Every changed file, one after the other, to read them through: each in a box of its own (./file-diff.tsx
 * draws what is in it) under a header that stays while its lines go by. Lock files, those made by a tool,
 * very long ones and those already viewed start closed. "1 of 3" and ] / [ go from file to file. The view
 * scrolls by itself: give it a height (a flex parent).
 */

export interface DiffViewProps extends Pick<FileDiffProps, "loadContext" | "loadFile" | "onAsk" | "onAddComment"> {
  files: readonly DiffFile[];
  layout: DiffLayout;
  /** The file in view; "1 of 3" counts from it. Scrolls to it when it changes from outside. */
  activePath?: string | null;
  onActivePathChange?: (path: string) => void;
  /** Shows "1 of 3" and the previous and next arrows, into `toolbarSlot` or on the file in view. */
  navigation?: boolean;
  viewed?: Readonly<Record<string, FileViewed>>;
  /** Shows the Viewed checkbox. */
  onToggleViewed?: (path: string, viewed: boolean) => void;
  /** A dot on the file's header. */
  newToYou?: ReadonlySet<string>;
  /** What people wrote on lines: threads, and comments that aren't sent yet. */
  annotations?: readonly DiffAnnotation[];
  /** The lines the message box is about. */
  pointed?: DiffAnchor | null;
  /** Shows "Ask about this" on each file's header. */
  onAskFile?: (path: string) => void;
  /** The file the message box is about, and what opens under its header for it. */
  pointedFile?: { path: string; here?: ReactNode } | null;
  /** Small buttons on each file's header. */
  fileActions?: (file: DiffFile) => ReactNode;
  /** Under the last file. */
  footer?: ReactNode;
  emptyText?: string;
  toolbarSlot?: HTMLElement | null;
  /** The view of a whole page: it takes the keys for scrolling and ] and [ as soon as it is there, unless somebody is writing. */
  autoFocus?: boolean;
  className?: string;
}

/** Files whose lines are there before anything was measured. */
const FIRST_DRAWN = 6;

export function DiffView({
  files,
  layout,
  activePath,
  onActivePathChange,
  navigation = false,
  viewed = EMPTY_VIEWED,
  onToggleViewed,
  newToYou,
  annotations = EMPTY_ANNOTATIONS,
  pointed = null,
  onAskFile,
  pointedFile = null,
  onAsk,
  onAddComment,
  loadContext,
  loadFile,
  fileActions,
  footer,
  emptyText = "No changes",
  toolbarSlot,
  autoFocus = false,
  className,
}: DiffViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sections = useRef(new Map<string, HTMLElement>());
  const [width, setWidth] = useState<number | null>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [inner, setInner] = useState<string | null>(activePath ?? null);

  const paths = useMemo(() => files.map((file) => file.path), [files]);
  const byFile = useMemo(() => annotationsByFile(annotations), [annotations]);
  const split = layout === "split" && (width === null || width >= SPLIT_MIN_WIDTH);
  const active = inner && paths.includes(inner) ? inner : (paths[0] ?? null);
  const position = positionOf(paths, active);

  // What the view last said was active, so a parent echoing it back doesn't scroll.
  const said = useRef<string | null>(null);

  const scrollTo = useCallback((path: string) => {
    const element = sections.current.get(path);
    if (element && scroller.current) scroller.current.scrollTop = element.offsetTop;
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
    scrollTo(activePath);
  }, [activePath, scrollTo]);

  useEffect(() => {
    if (autoFocus && (document.activeElement === null || document.activeElement === document.body)) scroller.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Old beside new needs the room for it.
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? null));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // The file scrolled to becomes the one in view.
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

  // The same functions for as long as the view is there: a file is only drawn again when something about it changed.
  const place = useCallback((path: string, element: HTMLElement | null) => {
    if (element) sections.current.set(path, element);
    else sections.current.delete(path);
  }, []);
  const setOpen = useCallback((path: string, open: boolean) => setOpened((previous) => ({ ...previous, [path]: open })), []);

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
      className={cn("@container/diff relative min-h-0 flex-1 overflow-y-auto bg-background outline-none", className)}
    >
      {toolbarSlot && nav ? createPortal(nav, toolbarSlot) : null}
      <div className="flex flex-col gap-4 px-6 pb-10 @max-[560px]/diff:px-3">
        {files.map((file, index) => (
          <FileSection
            key={file.path}
            place={place}
            file={file}
            open={opened[file.path] ?? !collapsedByDefault(file, viewed[file.path])}
            onOpen={setOpen}
            eager={index < FIRST_DRAWN}
            split={split}
            viewed={viewed[file.path]}
            onViewed={onToggleViewed}
            newToYou={Boolean(newToYou?.has(file.path))}
            nav={file.path === active && !toolbarSlot ? nav : null}
            actions={fileActions}
            annotations={byFile.get(file.path) ?? EMPTY_ANNOTATIONS}
            pointed={pointed?.path === file.path ? pointed : null}
            onAskFile={onAskFile}
            asked={pointedFile?.path === file.path ? pointedFile : null}
            onAsk={onAsk}
            onAddComment={onAddComment}
            loadContext={loadContext}
            loadFile={loadFile}
          />
        ))}
        {footer}
      </div>
    </div>
  );
}

const EMPTY_VIEWED: Readonly<Record<string, FileViewed>> = {};
const EMPTY_ANNOTATIONS: readonly DiffAnnotation[] = [];

function annotationsByFile(annotations: readonly DiffAnnotation[]): Map<string, DiffAnnotation[]> {
  const byFile = new Map<string, DiffAnnotation[]>();
  for (const annotation of annotations) byFile.set(annotation.anchor.path, [...(byFile.get(annotation.anchor.path) ?? []), annotation]);
  return byFile;
}

// --- one file ------------------------------------------------------------------------------------

const FileSection = memo(function FileSection({
  place,
  file: given,
  open,
  onOpen,
  eager,
  split,
  annotations,
  pointed,
  onAskFile,
  asked,
  onAsk,
  onAddComment,
  loadContext,
  loadFile,
  onViewed,
  actions,
  ...header
}: Pick<DiffViewProps, "onAsk" | "onAskFile" | "onAddComment" | "loadContext" | "loadFile"> & {
  place: (path: string, element: HTMLElement | null) => void;
  file: DiffFile;
  open: boolean;
  onOpen: (path: string, open: boolean) => void;
  eager: boolean;
  split: boolean;
  annotations: readonly DiffAnnotation[];
  pointed: DiffAnchor | null;
  asked: { here?: ReactNode } | null;
  viewed: FileViewed | undefined;
  onViewed: DiffViewProps["onToggleViewed"];
  newToYou: boolean;
  nav: ReactNode;
  actions: DiffViewProps["fileActions"];
}) {
  const { path } = given;
  const { file, busy, failed, load } = useWholeFile(given, loadFile);
  const nothing = withoutLines(file);
  const closed = nothing ?? (closedText(file) ? { text: closedText(file)!, loads: true } : null);
  const show = async () => {
    if (!nothing || (await load())) onOpen(path, true);
  };
  return (
    <section ref={useCallback((element: HTMLElement | null) => place(path, element), [place, path])} data-diff-file={path} data-pointed={asked ? "" : undefined} aria-label={path} className={cn("rounded-[10px] border border-line-raised", asked && pointedRing)}>
      <FileHeader
        {...header}
        file={file}
        open={open}
        actions={actions?.(file)}
        onAsk={onAskFile && (() => onAskFile(path))}
        onToggle={() => onOpen(path, !open)}
        onViewed={
          onViewed &&
          ((next) => {
            onViewed(path, next);
            onOpen(path, !next);
          })
        }
      />
      {asked?.here ? <div className="border-t border-line-raised p-3">{asked.here}</div> : null}
      {open && !nothing ? (
        // The corners are the box's own, and the header above can still stay in view.
        <div className="overflow-clip rounded-b-[9px] border-t border-line-raised">
          <FileLines
            file={file}
            split={split}
            colored={!isProse(file.path)}
            eager={eager}
            annotations={annotations}
            pointed={pointed}
            onAsk={onAsk}
            onAddComment={onAddComment}
            loadContext={loadContext}
          />
        </div>
      ) : closed && (open || !isViewed(header.viewed)) ? (
        <FileNote text={closed.text} busy={busy} failed={failed} onShow={closed.loads && (loadFile || !nothing) ? () => void show() : undefined} />
      ) : null}
    </section>
  );
});

function FileHeader({
  file,
  open,
  viewed,
  newToYou,
  nav,
  actions,
  onAsk,
  onToggle,
  onViewed,
}: {
  file: DiffFile;
  open: boolean;
  viewed: FileViewed | undefined;
  newToYou: boolean;
  nav: ReactNode;
  actions: ReactNode;
  onAsk: (() => void) | undefined;
  onToggle: () => void;
  onViewed: ((viewed: boolean) => void) | undefined;
}) {
  const { folder, name } = splitPath(file.path);
  const badge = fileBadge(file);
  const from = file.status === "renamed" || file.status === "copied" ? file.oldPath : null;
  return (
    <div className={cn(askable, "sticky top-0 z-[2] flex min-h-11 items-center gap-2 rounded-[9px] bg-background pr-3 pl-2")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`${open ? "Close" : "Open"} ${file.path}`}
        className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.65} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <FileIcon name={name} className="size-4 shrink-0" />
        {/* The name is what tells one from the other, so the folder gives way first. */}
        <span className="flex min-w-0 items-baseline gap-2" title={from ? `${file.path}, ${from} before` : file.path}>
          <span className="max-w-full shrink-0 truncate text-sm text-foreground">
            <FileName name={name} />
          </span>
          <span className="min-w-0 truncate text-[12px] leading-4 text-muted-foreground">
            <FileName name={from ? `${from} before` : folder.replace(/\/$/, "")} />
          </span>
        </span>
        {newToYou ? <span role="img" aria-label="New to you" title="New to you" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      </button>
      {onAsk ? <AskButton place="line" onAsk={onAsk} className="pointer-coarse:@max-[460px]/diff:hidden" /> : null}
      {actions}
      {badge ? (
        <Tag tone={badge.tone} className="@max-[560px]/diff:hidden">
          {badge.text}
        </Tag>
      ) : null}
      <ChangeTags tags={file.additions + file.deletions > 0 ? changeTags({ changes: { added: file.additions, removed: file.deletions, files: 1 } }) : []} />
      {nav}
      {onViewed ? (
        <label className="flex shrink-0 cursor-default items-center gap-2 pl-1 text-[12px] leading-4 text-muted-foreground" title={viewed?.stale ? "Changed since you viewed it" : "Viewed"}>
          <Checkbox aria-label={`Viewed ${file.path}`} checked={isViewed(viewed)} onCheckedChange={(next) => onViewed(next)} />
          {/* In a narrow place the file's name needs the room. The box says it by itself there. */}
          <span className="@max-[460px]/diff:sr-only">{viewed?.stale ? "Changed since you viewed it" : "Viewed"}</span>
        </label>
      ) : null}
    </div>
  );
}

/** What happened to the file itself: "New file", "Deleted", "Renamed", "Not text", "Lock file", "Made by a tool". */
export function fileBadge(file: Pick<DiffFile, "status" | "oldPath" | "binary" | "generated" | "omitted">): { text: string; tone: TagTone } | null {
  if (file.status === "added") return { text: "New file", tone: "green" };
  if (file.status === "deleted") return { text: "Deleted", tone: "red" };
  if (file.status === "renamed") return { text: "Renamed", tone: "gray" };
  if (file.status === "copied") return { text: "Copied", tone: "gray" };
  if (file.binary) return { text: "Not text", tone: "gray" };
  if (file.omitted === "lock") return { text: "Lock file", tone: "gray" };
  if (file.generated) return { text: "Made by a tool", tone: "gray" };
  return null;
}

/** "1 of 3" with the previous and next arrows. */
function Navigation({ position, total, onPrevious, onNext }: { position: number; total: number; onPrevious: () => void; onNext: () => void }) {
  const arrow = "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-40";
  return (
    <span className="flex shrink-0 items-center gap-0.5" data-slot="diff-navigation">
      <span className="pr-1 text-[12px] leading-4 whitespace-nowrap text-muted-foreground tabular-nums" aria-live="polite">
        {position} of {total}
      </span>
      <button type="button" aria-label="Previous file" aria-keyshortcuts="[" disabled={position <= 1} onClick={onPrevious} className={arrow}>
        <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.65} aria-hidden className="size-3.5" />
      </button>
      <button type="button" aria-label="Next file" aria-keyshortcuts="]" disabled={position >= total} onClick={onNext} className={arrow}>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.65} aria-hidden className="size-3.5" />
      </button>
    </span>
  );
}
