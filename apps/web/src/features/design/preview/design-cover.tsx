import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { brandCss, parseArtboard, parseManifest, parseTokens, serializeArtboard } from "@otterflo/design";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { cn } from "@otterflo/ui/lib/utils";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { withAssetUrls } from "../canvas/artboard-html";
import { kindRefOf, manifestNodeOf } from "../kinds/design-kind";
import { DesignPicture } from "../kinds/preview-picture";
import { artboardNodes, DEFAULT_KIT_PATH, designFiles, kitFiles, orderArtboards } from "../model/design-files";
import { useBlobUrls, type BlobSource } from "../model/use-blob-urls";
import type { Size } from "../new-design/thumbnails";
import { ArtboardFrame } from "../present/artboard-frame";
import { useBoxSize } from "../use-box-size";
import { useNear } from "../use-near";
import { coverRow, fillsCard } from "./preview-model";

/*
 * A design, small: the one cover for Designs, Home, a task's designs and the cards in a chat. It
 * reads the design's own files through the storage service, as the canvas does, so there is no
 * picture to keep up to date and none that shows more than the reader may see. It reads and draws
 * only near the screen, and lets go of the drawing again far from it, so a long list costs what
 * shows of it. What was read stays for a while: coming back is free.
 */

interface DesignCoverProps {
  storage: StorageClient;
  workspaceId: string;
  state: TreeState;
  /** The design's folder. */
  folderId: string;
  /** What shows when the design has nothing to draw (no artboard, no picture), or it can't be read. */
  fallback: ReactNode;
  /** How many of its artboards may stand side by side; one by default. */
  frames?: 1 | 2 | 3 | 4;
  /**
   * How its one artboard sits in the frame:
   * - `contain`: whole, with room around.
   * - `fill`: as wide as the frame, from its top. A longer one is cut at the bottom.
   * - `card`: for a frame of a fixed shape. One that can (`fillsCard`) fills it, the others stand whole.
   */
  fit?: "contain" | "fill" | "card";
  /** The files an agent writes now: an artboard among them shows that somebody draws in it. */
  writing?: ReadonlySet<string> | null;
  /** The first artboard's size once it is known, for a frame of its shape; null for a design with none to draw. */
  onSize?: (size: Size | null) => void;
}

/**
 * A design's cover, by what its design.json says: a design of artboards shows its first ones; a
 * CAD model or a circuit board (or a kind this build doesn't know) its preview.png
 * (features/design/kinds/preview-picture.tsx), `fallback` while it has none.
 *
 * It takes neither the pointer nor the keyboard, whatever is drawn in the artboard: the card around it
 * is the link, and has the name.
 */
export function DesignCover(props: DesignCoverProps) {
  const [box, near] = useNear();
  return (
    <div ref={box} inert className="flex min-w-0 flex-1">
      {near ? <Cover {...props} /> : null}
    </div>
  );
}

function Cover(props: DesignCoverProps) {
  const { storage, workspaceId, state, folderId, fallback } = props;
  const drawn = useMemo(() => artboardNodes(state, folderId).length > 0, [state, folderId]);
  const manifest = manifestNodeOf(state, folderId);
  const manifestText = useQuery({
    ...fileTextQuery(storage, workspaceId, manifest?.id ?? "", manifest?.version ?? null),
    enabled: Boolean(manifest) && !drawn,
    retry: false,
    placeholderData: keepPreviousData,
  });
  // No design.json (a legacy design) or one that can't be read: artboards, as the canvas opens it.
  const kind = drawn || !manifest || manifestText.isError ? "ui" : manifestText.data ? kindRefOf(manifestText.data.text).id : null;
  if (kind !== null && kind !== "ui") return <DesignPicture source={{ storage, workspaceId, state }} designId={folderId} fallback={fallback} />;
  return <ArtboardCover {...props} />;
}

/** An artboard as a small picture draws it: its own HTML, sanitized as the canvas shows it. */
interface CoverFrame {
  /** Its file's id. */
  nodeId: string;
  name: string;
  html: string;
  width: number;
  /** Null for one as high as what is in it. */
  height: number | null;
}

/** Made once for each version read: a card that leaves the screen and comes back doesn't pay again. */
const made = new WeakMap<object, CoverFrame | null>();

function frameOf(read: { text: string }, id: string, node: { id: string; name: string }): CoverFrame | null {
  let frame = made.get(read);
  if (frame === undefined) {
    try {
      const tree = parseArtboard(read.text, { id });
      frame = { nodeId: node.id, html: serializeArtboard(tree), width: tree.width || 1080, height: tree.height || null, name: tree.name ?? node.name };
    } catch {
      frame = null;
    }
    made.set(read, frame);
  }
  return frame;
}

/** Room around an artboard that stands whole in its frame, and between two. */
const ROOM = 24;
const GAP = 11;
/** Until it was measured, one that is as high as what is in it counts as this high for its width. */
const GUESSED = 0.75;

/**
 * A design's first artboards (design.json's order) with the brand kit's variables and the images
 * they use, scaled to the frame. Fonts are the page's: a glance doesn't load the kit's.
 */
