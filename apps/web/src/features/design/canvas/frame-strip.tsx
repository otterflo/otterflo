import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { openRowMenu } from "@/features/side-panel/row-menu";
import { ArtboardFrame } from "../present/artboard-frame";
import { useNear } from "../use-near";
import type { CanvasArtboardView } from "./canvas";
import type { CanvasController } from "./canvas-controller";
import { CanvasMenuItems, type CanvasAction } from "./canvas-menu";
import { framesInView } from "./frames-in-view";
import type { Viewport } from "./geometry";
import { giveKeyboardBack } from "./keyboard";
import { GROUND, grounds, SMALL_GAP, SMALL_HEIGHT, smallSize } from "./strip-layout";
import { usePaced } from "./use-paced";

/*
 * Every artboard of a design, small, over the bottom of its canvas, with Share at the end. Those in view
 * lie on one gray ground. A click goes to an artboard and picks nothing, and so do the arrows, which go
 * along the strip. A right click or an artboard's ··· has what can be done with it.
 */

/** What the strip covers of the canvas, from its bottom edge up: with small artboards, and with Share alone. */
export const STRIP_ROOM = { frames: 136, share: 74 };

/** While an agent draws, a small artboard is drawn again at most this often. */
const REDRAW_MS = 1_000;
/** How far outside the strip's own edges a small artboard is drawn already. */
const AHEAD = 200;

export interface StripFrame {
  id: string;
  name: string;
  /** What the canvas draws: sanitized, with its pictures and live values. */
  html: string;
  width: number;
  height: number;
}

interface SmallFramesProps {
  frames: readonly StripFrame[];
  css: string;
  /** The artboards in view on the canvas. */
  inView: ReadonlySet<string>;
  canEdit: boolean;
  /** What asking about one is called in its menu. */
  ask: string;
  onGo: (id: string) => void;
  onAction: (action: CanvasAction, id: string) => void;
}

/** The strip by itself. With one artboard there is nothing to go to: then it is Share alone. */
export function FrameStrip({ share, ...props }: SmallFramesProps & { /** The Share button. */ share: ReactNode }) {
  const many = props.frames.length > 1;
  return (
    <div
      data-slot="frame-strip"
      className={cn("pointer-events-auto flex max-w-full items-center gap-3.5 rounded-[18px] border border-line-raised bg-card py-2.5", many ? "pr-3.5 pl-2.5" : "px-2.5")}
    >
      {many ? <SmallFrames {...props} /> : null}
      {share}
    </div>
  );
}

