/** Media types by file extension, for new files and saves when the browser gives none. */
const BY_EXTENSION: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  jsx: "text/javascript",
  ts: "text/typescript",
  mts: "text/typescript",
  cts: "text/typescript",
  tsx: "text/typescript",
  json: "application/json",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  sql: "application/sql",
  py: "text/x-python",
  rb: "text/x-ruby",
  go: "text/x-go",
  rs: "text/x-rust",
  java: "text/x-java",
  sh: "application/x-sh",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  zip: "application/zip",
  gz: "application/gzip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export const OCTET_STREAM = "application/octet-stream";

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function mediaTypeFromName(name: string): string {
  return BY_EXTENSION[extensionOf(name)] ?? OCTET_STREAM;
}

const TEXT_APPLICATION_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/yaml",
  "application/toml",
  "application/sql",
  "application/x-sh",
  "application/javascript",
]);

/** How a file can be shown: edited as text, viewed as an image or PDF, or downloaded. */
export type PreviewKind = "text" | "image" | "pdf" | "other";

/** TypeScript's endings are a video's too, and browsers and systems name that type. In a workspace they are code. */
const isCodeTakenForVideo = (name: string, type: string): boolean => type.startsWith("video/") && mediaTypeFromName(name) === "text/typescript";

export function previewKind(name: string, mediaType?: string | null): PreviewKind {
  const given = (mediaType && mediaType !== OCTET_STREAM ? mediaType : mediaTypeFromName(name)).split(";")[0]!.trim().toLowerCase();
  const type = isCodeTakenForVideo(name, given) ? mediaTypeFromName(name) : given;
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("text/") || TEXT_APPLICATION_TYPES.has(type) || type.endsWith("+json")) return "text";
  return "other";
}
