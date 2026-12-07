/**
 * A screenshot the person attaches to feedback (contracts/product-api.md, "Feedback (hosted)"): PNG, JPEG or WebP, at
 * most 5 MiB. A bigger picture, a wider one or another format the browser can read is drawn again as a JPEG first.
 */
export const SCREENSHOT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ScreenshotType = (typeof SCREENSHOT_TYPES)[number];
export const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
/** The longest side kept: a 5K display's screenshot comes down to this. */
export const SCREENSHOT_MAX_SIDE = 2560;

export interface Screenshot {
  mediaType: ScreenshotType;
  /** base64, for the API. */
  data: string;
  bytes: number;
  /** An object URL for the preview; revoke it when the form closes. */
  url: string;
}

export const isScreenshotType = (type: string): type is ScreenshotType => (SCREENSHOT_TYPES as readonly string[]).includes(type);

/** Width and height that fit `maxSide`, kept in proportion and whole. */
export function fitSize(width: number, height: number, maxSide = SCREENSHOT_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** base64 of the bytes, in chunks (a spread of millions of bytes overflows the stack). */
export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** The picture, ready to send: as it is when it fits, else drawn again. Throws with the words to show. */
export async function prepareScreenshot(file: Blob): Promise<Screenshot> {
  let blob = file;
  let type = file.type;
  const fits = isScreenshotType(type) && file.size <= SCREENSHOT_MAX_BYTES;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap && !fits) throw new Error("That file isn't a picture Otterflo can attach. Use a PNG, JPEG or WebP.");
  if (bitmap && (!fits || Math.max(bitmap.width, bitmap.height) > SCREENSHOT_MAX_SIDE)) {
    const size = fitSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, size.width, size.height);
    const drawn = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!drawn) throw new Error("That picture couldn't be read. Try another one.");
    blob = drawn;
    type = "image/jpeg";
  }
  bitmap?.close();
  if (!isScreenshotType(type) || blob.size > SCREENSHOT_MAX_BYTES) throw new Error("Attach a picture under 5 MB.");
  return { mediaType: type, data: base64Of(new Uint8Array(await blob.arrayBuffer())), bytes: blob.size, url: URL.createObjectURL(blob) };
}
