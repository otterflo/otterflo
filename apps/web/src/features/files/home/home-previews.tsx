import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ItemIcon } from "@/features/icons";
import { useMemo, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeState } from "@/lib/tree/tree-state";
import { DesignCover } from "@/features/design/preview/design-cover";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery, useObjectUrl } from "../content";
import { fileKind } from "../file-kinds";
import { HomeFileMark } from "./file-mark";
import { blobPreview } from "../preview";
import type { HomeCard } from "./group";
import { pageLines, previewKind, sheetCorner, textStart } from "./previews";

/*
 * A Jump back in card's picture of its file, small: a page's or a text file's first lines, a sheet's
 * first cells, an image, a design's first artboard (a CAD model's or a circuit board's picture);
 * other files their icon. Each reads the file's newest version through the storage service, as Files does, and keeps
 * showing the one before until that is there. When it can't be read, the file's icon stands in.
 */

/** 108 high, the edge of a card on a page. */
const FRAME = "relative flex h-[108px] shrink-0 overflow-hidden rounded-xl border border-line-raised transition-colors";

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
  else if (kind === "page" && isMarkdown(card)) body = <PagePreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else if (kind === "page") body = <TextPreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else if (kind === "sheet") body = <SheetPreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else if (kind === "image") body = <ImagePreview storage={storage} workspaceId={source.workspaceId} card={card} />;
  else body = <DesignCover storage={storage} workspaceId={source.workspaceId} state={source.state} folderId={card.file.nodeId} fallback={<IconTile card={card} />} fit="card" />;
  // Its words are too small to read: the name under it says what it is.
  return (
    <div aria-hidden className={cn(FRAME, kind === "image" || kind === "design" ? "bg-canvas" : "bg-card", className)}>
      {body}
    </div>
  );
}

function IconTile({ card }: { card: HomeCard }) {
  return (
    <span className="m-auto flex size-10 items-center justify-center">
      <ItemIcon nodeId={card.file.iconId ?? card.file.nodeId} size="lg" fallback={<HomeFileMark file={card.file} className="size-10" />} />
    </span>
  );
}

/** Written in Markdown: a page, or a skill's SKILL.md. Other text files and code are what they are. */
const isMarkdown = ({ file }: HomeCard) => file.kind === "skill" || fileKind(file.name, file.mediaType) === "markdown";

/** A page's first lines, its title larger. */
function PagePreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  // A skill's card reads its SKILL.md.
  const text = useQuery({ ...fileTextQuery(storage, workspaceId, card.file.pageId ?? card.file.nodeId, card.version), retry: false, placeholderData: keepPreviousData });
  const lines = useMemo(() => (text.data ? pageLines(text.data.text) : null), [text.data]);
  if (!lines) return text.isError ? <IconTile card={card} /> : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[5px] px-4 pt-2.5">
      {lines.length ? (
        lines.map((line, index) => (
          <p key={index} dir="auto" className={cn("shrink-0 wrap-anywhere", line.kind === "text" ? "text-[7px] leading-[11px] text-muted-foreground" : cn("font-semibold text-foreground", index === 0 ? "text-[11px] leading-[17px]" : "text-[8.5px] leading-[13px]"))}>
            {line.text}
          </p>
        ))
      ) : (
        <p className="text-[11px] leading-[17px] text-muted-foreground">Empty page</p>
      )}
    </div>
  );
}

/** A text file's or code's first lines, in the letters its editor shows it in. */
function TextPreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  const text = useQuery({ ...fileTextQuery(storage, workspaceId, card.file.nodeId, card.version), retry: false, placeholderData: keepPreviousData });
  if (!text.data) return text.isError ? <IconTile card={card} /> : null;
  return (
    <pre dir="auto" className="min-w-0 flex-1 px-4 pt-3 font-mono text-[7px] leading-[11px] wrap-anywhere whitespace-pre-wrap text-muted-foreground [tab-size:2]">
      {textStart(text.data.text) || "Empty file"}
    </pre>
  );
}

/** A sheet's first rows and columns, the first row as its header. The first column names the rows, so it has the most room. */
function SheetPreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  const kind = fileKind(card.file.name, card.file.mediaType);
  const rows = useQuery({ ...sheetRowsQuery(storage, workspaceId, card.file.nodeId, card.version, kind), retry: false, placeholderData: keepPreviousData });
  const corner = useMemo(() => (rows.data ? sheetCorner(rows.data) : null), [rows.data]);
  if (!corner?.length) return corner || rows.isError ? <IconTile card={card} /> : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col text-[7px] leading-[10px]">
      {corner.map((row, rowIndex) => (
        <div key={rowIndex} className={cn("flex h-[18px] shrink-0 items-stretch border-b border-line-subtle", rowIndex === 0 ? "bg-muted font-semibold text-foreground" : "text-muted-foreground")}>
          {row.map((cell, column) => (
            <span
              key={column}
              className={cn("flex min-w-0 items-center border-r border-line-subtle pr-1 pl-[7px] last:border-r-0", column > 0 ? "flex-[62]" : row.length > 2 ? "flex-[72]" : "flex-[134]")}
            >
              <span dir="auto" className="min-w-0 truncate">
                {cell}
              </span>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** An image, filling the frame. An `<img>` never runs scripts, whatever the blob holds. */
function ImagePreview({ storage, workspaceId, card }: { storage: StorageClient; workspaceId: string; card: HomeCard }) {
  const content = useQuery({ ...fileBlobQuery(storage, workspaceId, card.file.nodeId, card.version), retry: false, placeholderData: keepPreviousData });
  const preview = content.data ? blobPreview(card.file.name, content.data) : null;
  const url = useObjectUrl(preview?.kind === "image" ? preview.blob : null);
  if (content.isError || (preview && preview.kind !== "image")) return <IconTile card={card} />;
  return url ? <img src={url} alt="" className="size-full object-cover" draggable={false} /> : null;
}