function ArtboardCover({ storage, workspaceId, state, folderId, fallback, frames: most = 1, fit = "contain", writing, onSize }: DesignCoverProps) {
  const [box, size] = useBoxSize();
  const plain = useMemo(() => designFiles(state, folderId), [state, folderId]);
  const manifestText = useQuery({
    ...fileTextQuery(storage, workspaceId, plain.manifest?.id ?? "", plain.manifest?.version ?? null),
    enabled: Boolean(plain.manifest),
    retry: false,
    placeholderData: keepPreviousData,
  });
  // Which artboards come first is design.json's to say, so nothing else is read before it.
  const ordered = !plain.manifest || manifestText.isFetched || Boolean(manifestText.data);
  const manifest = useMemo(() => parseManifest(manifestText.data?.text ?? null), [manifestText.data]);
  const files = useMemo(() => designFiles(state, folderId, { manifest }), [state, folderId, manifest]);
  const first = useMemo(
    () => (ordered ? orderArtboards(files.artboards, manifest.order, (artboard) => artboard.node.name).slice(0, most) : []),
    [ordered, files.artboards, manifest.order, most],
  );
  const texts = useQueries({ queries: first.map(({ node }) => ({ ...fileTextQuery(storage, workspaceId, node.id, node.version ?? null), retry: false })) });

  const kitNodes = useMemo(() => kitFiles(state, manifest.brandKit ?? DEFAULT_KIT_PATH), [state, manifest.brandKit]);
  const tokens = useQuery({
    ...fileTextQuery(storage, workspaceId, kitNodes.tokens?.id ?? "", kitNodes.tokens?.version ?? null),
    enabled: Boolean(kitNodes.tokens),
    retry: false,
    placeholderData: keepPreviousData,
  });
  const css = useMemo(() => {
    try {
      const kit = tokens.data ? parseTokens(tokens.data.text) : null;
      return kit ? brandCss(kit) : "";
    } catch {
      return "";
    }
  }, [tokens.data]);

  // While an agent saves, the version before shows until the next one is there.
  const last = useRef(new Map<string, CoverFrame>());
  const reading = texts.some((text, index) => text.isPending && !last.current.has(first[index]!.node.id));
  const frames = first.flatMap(({ id, node }, index): CoverFrame[] => {
    const read = texts[index]!;
    const frame = read.data ? frameOf(read.data, id, node) : read.isPending ? last.current.get(node.id) : null;
    if (frame) last.current.set(node.id, frame);
    return frame ? [frame] : [];
  });

  // The images the artboards use, by name (at most 6 for each, the small ones), shown from memory.
  const framesKey = frames.map((frame) => frame.html).join("");
  const assetSources = useMemo<BlobSource[]>(() => {
    const used = new Map<string, BlobSource>();
    for (const { html } of frames) {
      const uses = (name: string) => html.includes(`../assets/${encodeURIComponent(name)}`) || html.includes(`../assets/${name}`);
      const own = files.assets.filter((asset) => (asset.size ?? 0) <= 3 * 1024 * 1024 && uses(asset.name)).slice(0, 6);
      for (const asset of own) used.set(asset.name, { key: asset.name, nodeId: asset.id, version: asset.version ?? null });
    }
    return [...used.values()];
  }, [framesKey, files.assets]);
  const assetUrls = useBlobUrls(storage, workspaceId, assetSources);

  // One as high as what is in it was measured once it is drawn.
  const [measured, setMeasured] = useState<number | null>(null);
  const nothing = ordered && !reading && frames.length === 0;
  const width = frames[0]?.width ?? null;
  const height = frames[0] ? (frames[0].height ?? measured) : null;
  useEffect(() => {
    if (nothing) onSize?.(null);
    else if (width && height) onSize?.({ width, height });
  }, [nothing, width, height, onSize]);

  if (nothing) {
    return (
      <div ref={box} className="flex flex-1">
        {fallback}
      </div>
    );
  }

  const sizes = frames.map((frame, index) => ({ width: frame.width, height: frame.height ?? (index === 0 ? measured : null) ?? frame.width * GUESSED }));
  const only = sizes.length === 1 ? sizes[0]! : null;
  const fills = only !== null && (fit === "fill" || (fit === "card" && fillsCard(only)));
  let count = 0;
  let scale = 0;
  if (size && only) {
    const room = fills ? 0 : ROOM;
    const across = (size.width - room) / only.width;
    const down = (size.height - room) / only.height;
    count = 1;
    scale = fit === "fill" ? across : fills ? Math.max(across, down) : Math.min(across, down);
  } else if (size && !reading) {
    ({ count, scale } = coverRow(sizes, { width: size.width - ROOM, height: size.height - ROOM }, GAP));
  }
  // One that fills its frame starts at its top. One that is flatter than the frame stands in the middle.
  const fromTop = fills && size !== null && only !== null && only.height * scale >= size.height - 1;
  return (
    <div ref={box} className={cn("flex min-w-0 flex-1 justify-center", fromTop ? "items-start overflow-hidden" : "items-center")} style={{ gap: GAP }}>
      {scale > 0
        ? frames.slice(0, count).map((frame, index) => (
            <div key={index} className={cn("relative shrink-0 bg-background", !fills && "overflow-hidden rounded-[3px] shadow-[0_0_0_1px_rgb(14_15_18/0.08)]")}>
              <ArtboardFrame
                html={withAssetUrls(frame.html, (name) => assetUrls.get(name))}
                css={css}
                width={sizes[index]!.width}
                height={sizes[index]!.height}
                scale={scale}
                label={frame.name}
                onHeight={index === 0 && frame.height === null ? setMeasured : undefined}
              />
              {writing?.has(frame.nodeId) ? <BeingDrawn height={Math.min(sizes[index]!.height * scale, size?.height ?? Infinity)} /> : null}
            </div>
          ))
        : null}
    </div>
  );
}

/** An agent draws in this artboard now: the sea stands over the end of what shows of it, on a ground of its own to be seen on any color. */
function BeingDrawn({ height }: { height: number }) {
  return (
    <span className="absolute inset-x-0 flex bg-linear-to-t from-background from-60% to-transparent" style={{ top: height * 0.55, height: height * 0.45 }}>
      <HalftoneSea state="working" size="frame" style={{ width: "100%", height: "100%" }} />
    </span>
  );
}
