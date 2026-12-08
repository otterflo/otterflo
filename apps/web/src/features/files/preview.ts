import { extensionOf, OCTET_STREAM, previewKind } from "@/lib/files/media-types";
import type { Version } from "@/lib/storage/types";

export const PDF_MEDIA_TYPE = "application/pdf";
export const SVG_MEDIA_TYPE = "image/svg+xml";

/** A blob typed `application/pdf`: the only kind the PDF frame takes. */
export type PdfBlob = Blob & { readonly type: typeof PDF_MEDIA_TYPE };

/** A fetched image or PDF, ready for its viewer. */
export type MediaPreview = { kind: "image"; blob: Blob } | { kind: "pdf"; blob: PdfBlob };

/** A fetched version, or the reason it can't be shown here. */
export type BlobPreview = MediaPreview | { kind: "none"; mediaType: string | null };

/**
 * What a fetched version may be shown as. The version's own media type (the response's
 * `Content-Type`) decides, never the file's latest: an older version of `plan.pdf` that was
 * stored as `text/html` is refused, not put in the PDF frame, where it would run as a page of
 * this app. A PDF's blob is rebuilt as `application/pdf`, so its object URL can only ever open in
 * the browser's PDF viewer, whatever bytes it holds.
 */
export function blobPreview(name: string, content: { blob: Blob; mediaType: string | null }): BlobPreview {
  const kind = previewKind(name, content.mediaType ?? content.blob.type);
  if (kind === "pdf") {
    const blob = content.blob.type === PDF_MEDIA_TYPE ? content.blob : new Blob([content.blob], { type: PDF_MEDIA_TYPE });
    return { kind, blob: blob as PdfBlob };
  }
  if (kind === "image") {
    // An <img> draws an SVG only from a blob typed as one; one stored untyped (application/octet-stream)
    // would show nothing. Retyped here, it is still only ever drawn by an <img>, where its scripts never run.
    const stored = (content.mediaType || content.blob.type).split(";")[0]!.trim().toLowerCase();
    const svg = stored === SVG_MEDIA_TYPE || ((stored === "" || stored === OCTET_STREAM) && extensionOf(name) === "svg");
    if (svg && content.blob.type !== SVG_MEDIA_TYPE) return { kind, blob: new Blob([content.blob], { type: SVG_MEDIA_TYPE }) };
    return { kind, blob: content.blob };
  }
  return { kind: "none", mediaType: content.mediaType };
}

/**
 * The media type of the version in view: the latest's from the tree, or a past version's from
 * the history list. `undefined` while a past version's isn't known yet.
 */
export function viewedMediaType(
  latest: string | null | undefined,
  viewing: number | null,
  versions: readonly Pick<Version, "version" | "mediaType">[] | undefined,
): string | null | undefined {
  if (viewing === null) return latest ?? null;
  const entry = versions?.find((item) => item.version === viewing);
  return entry ? (entry.mediaType ?? null) : undefined;
}
