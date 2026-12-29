import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { serializeArtboard, type ParsedArtboard } from "@otterflo/design";
import { cn } from "@otterflo/ui/lib/utils";
import { withAssetUrls } from "../canvas/artboard-html";
import { ArtboardFrame } from "../present/artboard-frame";

/** Until it was measured, an artboard that is as high as what is in it counts as this high. */
const GUESSED = 0.75;

/** Nothing to see, for an image the design doesn't have anymore: the address in the file would ask the app itself for it. */
const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** What an artboard is drawn with beside its own file, as the design has it now. */
export interface ArtboardDress {
  /** The brand kit's variables. */
  css: string;
  assetUrl: (name: string) => string | undefined;
}

export type MarkTone = "added" | "removed" | "updated";

/** A layer with a line around it. */
export interface LayerMark {
  oid: string;
  tone: MarkTone;
}

interface Place extends LayerMark {
  left: number;
  top: number;
  width: number;
  height: number;
}

const TONES: Record<MarkTone, string> = { updated: "border-primary", added: "border-tag-green-foreground", removed: "border-tag-red-foreground" };

/** So far outside a layer its line stands. */
const AROUND = 3;

/** One version of an artboard, drawn whole at `scale`, with lines around the layers in `marks` that are in it. */
export function DrawnArtboard({ tree, dress, scale, marks = [], label }: { tree: ParsedArtboard; dress: ArtboardDress; scale: number; marks?: readonly LayerMark[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const { css, assetUrl } = dress;
  const width = tree.width || 1080;
  const html = useMemo(() => withAssetUrls(serializeArtboard(tree), (name) => assetUrl(name) ?? EMPTY_IMAGE), [tree, assetUrl]);
  const [height, setHeight] = useState(tree.height ?? Math.round(width * GUESSED));
  const [places, setPlaces] = useState<Place[]>([]);
  const marksKey = marks.map(({ oid, tone }) => `${oid}:${tone}`).join();

  useLayoutEffect(() => {
    const root = box.current?.querySelector("[role=img]")?.shadowRoot;
    const frame = root?.querySelector(".board");
    const artboard = frame?.firstElementChild;
    if (!root || !frame || !artboard) return;
    const measure = () => {
      const at = frame.getBoundingClientRect();
      if (at.width === 0) return;
      const own = at.width / width;
      setHeight(tree.height ?? Math.max(1, Math.round(artboard.getBoundingClientRect().height / own)));
      const wanted = new Map(marks.map((mark) => [mark.oid, mark]));
      setPlaces(
        [...root.querySelectorAll("[data-oid]")].flatMap((element) => {
          const mark = wanted.get(element.getAttribute("data-oid") ?? "");
          if (!mark) return [];
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 ? [{ ...mark, left: rect.left - at.left, top: rect.top - at.top, width: rect.width, height: rect.height }] : [];
        }),
      );
    };
    measure();
    // An image that comes later moves what is under it.
    root.addEventListener("load", measure, true);
    return () => root.removeEventListener("load", measure, true);
  }, [html, css, scale, height, marksKey]);

  return (
    <div ref={box} className="relative shrink-0 self-start bg-background shadow-[0_0_0_1px_rgb(14_15_18/0.08)]">
      <ArtboardFrame html={html} css={css} width={width} height={height} scale={scale} label={label} />
      {places.map(({ oid, tone, left, top, width, height }) => (
        <span
          key={oid}
          aria-hidden
          className={cn("pointer-events-none absolute rounded-[3px] border-[1.5px]", TONES[tone])}
          style={{ left: left - AROUND, top: top - AROUND, width: width + 2 * AROUND, height: height + 2 * AROUND }}
        />
      ))}
    </div>
  );
}
