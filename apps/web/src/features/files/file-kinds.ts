import { extensionOf, OCTET_STREAM, previewKind } from "@/lib/files/media-types";

/**
 * How the editor shows a file. Markdown and text are edited in place; sheets (CSV, TSV, XLSX)
 * show as a grid; images and PDFs preview; everything else gets a file card to download.
 */
export type FileKind = "markdown" | "text" | "csv" | "tsv" | "xlsx" | "image" | "pdf" | "other";

const MARKDOWN = new Set(["md", "markdown", "mdx"]);

export function fileKind(name: string, mediaType?: string | null): FileKind {
  const extension = extensionOf(name);
  if (MARKDOWN.has(extension) || mediaType?.startsWith("text/markdown")) return "markdown";
  if (extension === "csv" || mediaType?.startsWith("text/csv")) return "csv";
  if (extension === "tsv" || mediaType?.startsWith("text/tab-separated-values")) return "tsv";
  if (extension === "xlsx") return "xlsx";
  const kind = previewKind(name, mediaType ?? OCTET_STREAM);
  if (kind === "text") return "text";
  if (kind === "image") return "image";
  if (kind === "pdf") return "pdf";
  // Files without an extension (Makefile, README) are usually text.
  if (!extension && (!mediaType || mediaType === OCTET_STREAM)) return "text";
  return "other";
}

/** Text the browser can edit and save back. */
export function isTextKind(kind: FileKind): boolean {
  return kind === "markdown" || kind === "text" || kind === "csv" || kind === "tsv";
}

export function isSheetKind(kind: FileKind): boolean {
  return kind === "csv" || kind === "tsv" || kind === "xlsx";
}

/** Larger text files open as a preview only, to keep the editor fast. */
export const MAX_EDITABLE_BYTES = 2 * 1024 * 1024;