/** The strip under a canvas: what the canvas draws, at the size it drew it, and which of it is in view there. */
export function CanvasStrip({
  controller,
  artboards,
  view,
  bottom,
  only,
  ...props
}: {
  controller: CanvasController;
  artboards: readonly CanvasArtboardView[];
  view: Viewport;
  /** How much of the canvas the strip covers, from its bottom edge up. */
  bottom: number;
  /** Not the canvas shows but this artboard's HTML. */
  only: string | null;
} & Omit<ComponentProps<typeof FrameStrip>, "frames" | "inView">) {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // The canvas draws after this, and its size can change without a new view.
  useEffect(() => controller.onRendered(redraw), [controller]);
  useEffect(() => {
    if (!controller.viewport || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(redraw);
    observer.observe(controller.viewport);
    return () => observer.disconnect();
  }, [controller, only]);

  const rects = artboards.map((artboard) => controller.rectOf(artboard));
  const sizesKey = rects.map((rect) => `${rect.width}x${rect.height}`).join();
  const frames = useMemo(
    () => artboards.map(({ id, tree, shown }, index) => ({ id, name: tree.name ?? "Artboard", html: shown, width: rects[index]!.width, height: rects[index]!.height })),
    [artboards, sizesKey],
  );

  const { width, height } = controller.viewportSize();
  const shown = only
    ? [only]
    : framesInView(
        artboards.map(({ id }, index) => ({ id, rect: rects[index]! })),
        view,
        { width, height: height - bottom },
      );
  const shownKey = shown.join();
  const inView = useMemo(() => new Set(shown), [shownKey]);
  return <FrameStrip {...props} frames={frames} inView={inView} />;
}

const SmallFrames = memo(function SmallFrames({ frames, css, inView, canEdit, ask, onGo, onAction }: SmallFramesProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sizes = frames.map(smallSize);
  const shown = frames.map((frame) => inView.has(frame.id));
  const under = grounds(sizes.map((size) => size.width), shown);

  // The first in view, and as many more as fit, are in the strip's own view too.
  const first = under[0];
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !first || element.scrollWidth <= element.clientWidth) return;
    const { scrollLeft, clientWidth } = element;
    const left = first.left < scrollLeft || first.width > clientWidth ? first.left : first.left + first.width > scrollLeft + clientWidth ? first.left + first.width - clientWidth : scrollLeft;
    if (left !== scrollLeft) element.scrollTo({ left, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [first?.left, first?.width]);

  // One stop for Tab: the artboard the keyboard was on last, else the first in view.
  const [stop, setStop] = useState<string | null>(null);
  const at = frames.some((frame) => frame.id === stop) ? stop : (frames.find((frame) => inView.has(frame.id)) ?? frames[0]!).id;
  const go = (id: string, element: HTMLElement | null) => {
    setStop(id);
    element?.focus({ preventScroll: true });
    onGo(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // What is picked on the canvas can be far away by now: a press here never takes it away or copies it.
    if (event.key === "Delete" || event.key === "Backspace" || (event.key.toLowerCase() === "d" && (event.metaKey || event.ctrlKey))) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const index = frames.findIndex((frame) => frame.id === (event.target as Element).closest<HTMLElement>("[data-frame]")?.dataset.frame);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: frames.length - 1 }[event.key];
    if (index < 0 || next === undefined || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const target = frames[Math.max(0, Math.min(frames.length - 1, next))]!;
    go(target.id, event.currentTarget.querySelector<HTMLElement>(`[data-frame="${CSS.escape(target.id)}"] > button`));
  };

  return (
    <FramesMenu frames={frames} canEdit={canEdit} ask={ask} onAction={onAction}>
      {(note, openId) => (
        <div ref={scroller} {...note} className="min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
          <ul aria-label="Artboards" onKeyDown={onKeyDown} className="relative flex w-max" style={{ gap: SMALL_GAP, padding: GROUND }}>
            {under.map(({ left, width }, index) => (
              <span
                key={index}
                aria-hidden
                className="absolute inset-y-0 rounded-[10px] bg-secondary-hover transition-[left,width] duration-200 ease-out motion-reduce:transition-none"
                style={{ left, width }}
              />
            ))}
            {frames.map((frame, index) => (
              <SmallFrame
                key={frame.id}
                frame={frame}
                number={index + 1}
                css={css}
                isInView={shown[index]!}
                isStop={frame.id === at}
                hasMenu={openId === frame.id}
                onGo={go}
              />
            ))}
          </ul>
        </div>
      )}
    </FramesMenu>
  );
});

const SmallFrame = memo(function SmallFrame({
  frame,
  number,
  css,
  isInView,
  isStop,
  hasMenu,
  onGo,
}: {
  frame: StripFrame;
  number: number;
  css: string;
  isInView: boolean;
  isStop: boolean;
  hasMenu: boolean;
  onGo: (id: string, element: HTMLElement) => void;
}) {
  const [near, isNear] = useNear(AHEAD);
  const html = usePaced(frame.html, REDRAW_MS);
  const { scale, width, height } = smallSize(frame);
  return (
    <li ref={near} data-frame={frame.id} className="group/small relative flex shrink-0 items-center" style={{ width, height: SMALL_HEIGHT }}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              tabIndex={isStop ? 0 : -1}
              aria-label={`${number}, ${frame.name}`}
              aria-current={isInView || undefined}
              onClick={(event) => onGo(frame.id, event.currentTarget)}
              className="relative flex w-full overflow-hidden rounded-[3px] outline-none"
              style={{ height }}
            />
          }
        >
          {isNear ? (
            <span inert className="flex">
              <ArtboardFrame html={html} css={css} width={frame.width} height={frame.height} scale={scale} label="" />
            </span>
          ) : null}
          {/* Its edge, whatever its colors, and that the pointer or the keyboard is on it. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit] border border-foreground/9 group-hover/small:border-border-focus group-has-[>button:focus-visible]/small:border-2 group-has-[>button:focus-visible]/small:border-border-focus"
          />
        </TooltipTrigger>
        <TooltipContent>{frame.name}</TooltipContent>
      </Tooltip>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`More for ${frame.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={hasMenu}
        onClick={(event) => openRowMenu(event.currentTarget)}
        className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-[5px] border border-line-raised bg-card text-muted-foreground opacity-0 outline-none group-hover/small:opacity-100 hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground aria-expanded:opacity-100 pointer-coarse:hidden"
      >
        <IconSlot icon={MoreHorizontalIcon} size={14} />
      </button>
    </li>
  );
});

/** What opens with a right click on a small artboard, with a long press, with the menu key and from its ···. */
function FramesMenu({
  frames,
  canEdit,
  ask,
  onAction,
  children,
}: {
  frames: readonly StripFrame[];
  canEdit: boolean;
  ask: string;
  onAction: (action: CanvasAction, id: string) => void;
  /** Draws the artboards. Gets what the element around them listens to, and the one whose menu is open. */
  children: (note: { onPointerDownCapture: (event: SyntheticEvent) => void; onContextMenuCapture: (event: SyntheticEvent) => void }, openId: string | null) => ReactNode;
}) {
  const under = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; open: boolean } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Closed by a choice, the menu leaves the keyboard to what comes of it. A name to type and Export's box
  // take it themselves. After the other two the canvas has it: a copy is picked there, and a deleted
  // artboard has no place here to go back to.
  const chose = useRef<CanvasAction | null>(null);
  const onClosed = () => {
    if (chose.current === "duplicate" || chose.current === "delete") giveKeyboardBack(strip.current?.parentElement);
  };
  const note = ({ target }: SyntheticEvent) => {
    under.current = (target as Element).closest<HTMLElement>("[data-frame]")?.dataset.frame ?? null;
  };
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) chose.current = null;
        const id = open ? under.current : menu?.id;
        setMenu(id ? { id, open } : null);
      }}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
    >
      <ContextMenuTrigger
        ref={strip}
        render={<div className="flex min-w-0" />}
        onContextMenu={(event: MouseEvent & { preventBaseUIHandler?: () => void }) => {
          if (!under.current) event.preventBaseUIHandler?.();
        }}
      >
        {children({ onPointerDownCapture: note, onContextMenuCapture: note }, menu?.open ? menu.id : null)}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44" finalFocus={() => !chose.current}>
        {menu && frames.some((frame) => frame.id === menu.id) ? (
          <CanvasMenuItems
            on="small"
            canEdit={canEdit}
            ask={ask}
            onAction={(action) => {
              chose.current = action;
              onAction(action, menu.id);
            }}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
