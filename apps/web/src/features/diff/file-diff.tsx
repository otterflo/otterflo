import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DiffAnchor, DiffFile } from "@otterflo/diff";
import { ArrowDown01Icon, ArrowUpDownIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { CONTEXT_STEP, count, gapOfAnchor, hiddenCount, nextLoad, shortView, unifiedRows, withoutLines, type LoadedLines, type Row } from "./model";
import { AnnotationBlock, DiffRows, type DiffAnnotation } from "./rows";
import type { DiffLayout } from "./use-diff-layout";

const NONE: readonly DiffAnnotation[] = [];

/** Lines of one side of a file, 1-based and inclusive, from the version the change ends at. */
export type LoadContext = (file: DiffFile, side: "LEFT" | "RIGHT", from: number, to: number) => Promise<string[]>;

export interface FileDiffProps {
  file: DiffFile;
  /** One under the other when left out. */
  layout?: DiffLayout;
  /** Only this many at first, from the first change that says something, with "47 more lines" under them. */
  lines?: number;
  /** The words of its language in color. */
  colored?: boolean;
  /** What people wrote on its lines, each under its line. */
  annotations?: readonly DiffAnnotation[];
  /** The lines the message box is about: a ring round them. */
  pointed?: DiffAnchor | null;
  /** "Ask about line 14", on the line the pointer is on. Drawn over several it takes them all. */
  onAsk?: (anchor: DiffAnchor) => void;
  /** The same for a comment. */
  onAddComment?: (anchor: DiffAnchor) => void;
  /** Reads the lines between two places. Without it they only say how many there are. */
  loadContext?: LoadContext;
  /** Reads a file that came without its lines: "Show it". */
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  className?: string;
}

/**
 * What changed in one file, in a box of its own: under an `OpenRow` on a change's page, in a version's
 * entry in History. It never scrolls up and down by itself, the page does, however long the file is.
 * Several files one after the other, with their names over them, are `DiffView`.
 */
export function FileDiff({ file: given, layout = "unified", lines, colored = false, annotations = NONE, pointed = null, onAsk, onAddComment, loadContext, loadFile, className }: FileDiffProps) {
  const { file, busy, failed, load } = useWholeFile(given, loadFile);
  const [whole, setWhole] = useState(false);
  const nothing = withoutLines(file);
  return (
    <div data-slot="file-diff" className={cn("overflow-clip rounded-[10px] border border-line-raised bg-background", className)}>
      {nothing ? (
        <FileNote text={nothing.text} busy={busy} failed={failed} onShow={nothing.loads && loadFile ? () => void load() : undefined} />
      ) : (
        <FileLines
          file={file}
          split={layout === "split"}
          colored={colored}
          eager
          lines={whole ? undefined : lines}
          onWhole={() => setWhole(true)}
          annotations={annotations}
          pointed={pointed}
          onAsk={onAsk}
          onAddComment={onAddComment}
          loadContext={loadContext}
        />
      )}
    </div>
  );
}

/** One quiet line where a file's lines would be. */
export function FileNote({ text, busy = false, failed = false, onShow }: { text: string; busy?: boolean; failed?: boolean; onShow?: () => void }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-2.5 px-4 py-2 text-[12px] leading-4 text-muted-foreground">
      <span className="min-w-0">{text}</span>
      {onShow ? (
        <button type="button" onClick={onShow} disabled={busy} className="rounded-xs text-link outline-none hover:underline focus-visible:underline disabled:opacity-60">
          {busy ? "Loading" : failed ? "Try again" : "Show it"}
        </button>
      ) : null}
      {failed ? <span role="alert">It didn't load.</span> : null}
    </div>
  );
}

/** A file, and the whole of it once it was asked for. */
export function useWholeFile(given: DiffFile, loadFile: FileDiffProps["loadFile"]) {
  const [whole, setWhole] = useState<{ of: DiffFile; file: DiffFile } | null>(null);
  const [state, setState] = useState<"busy" | "failed" | null>(null);
  const load = async (): Promise<boolean> => {
    if (!loadFile || state === "busy") return false;
    setState("busy");
    try {
      setWhole({ of: given, file: await loadFile(given) });
      setState(null);
      return true;
    } catch {
      setState("failed");
      return false;
    }
  };
  // A newer version of the change brings a newer file.
  return { file: whole?.of === given ? whole.file : given, busy: state === "busy", failed: state === "failed", load };
}

// --- a file's lines ------------------------------------------------------------------------------

type Gap = Extract<Row, { kind: "gap" }>;

/** The lines of a file, with what was read between them. The box around it is the caller's. */
export function FileLines({
  file,
  split,
  colored,
  eager,
  lines,
  onWhole,
  annotations,
  pointed,
  onAsk,
  onAddComment,
  loadContext,
}: Pick<FileDiffProps, "lines" | "onAsk" | "onAddComment" | "loadContext"> & {
  file: DiffFile;
  split: boolean;
  colored: boolean;
  eager: boolean;
  annotations: readonly DiffAnnotation[];
  pointed: DiffAnchor | null;
  /** "47 more lines" was pressed. */
  onWhole?: () => void;
}) {
  const { loaded, end, busy, failed, load } = useLinesBetween(file, annotations, loadContext);
  const rows = useMemo(() => unifiedRows(file, loaded, { lastLine: end }), [file, loaded, end]);
  const outdated = annotations.filter((annotation) => annotation.outdated);
  const here = useMemo(() => annotations.filter((annotation) => !annotation.outdated), [annotations]);
  const part = useMemo(() => (lines === undefined ? null : shortView(rows, lines)), [rows, lines]);
  const shown = useMemo(() => (part && part.left > 0 ? rows.slice(part.from, part.to) : rows), [rows, part]);
  // In a part of the file, what stands on its other lines waits until the rest shows.
  const inPart = part && part.left > 0 ? here.filter(({ anchor }) => shown.some((row) => row.kind === "line" && (anchor.side === "RIGHT" ? row.line.newLine : row.line.oldLine) === anchor.line)) : here;

  const top = shown[0]?.kind === "gap" ? shown[0] : null;
  const gap = useCallback(
    (row: Gap) => <GapBar row={row} first={row === top} busy={Boolean(busy[gapKey(row)])} failed={Boolean(failed[gapKey(row)])} onLoad={loadContext ? () => load(row) : undefined} />,
    [busy, failed, load, loadContext, top],
  );
  // A little room between the box's edge and the first and the last line.
  const last = shown.at(-1);

  return (
    <>
      {outdated.length > 0 ? (
        <div className="@container">
          <p className="flex min-h-7 items-center bg-muted px-4 text-[12px] leading-4 text-muted-foreground">On lines that changed since</p>
          {outdated.map((annotation) => (
            <AnnotationBlock key={annotation.id} annotation={annotation} />
          ))}
        </div>
      ) : null}
      <div className={cn(!top && "pt-1.5", last?.kind === "line" && !(part && part.left > 0) && "pb-1.5")}>
        <DiffRows path={file.path} rows={shown} split={split} colored={colored} eager={eager} annotations={inPart} pointed={pointed} onAsk={onAsk} onAddComment={onAddComment} gap={gap} />
      </div>
      {part && part.left > 0 ? (
        <button
          type="button"
          onClick={onWhole}
          className="flex h-8 w-full items-center gap-2 border-t border-line-raised bg-muted pr-3 pl-[18px] text-left text-[12px] leading-[18px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
        >
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.65} aria-hidden className="size-3 shrink-0" />
          {count(part.left)} more {part.left === 1 ? "line" : "lines"}
        </button>
      ) : null}
    </>
  );
}

