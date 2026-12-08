/*
 * An uploaded icon, made ready in the browser (contracts/icons-and-design-links.md, "Routes"):
 * PNG, JPG or GIF only (never SVG), at most 5 MB, cropped to a centered square of at most 256 px
 * and sent as PNG. A GIF that is already square is sent as it is, so it keeps moving.
 */

export const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/gif"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_ICON_PIXELS = 256;

/** Why a file can't be an icon, in plain words; null when it can. */
export function uploadProblem(file: { type: string; size: number; name?: string }): string | null {
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) return "Pick a PNG, JPG or GIF image.";
  if (file.size > MAX_UPLOAD_BYTES) return "That image is larger than 5 MB. Pick a smaller one.";
  return null;
}

/** The centered square to cut from a `width` × `height` image, and the size to draw it at. */
export function squareCrop(width: number, height: number, max = MAX_ICON_PIXELS): { sx: number; sy: number; side: number; out: number } {
  const side = Math.max(1, Math.min(width, height));
  return {
    sx: Math.floor((width - side) / 2),
    sy: Math.floor((height - side) / 2),
    side,
    out: Math.max(1, Math.min(side, max)),
  };
}

/** Whether a file can go up as it is: a square GIF (cropping one would stop it moving). */
export function keepsAsIs(type: string, width: number, height: number): boolean {
  return type === "image/gif" && width === height;
}

export interface PreparedIcon {
  mediaType: UploadType;
  /** Base64, without a data: prefix. */
  data: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads, checks and crops `file`. Throws an Error with a plain message when it can't be an icon. */
export async function prepareIcon(file: File): Promise<PreparedIcon> {
  const problem = uploadProblem(file);
  if (problem) throw new Error(problem);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Otterflo can't read that image. Pick another PNG, JPG or GIF.");
  });
  try {
    if (keepsAsIs(file.type, bitmap.width, bitmap.height)) {
      return { mediaType: file.type as UploadType, data: toBase64(new Uint8Array(await file.arrayBuffer())) };
    }
    const crop = squareCrop(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = crop.out;
    canvas.height = crop.out;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Otterflo can't crop images in this browser.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, crop.sx, crop.sy, crop.side, crop.side, 0, 0, crop.out, crop.out);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Otterflo can't crop images in this browser.");
    return { mediaType: "image/png", data: toBase64(new Uint8Array(await blob.arrayBuffer())) };
  } finally {
    bitmap.close();
  }
}
