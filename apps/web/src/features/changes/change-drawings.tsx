import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { withAssetUrls } from "@/features/design/canvas/artboard-html";
import { ArtboardFrame } from "@/features/design/present/artboard-frame";
import { useObjectUrl } from "@/features/files/content";
import { cutOf, joined, type Measured, type Rect, type SharedCut, type Side } from "./board-cut";
import type { Board } from "./read-change";

/* The halves of a picture that is drawn: an image, or the part of an artboard where something changed. */

/** An `<img>` never runs scripts, whatever the file holds. One that can't be drawn leaves its half empty. */
export function ImageHalf({ blob }: { blob: Blob }) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState<string | null>(null);
  return url && url !== failed ? <img src={url} alt="" draggable={false} onError={() => setFailed(url)} /> : null;
}

/** Nothing to see, in place of an image that isn't there: the address in an artboard's file would ask the app itself for it. */
const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** The artboard's own file with addresses its images can be shown by. Null until those are made. */
function useShownHtml(html: string, images: ReadonlyMap<string, Blob>): string | null {
  const [urls, setUrls] = useState<ReadonlyMap<string, string> | null>(null);
  useLayoutEffect(() => {
    const made = new Map([...images].map(([name, blob]) => [name, URL.createObjectURL(blob)] as const));
    setUrls(made);
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
    };
  }, [images]);
  return useMemo(() => urls && withAssetUrls(html, (name) => urls.get(name) ?? EMPTY_IMAGE), [html, urls]);
}

/** Until it was measured, an artboard that is as high as what is in it counts as this high. */
const GUESSED = 0.75;

export interface BoardHalfProps {
  board: Board;
  side: Side;
  /** Shared by both halves, so that they show the same part. */
  cut: SharedCut;
  /** The layers that changed. */
  oids: readonly string[];
  /** The brand kit's variables. */
  css: string;
  images: ReadonlyMap<string, Blob>;
  /** The corners of its half that the picture rounds. */
  corners: string;
}

/** A part of an artboard, filling its half: where something changed, or all of it. */
export function BoardHalf({ board, side, cut, oids, css, images, corners }: BoardHalfProps) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const html = useShownHtml(board.html, images);
  const both = useSyncExternalStore(cut.subscribe, cut.get, cut.get);
  const [height, setHeight] = useState(board.height ?? board.width * GUESSED);
  const view = room && room.width > 0 ? cutOf(both ?? { width: board.width, height }, both?.changed ?? null, room) : null;

  const isDrawn = view !== null && html !== null;
  useEffect(() => {
    const root = box.current?.querySelector("[role=img]")?.shadowRoot;
    if (!isDrawn || !root) return;
    const measure = () => {
      const measured = measuredIn(root, board, oids);
      setHeight(measured.height);
      cut.set(side, measured);
    };
    measure();
    // An image that comes later moves what is under it.
    root.addEventListener("load", measure, true);
    return () => root.removeEventListener("load", measure, true);
  }, [isDrawn, html, css, height, board, oids, cut, side]);

  return (
    <div role="img" aria-label={board.name ?? "Artboard"} className="size-full">
      {/* It is a picture: a button or a field that is drawn in it takes no key and no click. */}
      <div ref={box} inert className="relative size-full overflow-hidden">
        {isDrawn ? (
          // Shown once both halves know where to look, so that nothing jumps there.
          <div className="absolute bg-background" style={{ left: view.left, top: view.top, visibility: both ? undefined : "hidden" }}>
            <ArtboardFrame html={html} css={css} width={board.width} height={height} scale={view.scale} label={board.name ?? "Artboard"} />
          </div>
        ) : null}
        {/* Cut at the edge of its half, an artboard as white as the page would end nowhere. */}
        {isDrawn && both && (view.left <= 0 || view.top <= 0) ? <span aria-hidden className={cn("absolute inset-0 shadow-[inset_0_0_0_1px_var(--line-subtle)]", corners)} /> : null}
      </div>
    </div>
  );
}

/** How high the artboard is, and where its changed layers are, in its own pixels. */
function measuredIn(root: ShadowRoot, { width, height }: Board, oids: readonly string[]): Measured {
  const frame = root.querySelector(".board");
  const artboard = frame?.firstElementChild;
  const at = frame?.getBoundingClientRect();
  if (!artboard || !at?.width) return { width, height: height ?? width * GUESSED, changed: null };
  const scale = at.width / width;
  const inside = (element: Element): Rect => {
    const rect = element.getBoundingClientRect();
    return { left: (rect.left - at.left) / scale, top: (rect.top - at.top) / scale, width: rect.width / scale, height: rect.height / scale };
  };
  const wanted = new Set(oids);
  const layers = [...root.querySelectorAll("[data-oid]")].filter((element) => wanted.has(element.getAttribute("data-oid")!));
  const all = { width, height: height ?? Math.max(1, Math.round(inside(artboard).height)) };
  return layers.length > 0 ? joined(layers.map((layer) => ({ ...all, changed: inside(layer) }))) : { ...all, changed: null };
}
