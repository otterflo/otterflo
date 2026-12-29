import type { ExportFormat, ExportResult } from "@otterflo/cad";
import type { KindExportContext } from "../registry";

/*
 * What Share makes: STL for any printer, 3MF with each part and its color,
 * GLB for viewers and the web. The design's runner builds the model as its files are now and
 * makes the file; it's saved into the design's exports/ folder and handed to the person.
 */

export const EXPORT_FORMATS: { id: ExportFormat; label: string; note: string }[] = [
  { id: "stl", label: "STL", note: "For any 3D printer" },
  { id: "3mf", label: "3MF", note: "Each part with its color" },
  { id: "glb", label: "GLB", note: "For viewers and the web" },
];

export const EXPORT_MEDIA_TYPES: Record<ExportFormat, string> = {
  stl: "model/stl",
  "3mf": "model/3mf",
  glb: "model/gltf-binary",
};

export function isExportFormat(value: unknown): value is ExportFormat {
  return value === "stl" || value === "3mf" || value === "glb";
}

/** Builds the export, writes it into exports/ and hands it over. STL when no format was picked. */
export async function exportCad(ctx: KindExportContext): Promise<ExportResult> {
  const format: ExportFormat = isExportFormat(ctx.format) ? ctx.format : "stl";
  const files = {
    "model.js": ctx.design.files["model.js"]?.text ?? "",
    "params.json": ctx.design.files["params.json"]?.text ?? "",
  };
  const result = await ctx.runner.run<ExportResult>("export", { files, format, name: ctx.design.name });
  const type = EXPORT_MEDIA_TYPES[format];
  await ctx.writeFile(`exports/${result.name}`, result.bytes, type);
  ctx.download(result.name, result.bytes, type);
  return result;
}

/** Hands the browser a file to save (the gallery's stand-in for the seam's download). */
export function downloadFile(name: string, data: Uint8Array | string, type = "application/octet-stream"): void {
  const blob = new Blob([typeof data === "string" ? data : (data as Uint8Array<ArrayBuffer>)], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