const gapKey = (row: Gap) => `${row.gap.key}:${row.from}`;

/** Lines nobody changed, between two places that did: how many, a press shows them, and what comes after them. */
function GapBar({ row, first, busy, failed, onLoad }: { row: Gap; first: boolean; busy: boolean; failed: boolean; onLoad?: () => void }): ReactNode {
  const hidden = hiddenCount(row);
  // Its numbers are beside the lines already. What is left is the function the next lines are in.
  const where = row.header?.replace(/^@@.*?@@ ?/, "");
  const some = hidden === Infinity ? "More lines" : `${count(hidden)} ${hidden === 1 ? "line" : "lines"}`;
  const inside = (
    <>
      <HugeiconsIcon icon={ArrowUpDownIcon} strokeWidth={1.65} aria-hidden className="size-3 shrink-0" />
      <span className="shrink-0 font-sans">{busy ? "Loading" : failed ? "They didn't load. Try again" : onLoad ? (hidden === Infinity ? "Show more lines" : `Show ${some}`) : `${some} not shown`}</span>
      {where ? <span className="min-w-0 truncate whitespace-pre">{where}</span> : null}
    </>
  );
  // It stays in view while the code moves sideways, as wide as what shows of it.
  const look = cn("sticky left-0 flex h-8 w-[100cqw] shrink-0 items-center gap-2 border-b border-line-raised bg-muted pr-3 pl-[18px] text-left text-[12px] leading-[18px] text-muted-foreground", !first && "border-t");
  return onLoad ? (
    <button type="button" data-diff-row="gap" onClick={onLoad} disabled={busy} className={cn(look, "outline-none hover:text-foreground focus-visible:text-foreground")}>
      {inside}
    </button>
  ) : (
    <div data-diff-row="gap" className={look}>
      {inside}
    </div>
  );
}

