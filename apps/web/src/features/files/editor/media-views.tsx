import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Download04Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useObjectUrl } from "../content";
import { fileIcon } from "../file-icon";
import { PDF_MEDIA_TYPE, type PdfBlob } from "../preview";

/**
 * An image, scaled to fit. An `<img>` never runs scripts, whatever the blob holds. One the browser
 * can't draw (a broken file, a type it doesn't know) shows `fallback` rather than an empty panel.
 */
export function ImagePreview({ blob, name, fallback = null }: { blob: Blob; name: string; fallback?: ReactNode }) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState<Blob | null>(null);
  if (failed === blob && fallback) return <>{fallback}</>;
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 p-6">
      {url ? <img src={url} alt={name} onError={() => setFailed(blob)} className="max-h-full max-w-full rounded-md border border-border object-contain" /> : null}
    </div>
  );
}

/**
 * A PDF in the browser's own viewer. The frame only takes a blob typed `application/pdf`
 * (`blobPreview` builds one), so it can only ever open the PDF viewer, never a page.
 */
export function PdfPreview({ blob, name }: { blob: PdfBlob; name: string }) {
  const url = useObjectUrl(blob.type === PDF_MEDIA_TYPE ? blob : null);
  if (!url) return <div className="min-h-0 flex-1 bg-muted/40" />;
  return <iframe src={url} title={name} className="min-h-0 w-full flex-1 border-0 bg-muted/40" />;
}

function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined) return null;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Files the browser can't show: what it is, and a download. */
export function FileCard({
  name,
  mediaType,
  size,
  note = "No preview for this kind of file",
  onDownload,
}: {
  name: string;
  mediaType?: string | null;
  size?: number | null;
  note?: string;
  onDownload: () => void;
}) {
  const meta = [formatBytes(size), mediaType && mediaType !== "application/octet-stream" ? mediaType : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3.5 px-6 pb-16 text-center">
      <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
        <HugeiconsIcon icon={fileIcon(name, mediaType)} strokeWidth={1.5} aria-hidden className="size-[18px]" />
      </span>
      <div className="flex flex-col items-center gap-1">
        <span className="max-w-80 truncate text-md font-semibold">{name}</span>
        <span className="text-xs text-muted-foreground">{meta || note}</span>
        {meta ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      <Button variant="outline" onClick={onDownload}>
        <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} data-icon="inline-start" />
        Download
      </Button>
    </div>
  );
}
