/*
 * Which audio type dictation records in (contracts/product-api.md, "Dictation": webm/opus, mp4/aac
 * or wav): Chrome, Edge and Firefox record WebM with Opus; Safari and the Mac app's WebKit record
 * MP4 with AAC. The first the browser's MediaRecorder supports wins.
 */

export const MIME_PREFERENCE = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/wav",
] as const;

/** The type to record in, or "" to let the browser choose (read `recorder.mimeType` after). */
export function pickMimeType(isTypeSupported: ((type: string) => boolean) | null | undefined): string {
  if (!isTypeSupported) return "";
  for (const type of MIME_PREFERENCE) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some engines throw for a type they can't parse: try the next.
    }
  }
  return "";
}

/** The recording's file name, by its type, so the server knows the container: `dictation.webm`. */
export function dictationFileName(mimeType: string): string {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  if (type === "audio/webm" || type === "video/webm") return "dictation.webm";
  if (type === "audio/ogg") return "dictation.ogg";
  if (type === "audio/mp4" || type === "audio/x-m4a" || type === "audio/aac" || type === "video/mp4") return "dictation.mp4";
  if (type === "audio/wav" || type === "audio/wave" || type === "audio/x-wav") return "dictation.wav";
  return "dictation.webm";
}

/** The recording's type without codecs, for its Blob: `audio/webm`. Unknown: WebM. */
export function blobType(mimeType: string): string {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  return type.startsWith("audio/") || type.startsWith("video/") ? type.replace(/^video\//, "audio/") : "audio/webm";
}