/** What was read between the changed places of a file, and reading more. */
function useLinesBetween(file: DiffFile, annotations: readonly DiffAnnotation[], loadContext: LoadContext | undefined) {
  const [read, setRead] = useState<{ of: DiffFile; loaded: LoadedLines; end: number | null }>({ of: file, loaded: [], end: null });
  const [busy, setBusy] = useState<Readonly<Record<string, boolean>>>({});
  const [failed, setFailed] = useState<Readonly<Record<string, boolean>>>({});
  // Lines of an older version of the change don't fit into a newer one.
  const { loaded, end } = read.of === file ? read : EMPTY;

  const latest = useRef({ file, loadContext });
  latest.current = { file, loadContext };
  const lines = useCallback(async (from: number, to: number, key: string) => {
    const now = latest.current;
    if (!now.loadContext) return;
    const last = to === Infinity ? from + CONTEXT_STEP - 1 : to;
    setBusy((previous) => ({ ...previous, [key]: true }));
    setFailed((previous) => ({ ...previous, [key]: false }));
    try {
      const text = await now.loadContext(now.file, "RIGHT", from, last);
      if (latest.current.file !== now.file) return;
      // After the last change, a short answer is the end of the file.
      const ends = to === Infinity && text.length < last - from + 1;
      setRead((previous) => {
        const before = previous.of === now.file ? previous : { ...EMPTY, of: now.file };
        return { of: now.file, loaded: [...before.loaded, { from, lines: text }], end: ends ? from + text.length - 1 : before.end };
      });
    } catch {
      setFailed((previous) => ({ ...previous, [key]: true }));
    } finally {
      setBusy((previous) => ({ ...previous, [key]: false }));
    }
  }, []);
  const load = useCallback((row: Gap) => {
    const range = nextLoad(row);
    void lines(range.from, range.to, gapKey(row));
  }, [lines]);

  // What someone wrote on a line that is hidden brings that line, and three around it.
  const asked = useRef(new Set<string>());
  const can = Boolean(loadContext);
  useEffect(() => {
    if (!can) return;
    for (const annotation of annotations) {
      const key = `${file.newSha ?? ""}:${annotation.id}`;
      if (annotation.outdated || asked.current.has(key)) continue;
      const gap = gapOfAnchor(file, annotation.anchor);
      if (!gap) continue;
      asked.current.add(key);
      const line = annotation.anchor.side === "RIGHT" ? annotation.anchor.line : annotation.anchor.line - gap.delta;
      const from = Math.max(gap.from, line - 3);
      void lines(from, gap.to === Infinity ? line + 3 : Math.min(gap.to, line + 3), `${gap.key}:${gap.from}`);
    }
  }, [annotations, file, can, lines]);

  return { loaded, end, busy, failed, load };
}

const EMPTY: { loaded: LoadedLines; end: number | null } = { loaded: [], end: null };
