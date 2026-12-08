import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState, type Ref, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { timeAgo } from "@/features/tasks/format";
import type { ReviewControls } from "../file-body";
import type { AgentReview } from "../use-review";

/*
 * The Keep / Rewind pill under an agent's change (Paper "File + chat · default"; page.css, "An
 * agent's changes"): it shows while the pointer is on a change (or on the pill), or while the
 * caret is in one. Keep and Rewind act on the agent's changes to the file, as the Keep bar does;
 * the pill only brings them to the text. Its buttons keep the editor's focus, so a click never
 * hides it first.
 */

/** Where the pill goes, under the change, in the page surface's coordinates. */
export interface PillPlace {
  top: number;
  left: number;
}

/** How long the pill stays after the pointer leaves a change, so it can reach the pill. */
const LINGER_MS = 250;

/** The change the pill is for: the one under the pointer, else the one with the caret. */
export function pillChange<T>(hovered: T | null, caret: T | null): T | null {
  return hovered ?? caret;
}

/** The pill's place under a change's box, both in viewport coordinates. */
export function pillPlace(change: Pick<DOMRect, "left" | "bottom">, surface: Pick<DOMRect, "left" | "top">): PillPlace {
  return { top: Math.round(change.bottom - surface.top + 6), left: Math.round(change.left - surface.left) };
}

/** "Otterflo · just now": the agent and when it made its newest change. */
export function pillMeta(review: Pick<AgentReview, "changes">, now: Date = new Date()): string {
  const when = timeAgo(review.changes.versions[0]?.createdAt ?? null, now);
  return when ? `${review.changes.agent.name} · ${when}` : review.changes.agent.name;
}

export function AgentChangePill({
  editor,
  surface,
  review,
  controls,
}: {
  editor: Editor;
  surface: RefObject<HTMLDivElement | null>;
  review: AgentReview;
  controls: ReviewControls;
}) {
  const [place, setPlace] = useState<PillPlace | null>(null);
  const pill = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = surface.current;
    if (!box || editor.isDestroyed) return;
    let hovered: HTMLElement | null = null;
    let caret: HTMLElement | null = null;
    let linger = 0;

    const update = () => {
      const change = pillChange(hovered?.isConnected ? hovered : null, caret?.isConnected ? caret : null);
      setPlace(change ? pillPlace(change.getBoundingClientRect(), box.getBoundingClientRect()) : null);
    };
    const leaveSoon = () => {
      window.clearTimeout(linger);
      linger = window.setTimeout(() => {
        hovered = null;
        update();
      }, LINGER_MS);
    };
    const over = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && pill.current?.contains(target)) {
        window.clearTimeout(linger);
        return;
      }
      const change = target?.closest<HTMLElement>(".page-agent-change") ?? null;
      if (change && box.contains(change)) {
        window.clearTimeout(linger);
        if (hovered !== change) {
          hovered = change;
          update();
        }
        return;
      }
      if (hovered) leaveSoon();
    };
    const caretMoved = () => {
      if (editor.isDestroyed) return;
      let found: HTMLElement | null = null;
      if (editor.isFocused) {
        const at = editor.view.domAtPos(editor.state.selection.from).node;
        const element = at instanceof Element ? at : at.parentElement;
        found = element?.closest<HTMLElement>(".page-agent-change") ?? null;
      }
      if (found !== caret) {
        caret = found;
        update();
      }
    };

    box.addEventListener("mouseover", over);
    box.addEventListener("mouseleave", leaveSoon);
    editor.on("selectionUpdate", caretMoved);
    editor.on("focus", caretMoved);
    editor.on("blur", caretMoved);
    caretMoved();
    return () => {
      window.clearTimeout(linger);
      box.removeEventListener("mouseover", over);
      box.removeEventListener("mouseleave", leaveSoon);
      editor.off("selectionUpdate", caretMoved);
      editor.off("focus", caretMoved);
      editor.off("blur", caretMoved);
      setPlace(null);
    };
  }, [editor, surface, review]);

  if (!place) return null;
  return <KeepRewindPill ref={pill} place={place} meta={pillMeta(review)} controls={controls} />;
}

/** The pill itself: Keep, Rewind, and who changed it when. */
export function KeepRewindPill({
  ref,
  place,
  meta,
  controls,
}: {
  ref?: Ref<HTMLDivElement>;
  /** Absolute, in the page surface; null sits in the flow (the dev gallery). */
  place: PillPlace | null;
  meta: string;
  controls: ReviewControls;
}) {
  const busy = controls.keeping || controls.rewinding;
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Keep or rewind the agent's change"
      data-slot="agent-change-pill"
      className={cn(
        "z-20 flex w-fit items-center gap-1 rounded-[9px] border border-border bg-popover p-[3px] text-popover-foreground shadow-popover",
        place && "absolute",
      )}
      style={place ? { top: place.top, left: place.left } : undefined}
      // The editor keeps its focus (and the caret its change) through a click here.
      onMouseDown={(event) => event.preventDefault()}
    >
      <Button size="sm" onClick={controls.keep} loading={controls.keeping} disabled={busy && !controls.keeping}>
        Keep
      </Button>
      <Button variant="ghost" size="sm" onClick={controls.rewind} loading={controls.rewinding} disabled={busy && !controls.rewinding}>
        Rewind
      </Button>
      <span className="truncate pr-2 pl-1 text-xs text-muted-foreground">{meta}</span>
    </div>
  );
}
