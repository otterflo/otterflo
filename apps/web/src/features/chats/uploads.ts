import { isApiError } from "@/lib/http/errors";

/*
 * Files from outside the workspace in the composer (contracts/product-api.md, "Pasting and
 * dropping files into a message"): an image pasted from the clipboard, any files dropped from the
 * desktop. Each is uploaded into the chat's own files (chat-uploader.ts), never the Files tree, and
 * rides along like any attached file. Plain functions here, so paste, drop and the chips' states are tested without a
 * browser; use-chat-uploads.ts does the uploading.
 */

/** At most this many files per message, counting pasted and dropped ones (contracts/product-api.md). */
export const MAX_ATTACHMENTS = 20;

/** The image types a paste takes, with the extension a pasted image gets. */
export const PASTE_IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** The part of a DataTransferItem that paste and drop read. */
export interface TransferItemLike {
  kind: string;
  type: string;
  getAsFile(): File | null;
  webkitGetAsEntry?(): { isDirectory: boolean } | null;
}

/** The part of a DataTransfer (a paste's clipboardData, a drop's dataTransfer) read here. */
export interface TransferLike {
  items?: ArrayLike<TransferItemLike> | null;
  files?: ArrayLike<File> | null;
  types?: readonly string[] | null;
}

const two = (n: number) => String(n).padStart(2, "0");

/** "Pasted image 2026-11-30 at 18.42.07.png", in the person's local time. */
export function pastedImageName(at: Date, type: string): string {
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const time = `${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return `Pasted image ${day} at ${time}.${PASTE_IMAGE_TYPES[type] ?? "png"}`;
}

/** A clipboard's own name for an image it made itself ("image.png"), not a copied file's. */
const GENERIC_NAME = /^(image|blob|untitled)?\.?(png|jpe?g|gif|webp)?$/i;

/**
 * The images a paste carries (screenshots, copied images), named for when they were pasted unless
 * they came with a name of their own (a copied file). Anything else on the clipboard is left to the
 * text field.
 */
export function imagesFromPaste(data: TransferLike | null | undefined, now: Date): File[] {
  const images: File[] = [];
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind !== "file" || !(item.type in PASTE_IMAGE_TYPES)) continue;
    const file = item.getAsFile();
    if (!file) continue;
    const name = file.name && !GENERIC_NAME.test(file.name) ? file.name : pastedImageName(now, item.type);
    images.push(name === file.name ? file : new File([file], name, { type: item.type, lastModified: file.lastModified }));
  }
  return images;
}

/** Whether a drag carries files from outside (not text, not a file dragged within the app). */
export function carriesFiles(types: readonly string[] | null | undefined): boolean {
  return Boolean(types && Array.from(types).includes("Files"));
}

/** A drop's files; folders aren't uploaded, and are counted so the composer can say so. */
export function filesFromDrop(data: TransferLike | null | undefined): { files: File[]; folders: number } {
  const items = Array.from(data?.items ?? []);
  if (items.length === 0) return { files: Array.from(data?.files ?? []), folders: 0 };
  const files: File[] = [];
  let folders = 0;
  for (const item of items) {
    if (item.kind !== "file") continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      folders += 1;
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return { files, folders };
}

/** As many as fit in `room`; the rest are refused (counted, never uploaded). */
export function admit<T>(room: number, items: readonly T[]): { taken: T[]; refused: number } {
  const fits = Math.max(0, room);
  return { taken: items.slice(0, fits), refused: Math.max(0, items.length - fits) };
}

/** What the composer says when some files weren't added; null when all were. */
export function refusalNote(refused: number, folders: number): string | null {
  const parts: string[] = [];
  if (refused > 0)
    parts.push(`At most ${MAX_ATTACHMENTS} files a message: ${refused === 1 ? "1 file wasn't" : `${refused} files weren't`} added.`);
  if (folders > 0)
    parts.push(folders === 1 ? "A folder can't be added this way: drop the files in it." : `${folders} folders can't be added this way: drop the files in them.`);
  return parts.length ? parts.join(" ") : null;
}

/** The storage service's refusal, in plain words, for a chip that failed. */
export function uploadErrorText(error: unknown): string {
  if (isApiError(error, "plan_limit")) return "Your workspace's storage is full, so this file wasn't uploaded. Delete files or change the plan.";
  if (isApiError(error, "too_large")) return "This file is too large to upload.";
  if (isApiError(error, "forbidden")) return "You can't add files to this chat, so this file wasn't uploaded.";
  if (isApiError(error, "network_error")) return "The upload didn't get through. Check your connection and try again.";
  if (error instanceof Error && error.message) return error.message;
  return "This file wasn't uploaded. Try again.";
}

export const isImageType = (type: string) => type in PASTE_IMAGE_TYPES;

// ---------------------------------------------------------------- the chips' states

export interface ChatUpload {
  key: string;
  /** The name it is uploaded under (a free one in the folder, once known). */
  name: string;
  size: number;
  type: string;
  /** An object URL for an image's thumbnail; null for other files. */
  preview: string | null;
  status: "uploading" | "done" | "failed";
  /** 0 to 1. */
  progress: number;
  nodeId: string | null;
  error: string | null;
}

export type UploadAction =
  | { type: "add"; uploads: ChatUpload[] }
  | { type: "progress"; key: string; progress: number }
  | { type: "done"; key: string; nodeId: string; name: string }
  | { type: "failed"; key: string; error: string }
  | { type: "remove"; key: string }
  | { type: "clear" };

export function uploadsReducer(state: ChatUpload[], action: UploadAction): ChatUpload[] {
  const update = (key: string, change: Partial<ChatUpload>) =>
    state.map((upload) => (upload.key === key && upload.status === "uploading" ? { ...upload, ...change } : upload));
  switch (action.type) {
    case "add":
      return [...state, ...action.uploads];
    case "progress":
      return update(action.key, { progress: Math.max(0, Math.min(1, action.progress)) });
    case "done":
      return update(action.key, { status: "done", progress: 1, nodeId: action.nodeId, name: action.name });
    case "failed":
      return update(action.key, { status: "failed", error: action.error });
    case "remove":
      return state.filter((upload) => upload.key !== action.key);
    case "clear":
      return [];
  }
}

export const uploadsPending = (uploads: readonly ChatUpload[]) => uploads.some((upload) => upload.status === "uploading");
export const uploadedIds = (uploads: readonly ChatUpload[]) =>
  uploads.flatMap((upload) => (upload.status === "done" && upload.nodeId ? [upload.nodeId] : []));

/** "1.2 MB", "340 KB", for a chip's title. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}
