import { useQuery } from "@tanstack/react-query";
import { ItemIcon } from "@/features/icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { brandCss, parseArtboard, parseManifest, parseTokens, serializeArtboard } from "@otterflo/design";
import { cn } from "@otterflo/ui/lib/utils";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeState } from "@/lib/tree/tree-state";
import { withAssetUrls } from "@/features/design/canvas/artboard-html";
import { kindRefOf, manifestNodeOf } from "@/features/design/kinds/design-kind";
import { DesignPicture } from "@/features/design/kinds/preview-picture";
import { DEFAULT_KIT_PATH, designFiles, kitFiles, orderArtboards } from "@/features/design/model/design-files";
import { useBlobUrls, type BlobSource } from "@/features/design/model/use-blob-urls";
import { ArtboardFrame } from "@/features/design/present/artboard-frame";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery, useObjectUrl } from "../content";
import { fileKind } from "../file-kinds";
import { HomeFileMark } from "./file-mark";
import { blobPreview } from "../preview";
import type { HomeCard } from "./group";
import { pageLines, previewKind, sheetCorner } from "./previews";

/*
 * A Jump back in card's preview (W139): a page's first lines on a sheet of paper, a sheet's first
 * cells, an image, a design's first artboard (a CAD model's or a circuit board's picture); other
 * files their icon. Each reads the file's newest version through the storage service, as Files
 * does; while it loads, and when it can't, the file's icon stands in.
 */

/** The preview's frame: 176 high, the muted gray with its border, rounded like a card. */
const FRAME = "relative flex h-[176px] shrink-0 overflow-hidden rounded-xl border border-border bg-muted transition-colors";

/** What a preview reads with: the workspace's storage session and its tree. Null storage shows the icon. */
export interface PreviewSource {
  storage: StorageClient | null;
  workspaceId: string;
  state: TreeState;
}

export function CardPreview({ card, source, className }: { card: HomeCard; source: PreviewSource; className?: string }) {
  const kind = previewKind(card.file, card.size);
  const { storage } = source;
  let body: ReactNode;
  if (!storage || kind === "icon") body = <IconTile card={card} />;
  else if (kind === "page") body = <PagePreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else if (kind === "sheet") body = <SheetPreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else if (kind === "image") body = <ImagePreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else body = <DesignCover storage={storage} workspaceId={source.workspaceId} state={source.state} folderId={card.file.nodeId} fallback={<IconTile card={card} />} />;
  return <div className={cn(FRAME, className)}>{body}</div>;
}

function IconTile({ card }: { card: HomeCard }) {
  return (
    <span className="m-auto flex size-10 items-center justify-center rounded-lg border border-border bg-background">
      <ItemIcon
        nodeId={card.file.nodeId}
        size="md"
        fallback={<HomeFileMark file={card.file} className="size-5" />}
      />
    </span>
  );
}

/** A page's first lines on a sheet of paper, as in the mocks: the paper runs off the bottom. */
function PagePreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  // A skill's card reads its SKILL.md.
  const text = useQuery({ ...fileTextQuery(storage, workspaceId, card.file.pageId ?? card.file.nodeId, card.version), retry: false });
  const lines = useMemo(() => (text.data ? pageLines(text.data.text) : null), [text.data]);
  if (!lines) return text.isError ? <IconTile card={card} /> : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col px-[18px] pt-4">
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-t-[4px] bg-background px-4 pt-3.5 shadow-[0_0_0_1px_rgb(14_15_18/0.05),0_2px_6px_rgb(14_15_18/0.06)]">
        {lines.length ? (
          lines.map((line, index) => (
            <p
              key={index}
              className={cn(
                "shrink-0 truncate",
                line.kind === "heading" ? "pt-0.5 text-[11px] leading-[14px] font-semibold text-foreground first:pt-0" : "text-[10px] leading-[14px] text-muted-foreground",
              )}
            >
              {line.text}
            </p>
          ))
        ) : (
          <p className="text-[10px] leading-[14px] text-muted-foreground">Empty page</p>
        )}
      </div>
    </div>
  );
}

/** A sheet's first rows and columns, the first row as its header. */
function SheetPreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  const kind = fileKind(card.file.name, card.file.mediaType);
  const rows = useQuery({ ...sheetRowsQuery(storage, workspaceId, card.file.nodeId, card.version, kind), retry: false });
  const corner = useMemo(() => (rows.data ? sheetCorner(rows.data) : null), [rows.data]);
  if (!corner) return rows.isError ? <IconTile card={card} /> : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col px-[18px] pt-4">
      <table className="w-full table-fixed overflow-hidden rounded-t-[4px] bg-background text-[10px] leading-4 shadow-[0_0_0_1px_rgb(14_15_18/0.05),0_2px_6px_rgb(14_15_18/0.06)]">
        <tbody>
          {corner.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-border last:border-b-0">
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={cn("truncate border-r border-border px-1.5 py-px last:border-r-0", rowIndex === 0 ? "font-semibold text-foreground" : "text-muted-foreground")}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An image, filling the frame. An `<img>` never runs scripts, whatever the blob holds. */
function ImagePreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  const content = useQuery({ ...fileBlobQuery(storage, workspaceId, card.file.nodeId, card.version), retry: false });
  const preview = content.data ? blobPreview(card.file.name, content.data) : null;
  const url = useObjectUrl(preview?.kind === "image" ? preview.blob : null);
  if (content.isError || (preview && preview.kind !== "image")) return <IconTile card={card} />;
  return url ? <img src={url} alt="" className="size-full object-cover" draggable={false} /> : null;
}

