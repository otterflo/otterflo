import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { useLayoutEffect, useState, type RefObject } from "react";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { changedKey } from "./changed-blocks";

/*
 * The bar beside what changed last in a page: one for each changed block, in the left margin and as
 * high as the block, however deep in a list it is. The page marks the blocks (./changed-blocks.ts)
 * and these stand where the marks are.
 */

/** From the text to the bar. */
const GAP = 20;
/** The part of the margin around the bar that shows its words when it is pointed at. */
const REACH = 11;
const WIDTH = 3;
/** Blocks of one change that are nearer than this have one bar: the lines of a list, the rows of a table. */
const NEAR = 8;

export interface Bar {
  top: number;
  height: number;
}

/** One bar for each changed block, from the top of the page. */
export function barsOf(blocks: ReadonlyArray<{ hunk: number; top: number; bottom: number }>): Bar[] {
  const bars: Array<{ hunk: number; top: number; bottom: number }> = [];
  for (const block of [...blocks].sort((a, b) => a.top - b.top)) {
    const last = bars[bars.length - 1];
    if (last && last.hunk === block.hunk && block.top - last.bottom < NEAR) last.bottom = Math.max(last.bottom, block.bottom);
    else bars.push({ ...block });
  }
  return bars.map(({ top, bottom }) => ({ top: Math.round(top), height: Math.round(bottom) - Math.round(top) }));
}

/** Blocks with a box of their own. The bar is as high as the box, and beside anything else as high as its text. */
const BOXED = "tr, .tableWrapper, .page-code, .page-callout";

const px = (value: string) => Number.parseFloat(value) || 0;

function readBlocks(surface: HTMLElement): { left: number; bars: Bar[] } {
  const base = surface.getBoundingClientRect();
  const text = surface.querySelector(".page-prose")?.getBoundingClientRect() ?? base;
  const blocks = Array.from(surface.querySelectorAll<HTMLElement>("[data-hunk-index]"), (element) => {
    const { top, bottom } = element.getBoundingClientRect();
    const style = element.matches(BOXED) ? null : getComputedStyle(element);
    return {
      hunk: Number(element.dataset.hunkIndex),
      top: top - base.top + (style ? px(style.paddingTop) + px(style.borderTopWidth) : 0),
      bottom: bottom - base.top - (style ? px(style.paddingBottom) + px(style.borderBottomWidth) : 0),
    };
  });
  return { left: Math.round(text.left - base.left) - GAP - (REACH - WIDTH) / 2, bars: barsOf(blocks) };
}

/** `label` says who changed it and when. `editor` when the page has one: the bars follow what is written. */
export function ChangedBars({ surface, editor = null, label }: { surface: RefObject<HTMLElement | null>; editor?: Editor | null; label: string }) {
  const [{ left, bars }, setView] = useState<{ left: number; bars: Bar[] }>({ left: 0, bars: [] });

  useLayoutEffect(() => {
    const box = surface.current;
    if (!box) return;
    const measure = () => {
      const next = readBlocks(box);
      setView((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    const follow = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged || transaction.getMeta(changedKey)) measure();
    };
    measure();
    editor?.on("transaction", follow);
    // A picture that arrived, a pane that got wider, the page's own font.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      editor?.off("transaction", follow);
      observer.disconnect();
    };
  }, [editor, surface]);

  return (
    <div data-slot="changed-bars" className="pointer-events-none absolute inset-0">
      {bars.map(({ top, height }, index) => (
        <span key={index} title={label} className="pointer-events-auto absolute flex justify-center" style={{ top, left, height, width: REACH }}>
          {/* Said once: they stand after the whole text, not beside their block. */}
          <ChangedBar label={label} aria-hidden={index > 0 || undefined} />
        </span>
      ))}
    </div>
  );
}
