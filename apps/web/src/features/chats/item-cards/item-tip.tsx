import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/*
 * What a mention says when the pointer rests on it (Paper "Tasks · Smart links", L3): the item's
 * title and its facts ("In progress · Alex Morgan · Due Jan 8"), or a file's path. One tip for the
 * whole app, mounted once in the shell (shell/app-frame.tsx) and told by data attributes, so a
 * long answer or page with many mentions sets up none of its own. The words are also the link's
 * description for screen readers (./item-card.tsx).
 */

const DELAY = 400;

/** The attributes the tip reads. A title the link already shows isn't said twice. */
export function tipOf({ title, meta, shown }: { title: string; meta: string; shown: string | null }): Record<string, string> {
  const heading = title === shown ? "" : title;
  return heading || meta ? { "data-item-tip": heading, "data-item-tip-meta": meta } : {};
}

interface Tip {
  target: HTMLElement;
  title: string;
  meta: string;
}

const targetOf = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-item-tip]") : null);

export function ItemTips() {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(timer);
      over = null;
      setTip(null);
    };
    const enter = (event: PointerEvent) => {
      const target = event.pointerType === "touch" ? null : targetOf(event);
      if (target === over) return;
      hide();
      if (!target) return;
      over = target;
      timer = setTimeout(() => {
        if (target.isConnected) setTip({ target, title: target.dataset.itemTip ?? "", meta: target.dataset.itemTipMeta ?? "" });
      }, DELAY);
    };
    // Capture: the page editor keeps some events to itself, and scrolling doesn't bubble.
    const options = { capture: true, passive: true } as const;
    document.addEventListener("pointerover", enter, options);
    for (const type of ["pointerdown", "keydown", "scroll", "wheel"] as const) document.addEventListener(type, hide, options);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("pointerover", enter, options);
      for (const type of ["pointerdown", "keydown", "scroll", "wheel"] as const) document.removeEventListener(type, hide, options);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return tip ? createPortal(<TipCard tip={tip} />, document.body) : null;
}

function TipCard({ tip }: { tip: Tip }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    let gone = false;
    if (!ref.current) return;
    void computePosition(tip.target, ref.current, {
      strategy: "fixed",
      placement: "bottom-start",
      middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    }).then(({ x, y }) => {
      if (!gone) setPlace({ x, y });
    });
    return () => {
      gone = true;
    };
  }, [tip]);
  return (
    <div
      ref={ref}
      aria-hidden
      style={{ left: place?.x ?? 0, top: place?.y ?? 0, visibility: place ? "visible" : "hidden" }}
      className="pointer-events-none fixed z-50 flex w-max max-w-90 flex-col rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs leading-4.5 text-popover-foreground shadow-popover"
    >
      {tip.title ? <span className="text-[13px] font-medium wrap-anywhere">{tip.title}</span> : null}
      {tip.meta ? <span className="text-muted-foreground wrap-anywhere">{tip.meta}</span> : null}
    </div>
  );
}