/** The size of an element, as it lays out. */
function useBoxSize(): [React.RefObject<HTMLDivElement | null>, { width: number; height: number } | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

interface DesignCoverProps {
  storage: StorageClient;
  workspaceId: string;
  state: TreeState;
  /** The design's folder. */
  folderId: string;
  /** What shows when the design has nothing to draw (no artboard, no picture), or it can't be read. */
  fallback: ReactNode;
}

/**
 * A design's cover, by what its design.json says: a design of artboards shows its first one; a
 * CAD model or a circuit board (or a kind this build doesn't know) its preview.png
 * (features/design/kinds/preview-picture.tsx), `fallback` while it has none.
 */
export function DesignCover(props: DesignCoverProps) {
  const { storage, workspaceId, state, folderId, fallback } = props;
  const manifest = manifestNodeOf(state, folderId);
  const manifestText = useQuery({
    ...fileTextQuery(storage, workspaceId, manifest?.id ?? "", manifest?.version ?? null),
    enabled: Boolean(manifest),
    retry: false,
  });
  // No design.json (a legacy design) or one that can't be read: artboards, as the canvas opens it.
  const kind = !manifest || manifestText.isError ? "ui" : manifestText.data ? kindRefOf(manifestText.data.text).id : null;
  if (kind !== null && kind !== "ui") return <DesignPicture source={{ storage, workspaceId, state }} designId={folderId} fallback={fallback} />;
  return <ArtboardCover {...props} />;
}

/**
 * A design's first artboard (design.json's order), sanitized as the canvas shows it, with the
 * brand kit's variables and the images it uses, scaled to fit the frame. Fonts are the page's: a
 * glance doesn't load the kit's.
 */
function ArtboardCover({ storage, workspaceId, state, folderId, fallback }: DesignCoverProps) {
  const [box, size] = useBoxSize();
  const plain = useMemo(() => designFiles(state, folderId), [state, folderId]);
  const manifestText = useQuery({
    ...fileTextQuery(storage, workspaceId, plain.manifest?.id ?? "", plain.manifest?.version ?? null),
    enabled: Boolean(plain.manifest),
    retry: false,
  });
  const manifest = useMemo(() => parseManifest(manifestText.data?.text ?? null), [manifestText.data]);
  const files = useMemo(() => designFiles(state, folderId, { manifest }), [state, folderId, manifest]);
  const first = useMemo(() => orderArtboards(files.artboards, manifest.order, (artboard) => artboard.node.name)[0] ?? null, [files.artboards, manifest.order]);
  const html = useQuery({ ...fileTextQuery(storage, workspaceId, first?.node.id ?? "", first?.node.version ?? null), enabled: Boolean(first), retry: false });

  const kitNodes = useMemo(() => kitFiles(state, manifest.brandKit ?? DEFAULT_KIT_PATH), [state, manifest.brandKit]);
  const tokens = useQuery({
    ...fileTextQuery(storage, workspaceId, kitNodes.tokens?.id ?? "", kitNodes.tokens?.version ?? null),
    enabled: Boolean(kitNodes.tokens),
    retry: false,
  });
  const css = useMemo(() => {
    try {
      const kit = tokens.data ? parseTokens(tokens.data.text) : null;
      return kit ? brandCss(kit) : "";
    } catch {
      return "";
    }
  }, [tokens.data]);

  const artboard = useMemo(() => {
    if (!first || !html.data) return null;
    try {
      const tree = parseArtboard(html.data.text, { id: first.id });
      return { html: serializeArtboard(tree), width: tree.width, height: tree.height, name: tree.name ?? first.node.name };
    } catch {
      return null;
    }
  }, [first, html.data]);

  // The images the artboard uses, by name (at most 6, the small ones), shown from memory.
  const assetSources = useMemo<BlobSource[]>(() => {
    if (!artboard) return [];
    const uses = (name: string) => artboard.html.includes(`../assets/${encodeURIComponent(name)}`) || artboard.html.includes(`../assets/${name}`);
    return files.assets
      .filter((asset) => (asset.size ?? 0) <= 3 * 1024 * 1024 && uses(asset.name))
      .slice(0, 6)
      .map((asset) => ({ key: asset.name, nodeId: asset.id, version: asset.version ?? null }));
  }, [artboard, files.assets]);
  const assetUrls = useBlobUrls(storage, workspaceId, assetSources);

  const width = artboard?.width ?? null;
  const height = artboard?.height ?? (width ? width * 0.75 : null);
  if (html.isError || (html.data && !artboard) || (!first && manifestText.isFetched)) {
    return (
      <div ref={box} className="flex flex-1">
        {fallback}
      </div>
    );
  }
  const scale = size && width && height ? Math.min((size.width - 24) / width, (size.height - 24) / height) : null;
  return (
    <div ref={box} className="flex min-w-0 flex-1 items-center justify-center">
      {artboard && width && height && scale && scale > 0 ? (
        <div className="overflow-hidden rounded-[3px] bg-background shadow-[0_0_0_1px_rgb(14_15_18/0.05),0_2px_6px_rgb(14_15_18/0.06)]">
          <ArtboardFrame html={withAssetUrls(artboard.html, (name) => assetUrls.get(name))} css={css} width={width} height={height} scale={scale} label={artboard.name} />
        </div>
      ) : null}
    </div>
  );
}
