import type { Editor } from "@tiptap/core";
import { useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
import { AgentTile, OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, ArrowUp01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { timeAgo } from "@/features/tasks/format";
import type { ReviewControls } from "../file-body";
import type { AgentReview } from "../use-review";

/*
 * An agent's changes in a page, waiting for Keep or Rewind (First Light, "First Light · References"
 * and "File + chat"; Home · Split views, "01 Chat + Markdown"). Each passage (the nodes of one
 * hunk, agent-review.ts) sits on the tint, 5px around its text and radius 8, drawn behind the
 * text so the column never moves. For the person the agent worked for, the agent's face sits in
 * the left margin and a row under the current passage keeps or rewinds the whole change: Keep,
 * Rewind, who and when, and "1 of 3" with the arrows when there are more. Anyone else sees the
 * tint with a quiet "Suggested by" line inside it, and no buttons.
 *
 * The layer reads the page's marked nodes (`data-hunk-index`) and the node its row goes under
 * (`data-review-row`, `data-review-note`), so it draws the editor and the dev gallery's markup alike.
 */

export interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

/** The tint reaches this far past the text. */
export const TINT_OUTSET = 5;
/** From the passage's last line to the row (Keep, Rewind). page.css makes room for it. */
export const ROW_GAP = 8;
/** From the passage's last line to the "Suggested by" line, inside the tint. */
export const NOTE_GAP = 6;
export const NOTE_HEIGHT = 18;
/** The face's tile: 20px, its right edge 10px from the text. */
const TILE = 20;
const TILE_LEFT = 30;

/** "Otterflo · just now": the agent and when it made its newest change. */
export function changeMeta(review: Pick<AgentReview, "changes">, now: Date = new Date()): string {
  const when = timeAgo(review.changes.versions[0]?.createdAt ?? null, now);
  return when ? `${review.changes.agent.name} · ${when}` : review.changes.agent.name;
}

/** "Suggested by Otterflo", for anyone but the person the agent worked for. */
export function suggestedBy(review: Pick<AgentReview, "changes">): string {
  return `Suggested by ${review.changes.agent.name}`;
}

/** "2 of 3": which passage the row is under. */
export function passageCount(index: number, count: number): string {
  return `${index + 1} of ${count}`;
}

/** The boxes' union. */
export function unionBox(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null;
  return boxes.reduce((all, box) => ({
    top: Math.min(all.top, box.top),
    left: Math.min(all.left, box.left),
    right: Math.max(all.right, box.right),
    bottom: Math.max(all.bottom, box.bottom),
  }));
}

/**
 * A passage's tint around its text. Table rows take the tint inside their cells, edge to edge,
 * since 5px more would spill into the rows around them.
 */
export function tintBox(text: Box, rows: boolean): Box {
  const outset = rows ? 0 : TINT_OUTSET;
  return { top: text.top - outset, left: text.left - outset, right: text.right + outset, bottom: text.bottom + outset };
}

/** The face's tile in the left margin, centered on the passage's first line. */
export function tilePlace(text: Box, lineHeight: number): { top: number; left: number } {
  return { top: Math.round(text.top + (lineHeight - TILE) / 2), left: Math.round(text.left - TILE_LEFT) };
}

/** Table rows' tint follows the table's rounded corners (radius 8 less its 1px border) at its first and last row. */
export function rowCorners(first: boolean, last: boolean): CSSProperties {
  return { borderRadius: `${first ? 7 : 0}px ${first ? 7 : 0}px ${last ? 7 : 0}px ${last ? 7 : 0}px` };
}

interface PassageView {
  hunk: number;
  tint: Box;
  /** Table rows only: { first, last } row of the table. */
  rows: { first: boolean; last: boolean } | null;
  tile: { top: number; left: number };
}

interface LayerView {
  passages: PassageView[];
  /** The reviewer's row, under the current passage. */
  row: { top: number; left: number; hunk: number } | null;
  /** Anyone else's lines, under each passage. */
  notes: Array<{ top: number; left: number; hunk: number }>;
}

const EMPTY: LayerView = { passages: [], row: null, notes: [] };
/** Blocks with a fill of their own: the tint goes around them, not behind them. */
const BOXED = ".page-code, .page-callout, .tableWrapper";

/** A marked node's text, in the surface's coordinates: its content box, a list item's from its list's edge. */
interface TextPart {
  box: Box;
  /** A table row: is it the table's first or last. */
  row: { first: boolean; last: boolean } | null;
  lineHeight: number;
}

function textBox(element: HTMLElement, base: DOMRect): TextPart {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  if (element.tagName === "TR") {
    // Inside the table's border already; inside its scroll too when it's wider than the page.
    const frame = element.closest(".tableWrapper")?.getBoundingClientRect() ?? rect;
    const box = { top: rect.top, left: Math.max(rect.left, frame.left + 1), right: Math.min(rect.right, frame.right - 1), bottom: rect.bottom };
    const row = { first: !element.previousElementSibling, last: !element.nextElementSibling };
    return { box: offset(box, base), row, lineHeight: rect.height };
  }
  const lineHeight = Number.parseFloat(style.lineHeight) || 26;
  if (element.matches(BOXED)) return { box: offset(rect, base), row: null, lineHeight };
  const list = element.tagName === "LI" ? element.parentElement?.getBoundingClientRect() : undefined;
  const box = {
    top: rect.top + px(style.paddingTop) + px(style.borderTopWidth),
    left: list?.left ?? rect.left,
    right: rect.right,
    bottom: rect.bottom - px(style.paddingBottom) - px(style.borderBottomWidth),
  };
  return { box: offset(box, base), row: null, lineHeight };
}

/** Where a row or line goes under its node: past its text, or past a table or a block with a fill. */
function bottomOf(element: HTMLElement, base: DOMRect): number {
  const rect = element.getBoundingClientRect();
  if (element.matches(BOXED) || element.tagName === "TR") return rect.bottom - base.top;
  return rect.bottom - px(getComputedStyle(element).paddingBottom) - base.top;
}

function px(value: string): number {
  return Number.parseFloat(value) || 0;
}

function offset(box: Box | DOMRect, base: DOMRect): Box {
  return { top: box.top - base.top, left: box.left - base.left, right: box.right - base.left, bottom: box.bottom - base.top };
}

/** Reads the page: each passage's tint and tile, and where the row or the lines go. */
function measure(surface: HTMLElement, mine: boolean): LayerView {
  const base = surface.getBoundingClientRect();
  const groups = new Map<number, TextPart[]>();
  for (const element of surface.querySelectorAll<HTMLElement>("[data-hunk-index]")) {
    const hunk = Number(element.dataset.hunkIndex);
    const group = groups.get(hunk) ?? [];
    group.push(textBox(element, base));
    groups.set(hunk, group);
  }
  const passages: PassageView[] = [];
  const texts = new Map<number, Box>();
  for (const [hunk, group] of groups) {
    const text = unionBox(group.map((part) => part.box))!;
    const rows = group.every((part) => part.row) ? { first: group[0]!.row!.first, last: group[group.length - 1]!.row!.last } : null;
    texts.set(hunk, text);
    // A row's tile lines up with the others, at the table's edge rather than inside its border.
    const tile = tilePlace(rows ? { ...text, left: text.left - 1 } : text, group[0]!.lineHeight);
    passages.push({ hunk, rows, tint: tintBox(text, Boolean(rows)), tile });
  }

  let row: LayerView["row"] = null;
  const notes: LayerView["notes"] = [];
  for (const anchor of surface.querySelectorAll<HTMLElement>(mine ? "[data-review-row]" : "[data-review-note]")) {
    const hunk = Number(mine ? anchor.dataset.reviewRow : anchor.dataset.reviewNote);
    const text = texts.get(hunk);
    if (!text) continue;
    const top = Math.round(bottomOf(anchor, base) + (mine ? ROW_GAP : NOTE_GAP));
    const left = Math.round(text.left);
    if (mine) {
      row = { top, left, hunk };
      break;
    }
    notes.push({ top, left, hunk });
    // A line under the passage's own text sits inside its tint (Split views, "01 Chat + Markdown").
    const passage = passages.find((each) => each.hunk === hunk);
    if (passage && !passage.rows && anchor.dataset.hunkIndex === String(hunk)) {
      passage.tint = { ...passage.tint, bottom: top + NOTE_HEIGHT + TINT_OUTSET };
    }
  }
  return { passages, row, notes };
}

export interface ReviewLayerProps {
  /** The page surface: the layer is absolute inside it, under and over the text. */
  surface: RefObject<HTMLElement | null>;
  /** The editor, when there is one: the layer measures again after its transactions. */
  editor?: Editor | null;
  review: Pick<AgentReview, "changes" | "mine">;
  /** Keep and Rewind (the reviewer's). */
  controls?: ReviewControls;
  /** The passage the row is under, and how many there are. */
  current: number;
  count: number;
  onStep?: (direction: 1 | -1) => void;
  /** The page can be edited: the block handle takes the margin while a passage is hovered. */
  editable?: boolean;
}

export function ReviewLayer({ surface, editor = null, review, controls, current, count, onStep, editable = false }: ReviewLayerProps) {
  const [view, setView] = useState<LayerView>(EMPTY);
  const [tick, setTick] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const mine = review.mine;

  // Measure again after the editor changes, the page resizes or the fonts arrive.
  useEffect(() => {
    const box = surface.current;
    if (!box) return;
    let live = true;
    const bump = () => live && setTick((count) => count + 1);
    editor?.on("transaction", bump);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(bump) : null;
    observer?.observe(box);
    void document.fonts?.ready.then(bump);
    return () => {
      live = false;
      editor?.off("transaction", bump);
      observer?.disconnect();
    };
  }, [editor, surface]);

  useLayoutEffect(() => {
    const box = surface.current;
    if (!box) return;
    const next = measure(box, mine);
    setView((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [surface, mine, current, count, tick]);

  // The block handle's ⋮⋮ sits where the face does: the face steps aside while its passage is hovered.
  useEffect(() => {
    const box = surface.current;
    if (!box || !editable || !mine) return;
    const over = (event: MouseEvent) => {
      const change = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-hunk-index]") : null;
      setHovered(change && box.contains(change) ? Number(change.dataset.hunkIndex) : null);
    };
    const leave = () => setHovered(null);
    box.addEventListener("mouseover", over);
    box.addEventListener("mouseleave", leave);
    return () => {
      box.removeEventListener("mouseover", over);
      box.removeEventListener("mouseleave", leave);
    };
  }, [surface, editable, mine]);

  return (
    <>
      <div aria-hidden data-slot="review-tints" className="pointer-events-none absolute inset-0 z-0">
        {view.passages.map((passage) => (
          <div
            key={passage.hunk}
            className={cn("absolute bg-agent-tint", !passage.rows && "rounded-md")}
            style={{ ...boxStyle(passage.tint), ...(passage.rows ? rowCorners(passage.rows.first, passage.rows.last) : {}) }}
          />
        ))}
        {mine
          ? view.passages.map((passage) =>
              passage.hunk === hovered ? null : (
                <AgentTile key={passage.hunk} size="sm" className="absolute" style={{ top: passage.tile.top, left: passage.tile.left }} />
              ),
            )
          : null}
      </div>
      <div data-slot="review-notes" className="pointer-events-none absolute inset-0 z-20">
        {mine && view.row && controls ? (
          <ChangeRow
            // A new place, a new row: it fades in where it lands.
            key={view.row.hunk}
            className="pointer-events-auto absolute motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150"
            style={{ top: view.row.top, left: view.row.left }}
            review={review}
            controls={controls}
            current={current}
            count={count}
            onStep={onStep}
          />
        ) : null}
        {!mine
          ? view.notes.map((note) => (
              <SuggestedLine key={note.hunk} className="absolute" style={{ top: note.top, left: note.left }} label={suggestedBy(review)} />
            ))
          : null}
      </div>
    </>
  );
}

function boxStyle(box: Box): CSSProperties {
  return { top: box.top, left: box.left, width: box.right - box.left, height: box.bottom - box.top };
}

/**
 * The reviewer's row (First Light · References, "Review"): Keep (filled), Rewind, the agent and
 * when, then "1 of 3" with the arrows when there are more passages, then Keep all when the same
 * agent's changes wait in other files. Keep is ⌘↵ and Rewind ⌘⌫ inside the editor's
 * ShortcutScope. Clicks keep the editor's focus.
 */
export function ChangeRow({
  review,
  controls,
  current = 0,
  count = 1,
  onStep,
  className,
  style,
}: {
  review: Pick<AgentReview, "changes">;
  controls: ReviewControls;
  current?: number;
  count?: number;
  onStep?: (direction: 1 | -1) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const busy = controls.keeping || controls.rewinding;
  // Read again each half minute, so "just now" turns into "1 min ago".
  const now = useNow(30_000);
  return (
    <div
      role="toolbar"
      aria-label="Keep or rewind the agent's changes"
      data-slot="change-row"
      className={cn("flex w-fit max-w-full flex-wrap items-center gap-1 p-1", className)}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Button
        size="sm"
        shortcut="mod+enter"
        className="h-6.5 rounded-full px-2.5 font-semibold"
        onClick={controls.keep}
        loading={controls.keeping}
        disabled={busy && !controls.keeping}
      >
        Keep
      </Button>
      <Button
        variant="ghost"
        size="sm"
        shortcut="mod+backspace"
        className="h-6.5 px-2.5"
        onClick={controls.rewind}
        loading={controls.rewinding}
        disabled={busy && !controls.rewinding}
      >
        Rewind
      </Button>
      <span className="truncate pr-2 pl-1 text-xs text-muted-foreground">{changeMeta(review, new Date(now))}</span>
      {count > 1 && onStep ? (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Previous change" onClick={() => onStep(-1)} />}>
              <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Previous change</TooltipContent>
          </Tooltip>
          <span className="px-0.5 text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {passageCount(current, count)}
          </span>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Next change" onClick={() => onStep(1)} />}>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Next change</TooltipContent>
          </Tooltip>
        </>
      ) : null}
      {controls.extra ? (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          {controls.extra}
        </>
      ) : null}
    </div>
  );
}

/** Anyone else's line under a passage (Split views, "01 Chat + Markdown"): the face and "Suggested by Otterflo". */
export function SuggestedLine({ label, className, style }: { label: string; className?: string; style?: CSSProperties }) {
  return (
    <div data-slot="suggested-line" className={cn("flex h-4.5 items-center gap-1.5 text-xs font-medium text-muted-foreground", className)} style={style}>
      <OtterAgentIcon size={18} className="text-tint-foreground" />
      {label}
    </div>
  );
}
