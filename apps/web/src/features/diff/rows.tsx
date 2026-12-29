import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { DiffAnchor, DiffLine } from "@otterflo/diff";
import { AiChat02Icon, HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";
import { moveRovingFocus } from "@otterflo/ui/lib/roving";
import { cn } from "@otterflo/ui/lib/utils";
import { highlight } from "@/features/github/highlight";
import { anchorOf, commentAnchor, count, isProse, lineAt, LONG_LINE, splitRows, type LinePoint, type Row, type SplitRow } from "./model";
import { NearRows } from "./near";

/*
 * The lines of one changed file, one under the other (unified) or old beside new (split): a number, a
 * sign, the code, on a faint green or red. Lines nobody changed between two places wait behind a bar.
 * What someone wrote on a line stands under it. Long files are drawn a piece at a time (./near.tsx).
 */

export interface DiffAnnotation {
  id: string;
  anchor: DiffAnchor;
  /** Its line is gone: shown at the file's top under "On lines that changed since". */
  outdated?: boolean;
  render: () => ReactNode;
}

type Side = "LEFT" | "RIGHT";
type GapRow = Extract<Row, { kind: "gap" }>;
/** What a line can be pressed for: to ask the agent for something there, or to write a comment. */
type Tool = "ask" | "comment";

/** How high a bar between two places is, and what a line has over its text. */
const GAP_HEIGHT = 32;
const LINE_ROOM = 2;

export interface DiffRowsProps {
  path: string;
  rows: readonly Row[];
  split: boolean;
  /** The words of its language in color. */
  colored: boolean;
  /** Drawn at once: a file someone just opened, or the first ones of a long list. */
  eager: boolean;
  annotations: readonly DiffAnnotation[];
  /** The lines someone asks about: a ring round them. */
  pointed: DiffAnchor | null;
  onAsk?: (anchor: DiffAnchor) => void;
  onAddComment?: (anchor: DiffAnchor) => void;
  /** The bar for lines that aren't shown. */
  gap: (row: GapRow) => ReactNode;
}

export function DiffRows({ path, rows, split, colored, eager, annotations, pointed, onAsk, onAddComment, gap }: DiffRowsProps) {
  // A hunk that starts the file, or follows the one before it directly, hides nothing: there is nothing to say between them.
  const lines = useMemo(() => {
    const said = rows.filter((row) => row.kind !== "hunk");
    return split ? splitRows(said) : said;
  }, [rows, split]);
  const placed = useMemo(() => placeAnnotations(lines, annotations), [lines, annotations]);
  const marked = useMemo(() => markedRows(lines, annotations.map((annotation) => annotation.anchor)), [lines, annotations]);
  const asked = useMemo(() => markedRows(lines, pointed ? [pointed] : []), [lines, pointed]);
  const size = useMemo(() => measure(rows), [rows]);
  const first = lines.findIndex((row) => row.kind !== "gap");

  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    // Only beside each other do lines wrap, and how high they get depends on the width.
    if (!split || !box.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => setWidth(Math.round(entries[0]?.contentRect.width ?? 0)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [split]);

  const [drag, setDrag] = useState<{ tool: Tool; start: LinePoint; end: LinePoint } | null>(null);
  const press = useRef<(tool: Tool, anchor: DiffAnchor) => void>(() => undefined);
  press.current = (tool, anchor) => (tool === "ask" ? onAsk : onAddComment)?.(anchor);
  useEffect(() => {
    if (!drag) return;
    const up = () => {
      setDrag(null);
      press.current(drag.tool, commentAnchor(path, drag.start, drag.end));
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, [drag, path]);

  // A finger's first tap shows a line's buttons. One that lands where a hidden button sits does no more than that.
  const missed = useRef(false);

  // The same functions for as long as the file is there, so that a line is only drawn again when it changed.
  const handlers = useMemo<LineHandlers>(
    () => ({
      start: (tool, point) => {
        if (!missed.current) setDrag({ tool, start: point, end: point });
      },
      over: (point) => setDrag((now) => (now ? { ...now, end: point } : now)),
      press: (tool, point) => press.current(tool, { path, side: point.side, line: point.line }),
    }),
    [path],
  );

  const room = (from: number, to: number) => {
    let text = 0;
    let pixels = 0;
    for (const row of lines.slice(from, to)) {
      if (row.kind !== "gap") text += row.kind === "pair" ? wraps(row, width) : 1;
      pixels += row.kind === "gap" ? GAP_HEIGHT : LINE_ROOM;
    }
    return `calc(${text} * var(--code-leading) + ${pixels}px)`;
  };
  const keep = (from: number, to: number) => [...placed.keys()].some((index) => index >= from && index < to);

  const tools = { asks: Boolean(onAsk), comments: Boolean(onAddComment), handlers };
  const draw = (from: number, to: number) =>
    lines.slice(from, to).map((row, at) => {
      const index = from + at;
      const look = { index, first: index === first, colored, marked: marked.has(index), pointed: ringOf(asked, index), dragged: inDrag(drag, index), ...tools };
      return (
        <RowWithAnnotations key={row.key} annotations={placed.get(index)}>
          {row.kind === "gap" ? gap(row) : row.kind === "line" ? <UnifiedLine line={row.line} {...look} /> : row.kind === "pair" ? <SplitLine left={row.left} right={row.right} {...look} /> : null}
        </RowWithAnnotations>
      );
    });

  const pieces = (
    <NearRows count={lines.length} eager={eager} room={room} keep={keep}>
      {draw}
    </NearRows>
  );
  // Beside each other, lines wrap.
  const style = { ...roomFor(size), ...(split ? { minWidth: undefined } : {}) };

  return (
    <div
      ref={box}
      role="group"
      aria-label={`Changes in ${path}`}
      // Its own box sideways only: the page around it is the one that scrolls up and down.
      className={cn("@container [tab-size:4] font-mono text-code", !split && "overflow-x-auto overflow-y-hidden")}
      onPointerDownCapture={(event) => {
        missed.current = event.pointerType === "touch" && !(event.target as HTMLElement).closest("[data-line-tool]");
      }}
      onKeyDown={(event) => {
        const tool = (event.target as HTMLElement).dataset.lineTool;
        if (tool && moveRovingFocus(event.currentTarget, `[data-line-tool=${tool}]`, event)) event.preventDefault();
      }}
    >
      <div className={cn("flex flex-col", !split && "w-max")} style={style}>
        {pieces}
      </div>
    </div>
  );
}

/**
 * A file that isn't compared with anything: its lines and their numbers, with a green edge at `added`
 * ones. What holds it scrolls, in its own box or with the page.
 */
export function PlainLines({ label, path, text, added = NO_LINES }: { label: string; path: string; text: string; /** Line numbers. */ added?: readonly number[] }) {
  const lines = useMemo(() => text.replace(/\r?\n$/, "").split(/\r?\n/), [text]);
  const marked = useMemo(() => new Set(added), [added]);
  const style = useMemo(() => roomFor({ longest: lines.reduce((most, line) => Math.max(most, charsAcross(line)), 0), digits: String(lines.length).length }), [lines]);
  return (
    <div role="group" aria-label={label} className="flex w-max [tab-size:4] flex-col font-mono text-code" style={style}>
      <NearRows count={lines.length} eager room={(from, to) => `calc(${to - from} * (var(--code-leading) + ${LINE_ROOM}px))`} keep={() => false}>
        {(from, to) =>
          lines.slice(from, to).map((line, at) => {
            const number = from + at + 1;
            return (
              <div key={number} className={cn("flex h-[calc(var(--code-leading)+2px)] shrink-0 items-center gap-6 pr-3", marked.has(number) && "shadow-[inset_3px_0_0_var(--success)]")}>
                <span className={cn(NUMBER, TONES.context.number)}>{number}</span>
                <LineText text={line} colored={!isProse(path)} />
              </div>
            );
          })
        }
      </NearRows>
    </div>
  );
}

const NO_LINES: readonly number[] = [];

// --- where things go -----------------------------------------------------------------------------

type Shown = SplitRow | Row;

const sits = (row: Shown, side: Side, line: number) =>
  row.kind === "line"
    ? lineAt(row.line, side, line)
    : row.kind === "pair" && ((side === "LEFT" && row.left !== null && lineAt(row.left, side, line)) || (side === "RIGHT" && row.right !== null && lineAt(row.right, side, line)));

/** Whether a bar still hides a line. */
function hides(row: Shown, side: Side, line: number): boolean {
  if (row.kind !== "gap") return false;
  const number = side === "RIGHT" ? line : line - row.gap.delta;
  return number >= row.from && number <= row.to;
}

/** Where each annotation goes: after the row that holds its line. */
function placeAnnotations(rows: readonly Shown[], annotations: readonly DiffAnnotation[]): Map<number, DiffAnnotation[]> {
  const placed = new Map<number, DiffAnnotation[]>();
  for (const annotation of annotations) {
    const { side, line } = annotation.anchor;
    let index = rows.findIndex((row) => sits(row, side, line));
    // Still hidden (its lines are on their way, or can't be read): after the bar, else at the end.
    if (index < 0) index = rows.findIndex((row) => hides(row, side, line));
    if (index < 0) index = rows.length - 1;
    placed.set(index, [...(placed.get(index) ?? []), annotation]);
  }
  return placed;
}

/** The rows some anchors cover. */
function markedRows(rows: readonly Shown[], anchors: readonly DiffAnchor[]): Set<number> {
  const marked = new Set<number>();
  for (const anchor of anchors) {
    const end = rows.findIndex((row) => sits(row, anchor.side, anchor.line));
    if (end < 0) continue;
    const start = anchor.startLine !== undefined ? rows.findIndex((row) => sits(row, anchor.startSide ?? anchor.side, anchor.startLine!)) : end;
    const [from, to] = start >= 0 && start <= end ? [start, end] : [end, end];
    for (let index = from; index <= to; index++) marked.add(index);
  }
  return marked;
}

type Ring = "" | "one" | "top" | "middle" | "bottom";

/** Which part of the ring round a few lines a row has. */
function ringOf(rows: ReadonlySet<number>, index: number): Ring {
  if (!rows.has(index)) return "";
  const [before, after] = [rows.has(index - 1), rows.has(index + 1)];
  return before ? (after ? "middle" : "bottom") : after ? "top" : "one";
}

/** A shadow, so nothing moves. High contrast takes shadows away, and draws an edge there instead. */
const RINGS: Record<Ring, string> = {
  "": "",
  one: "shadow-[inset_0_0_0_1.5px_var(--primary)] forced-colors:border-2",
  top: "shadow-[inset_1.5px_0_0_var(--primary),inset_-1.5px_0_0_var(--primary),inset_0_1.5px_0_var(--primary)] forced-colors:border-x-2 forced-colors:border-t-2",
  middle: "shadow-[inset_1.5px_0_0_var(--primary),inset_-1.5px_0_0_var(--primary)] forced-colors:border-x-2",
  bottom: "shadow-[inset_1.5px_0_0_var(--primary),inset_-1.5px_0_0_var(--primary),inset_0_-1.5px_0_var(--primary)] forced-colors:border-x-2 forced-colors:border-b-2",
};
/** Beside a line someone wrote about. */
const BAR = "shadow-[inset_2px_0_0_var(--primary)] forced-colors:border-l-2";

function inDrag(drag: { start: LinePoint; end: LinePoint } | null, index: number): boolean {
  if (!drag) return false;
  return index >= Math.min(drag.start.index, drag.end.index) && index <= Math.max(drag.start.index, drag.end.index);
}

/** How many characters wide a line is, with a tab at its start as four. */
const charsAcross = (text: string): number => Math.min(text.length, LONG_LINE) + 3 * (text.startsWith("\t") ? (/^\t+/.exec(text)?.[0].length ?? 0) : 0);

/** The longest line, in characters, and how many digits its numbers have. */
function measure(rows: readonly Row[]): { longest: number; digits: number } {
  let longest = 0;
  let last = 0;
  for (const row of rows) {
    if (row.kind !== "line") continue;
    const { text, oldLine, newLine } = row.line;
    longest = Math.max(longest, charsAcross(text));
    last = Math.max(last, oldLine ?? 0, newLine ?? 0);
  }
  return { longest, digits: String(last).length };
}

/** As wide as its longest line from the start, or the bar under it would change while scrolling. */
const roomFor = ({ longest, digits }: { longest: number; digits: number }) =>
  ({ "--numbers": `${Math.max(36, digits * 7 + 12)}px`, minWidth: `max(100%, calc(var(--numbers) + 24px + ${longest}ch + 12px))` }) as CSSProperties;

/** About how many lines high a pair is in a box this wide, at 0.6 of 12px a character. */
function wraps(row: Extract<SplitRow, { kind: "pair" }>, width: number | null): number {
  if (!width) return 1;
  const across = Math.max(1, Math.floor((width / 2 - 72) / 7.25));
  return Math.max(1, ...[row.left, row.right].map((line) => Math.ceil(Math.min(line?.text.length ?? 0, LONG_LINE) / across)));
}

// --- drawing -------------------------------------------------------------------------------------

function RowWithAnnotations({ annotations, children }: { annotations: DiffAnnotation[] | undefined; children: ReactNode }) {
  if (!annotations?.length) return children;
  return (
    <>
      {children}
      {annotations.map((annotation) => (
        <AnnotationBlock key={annotation.id} annotation={annotation} />
      ))}
    </>
  );
}

/** What someone wrote on a line. As wide as what shows of the code, and it stays there while the code moves sideways. */
export function AnnotationBlock({ annotation }: { annotation: DiffAnnotation }) {
  return (
    <div data-annotation={annotation.id} className="sticky left-0 w-[100cqw] border-y border-line-raised bg-muted px-4 pt-2 pb-2.5 font-sans text-sm leading-5">
      {annotation.render()}
    </div>
  );
}

interface LineHandlers {
  start: (tool: Tool, point: LinePoint) => void;
  over: (point: LinePoint) => void;
  /** From the keyboard: one line. */
  press: (tool: Tool, point: LinePoint) => void;
}

interface LineLook {
  index: number;
  /** The first line of the file: Tab stops there, and the arrow keys go on. */
  first: boolean;
  colored: boolean;
  marked: boolean;
  pointed: Ring;
  dragged: boolean;
  asks: boolean;
  comments: boolean;
  handlers: LineHandlers;
}

const TONES = {
  add: { row: "bg-diff-added", number: "text-tag-green-foreground", sign: "+" },
  del: { row: "bg-diff-removed", number: "text-tag-red-foreground", sign: "\u2212" },
  context: { row: "", number: "text-line-number", sign: "" },
} as const;

/** A line's text, in the colors of its language. */
export function LineText({ text: whole, noNewline = false, colored }: { text: string; noNewline?: boolean; colored: boolean }) {
  const long = whole.length > LONG_LINE;
  const text = long ? whole.slice(0, LONG_LINE) : whole;
  return (
    <code className="whitespace-pre text-foreground">
      {colored && !long ? highlight(text) : text || " "}
      {long ? <span className="pl-2 font-sans text-[12px] text-muted-foreground select-none">and {count(whole.length - LONG_LINE)} more characters</span> : null}
      {noNewline ? <span className="pl-2 font-sans text-[12px] text-muted-foreground select-none">No line end after this</span> : null}
    </code>
  );
}

/**
 * Shows on the line the pointer is on, or that a finger tapped. A press takes one line, and drawn over others
 * it takes them all. A finger can't hit one that doesn't show.
 */
function LineTool({ tool, point, first, handlers, className }: { tool: Tool; point: LinePoint; first: boolean; handlers: LineHandlers; className: string }) {
  const label = tool === "ask" ? `Ask about line ${point.line}` : `Comment on line ${point.line}`;
  return (
    <button
      type="button"
      data-line-tool={tool}
      tabIndex={first ? 0 : -1}
      aria-label={label}
      title={label}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handlers.start(tool, point);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        handlers.press(tool, point);
      }}
      className={cn("z-[1] flex size-[18px] shrink-0 items-center justify-center rounded-[5px] opacity-0 outline-none select-none focus-visible:opacity-100 [.diff-line:hover_&]:opacity-100 pointer-coarse:pointer-events-none pointer-coarse:after:absolute pointer-coarse:after:-inset-2 pointer-coarse:[.diff-line:hover_&]:pointer-events-auto", className)}
    >
      <HugeiconsIcon icon={tool === "ask" ? AiChat02Icon : PlusSignIcon} strokeWidth={tool === "ask" ? 1.5 : 2.5} aria-hidden className="size-3" />
    </button>
  );
}

const ASK = "ml-auto border border-line-raised bg-background text-muted-foreground hover:text-foreground focus-visible:text-foreground";
const COMMENT = "absolute top-px bg-primary text-primary-foreground";

const LINE = "diff-line relative flex shrink-0";
const NUMBER = "w-(--numbers) shrink-0 text-right text-[11px] select-none";
const SIGN = "w-6 shrink-0 text-center font-semibold select-none";

const UnifiedLine = memo(function UnifiedLine({ line, index, first, colored, marked, pointed, dragged, asks, comments, handlers }: LineLook & { line: DiffLine }) {
  const look = TONES[line.kind];
  const point = { ...anchorOf(line), index };
  return (
    <div
      data-diff-row={line.kind}
      data-pointed={pointed ? "" : undefined}
      className={cn(LINE, "h-[calc(var(--code-leading)+2px)] items-center pr-3", look.row, marked && BAR, RINGS[pointed], dragged && "bg-selected")}
      onMouseEnter={asks || comments ? () => handlers.over(point) : undefined}
    >
      <span className={cn(NUMBER, look.number)}>{line.newLine ?? line.oldLine}</span>
      <span className={cn(SIGN, look.number)}>{look.sign}</span>
      <LineText text={line.text} noNewline={line.noNewline} colored={colored} />
      {comments ? <LineTool tool="comment" point={point} first={first} handlers={handlers} className={cn(COMMENT, "left-[calc(var(--numbers)+3px)]")} /> : null}
      {asks ? <LineTool tool="ask" point={point} first={first} handlers={handlers} className={cn(ASK, "sticky right-1 -mr-2")} /> : null}
    </div>
  );
});

const SplitLine = memo(function SplitLine({ left, right, ...look }: LineLook & { left: DiffLine | null; right: DiffLine | null }) {
  return (
    <div data-diff-row="pair" data-pointed={look.pointed ? "" : undefined} className={cn("flex", look.marked && BAR, RINGS[look.pointed])}>
      <SplitHalf line={left} side="LEFT" {...look} />
      <SplitHalf line={right} side="RIGHT" {...look} />
    </div>
  );
});

/** One side of a pair. A line nobody changed faces itself, with each side's own number. */
function SplitHalf({ line, side, index, first, colored, dragged, asks, comments, handlers }: LineLook & { line: DiffLine | null; side: Side }) {
  const edge = side === "RIGHT" && "border-l border-line-raised";
  if (!line) return <div aria-hidden className={cn("min-w-0 flex-1 bg-muted", edge)} />;
  const look = TONES[line.kind];
  const number = (side === "LEFT" ? line.oldLine : line.newLine) ?? 0;
  const point: LinePoint = { side, line: number, index };
  return (
    <div
      data-diff-side={side}
      className={cn(LINE, "min-h-[calc(var(--code-leading)+2px)] min-w-0 flex-1 items-start py-px pr-3", look.row, edge, dragged && "bg-selected")}
      onMouseEnter={asks || comments ? () => handlers.over(point) : undefined}
    >
      <span className={cn(NUMBER, look.number)}>{number}</span>
      <span className={cn(SIGN, look.number)}>{look.sign}</span>
      <span className="min-w-0 flex-1 break-all [&>code]:whitespace-pre-wrap">
        <LineText text={line.text} noNewline={line.noNewline} colored={colored} />
      </span>
      {comments ? <LineTool tool="comment" point={point} first={first} handlers={handlers} className={cn(COMMENT, "left-[calc(var(--numbers)+3px)]")} /> : null}
      {asks ? <LineTool tool="ask" point={point} first={first} handlers={handlers} className={cn(ASK, "absolute top-px right-1")} /> : null}
    </div>
  );
}
