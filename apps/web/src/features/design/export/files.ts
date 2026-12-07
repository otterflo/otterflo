import { designDisplayName } from "@otterflo/design";
import { nextFreeName } from "@/lib/tree/names";

/*
 * Export (W110, contracts/design.md "Screenshots and export"): the formats, what each makes,
 * the names of the files it makes and their sizes, as the API names them. One file per artboard
 * for images and SVG; one PDF or one .pptx for the whole design.
 */

export type ExportFormat = "png" | "jpg" | "svg" | "pdf" | "slides";
export type ExportScale = 1 | 2 | 3;

export const EXPORT_FORMATS: readonly ExportFormat[] = ["png", "jpg", "svg", "pdf", "slides"];
export const EXPORT_SCALES: readonly ExportScale[] = [1, 2, 3];

export const formatLabels: Record<ExportFormat, string> = {
  png: "PNG",
  jpg: "JPG",
  svg: "SVG",
  pdf: "PDF",
  slides: "Slides",
};

/** The file extension each format writes. */
export const formatExtensions: Record<ExportFormat, string> = {
  png: "png",
  jpg: "jpg",
  svg: "svg",
  pdf: "pdf",
  slides: "pptx",
};

/** Whether a format makes one file per artboard (images and SVG) or one for the design (PDF, slides). */
export function filePerArtboard(format: ExportFormat): boolean {
  return format === "png" || format === "jpg" || format === "svg";
}

/** Whether the scale changes what a format makes: not for SVG, which is vector. */
export function usesScale(format: ExportFormat): boolean {
  return format !== "svg";
}

/** What a format makes, in a few words, for the hint under the formats. */
export function formatHint(format: ExportFormat, artboards: number): string {
  switch (format) {
    case "slides":
      return "Slides: one artboard per slide";
    case "pdf":
      return artboards === 1 ? "PDF: one page" : "PDF: one page per artboard";
    default:
      return artboards === 1 ? `${formatLabels[format]}: one file` : `${formatLabels[format]}: one file per artboard`;
  }
}

/** How many files Save writes. */
export function savedFileCount(format: ExportFormat, artboards: number): number {
  if (artboards <= 0) return 0;
  return filePerArtboard(format) ? artboards : 1;
}

/** The Save button: "Save 3 files", "Save 1 file". */
export function saveLabel(format: ExportFormat, artboards: number): string {
  const count = savedFileCount(format, artboards);
  return `Save ${count} ${count === 1 ? "file" : "files"}`;
}

/** `@2x` and `@3x` go before the extension; 1x has none. */
export function scaleSuffix(format: ExportFormat, scale: ExportScale): string {
  return filePerArtboard(format) && usesScale(format) && scale > 1 ? `@${scale}x` : "";
}

/** A name a file can have: no `/`, no control characters, not empty. */
function safeStem(name: string): string {
  const cleaned = name
    .replace(/[/\\\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "Artboard";
}

/**
 * The names Save gives, as the API does: `<artboard name>.<ext>` (with `@2x` or `@3x` before
 * the extension), " 2" when the name is taken in the folder or by an earlier file of the same
 * export. PDF and slides make one file named after the design.
 */
export function exportFileNames(
  input: { designName: string; artboardNames: readonly string[]; format: ExportFormat; scale: ExportScale },
  isTaken: (name: string) => boolean = () => false,
): string[] {
  const extension = formatExtensions[input.format];
  const stems = filePerArtboard(input.format) ? input.artboardNames.map(safeStem) : [safeStem(designDisplayName(input.designName))];
  const used = new Set<string>();
  return stems.map((stem) => {
    const name = nextFreeName(`${stem}${scaleSuffix(input.format, input.scale)}.${extension}`, (candidate) => isTaken(candidate) || used.has(candidate.toLowerCase()));
    used.add(name.toLowerCase());
    return name;
  });
}

/** The file Download saves: one image, or a zip of them, or the PDF or deck. */
export function downloadName(input: { designName: string; artboardNames: readonly string[]; format: ExportFormat; scale: ExportScale }): string {
  if (filePerArtboard(input.format) && input.artboardNames.length > 1) return `${safeStem(designDisplayName(input.designName))}.zip`;
  return exportFileNames(input)[0] ?? `${safeStem(designDisplayName(input.designName))}.${formatExtensions[input.format]}`;
}

/** An artboard's size; `height` is null when it hugs its content. */
export interface ArtboardSize {
  width: number | null;
  height: number | null;
}

/** One artboard's output in px: its size times the scale (SVG keeps its size). */
export function outputSize(size: ArtboardSize, format: ExportFormat, scale: ExportScale): { width: number; height: number } | null {
  if (!size.width || !size.height) return null;
  const factor = usesScale(format) ? scale : 1;
  return { width: Math.round(size.width * factor), height: Math.round(size.height * factor) };
}

/**
 * The size the popover shows beside the scale: "2160×2160" for one size, "2160×2160 +2 sizes"
 * when the artboards differ, "16:9" for slides. Empty when no size is known.
 */
export function outputSizeLabel(sizes: readonly ArtboardSize[], format: ExportFormat, scale: ExportScale): string {
  if (format === "slides") return "16:9";
  const outputs = sizes.map((size) => outputSize(size, format, scale)).filter((size): size is { width: number; height: number } => size !== null);
  const first = outputs[0];
  if (!first) return "";
  const distinct = new Set(outputs.map((size) => `${size.width}×${size.height}`));
  const others = distinct.size - 1;
  return others > 0 ? `${first.width}×${first.height} +${others} ${others === 1 ? "size" : "sizes"}` : `${first.width}×${first.height}`;
}

/** A folder's path as the Save to field shows it, without the team folder: "Spring launch/exports". */
export function folderLabel(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= 1 ? (parts[0] ?? "/") : parts.slice(1).join("/");
}

/** The folder exports go to first: `exports` beside the design. */
export function defaultSaveFolder(designPath: string): string {
  const parts = designPath.split("/").filter(Boolean);
  parts.pop();
  return `/${[...parts, "exports"].join("/")}`;
}

/** The file name in a `Content-Disposition` header, or null. */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^"|"$/g, ""));
    } catch {
      // Fall through to the plain name.
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/.exec(header);
  const name = plain?.[2] ?? plain?.[1];
  return name ? name.trim() : null;
}
