import { isApiError } from "@/lib/http/errors";
import { mediaTypeFromName } from "@/lib/files/media-types";
import type { StorageClient } from "@/lib/storage/client";
import { nextFreeName } from "@/lib/tree/names";
import { uploadErrorText, type UploadAction } from "./uploads";

/*
 * Uploads the composer's pasted and dropped files into the chat's own files (contracts/
 * product-api.md, "Pasting and dropping files into a message"): its private root, with the chat's
 * files token, never the Files tree. A name taken in the chat gets " 2", " 3"…; each file's
 * progress goes to its chip. No React here; draft-uploads.ts holds one for each workspace.
 */

/** The chat's files, as the uploader uses them (chat-files.ts). */
export interface ChatFilesTarget {
  storage: Pick<StorageClient, "uploadFile" | "deleteNode">;
  rootId(): Promise<string>;
}

export interface ChatUploaderDeps {
  /** The chat's files: the chat is made first when the composer has none yet. */
  files: () => Promise<ChatFilesTarget>;
  dispatch: (action: UploadAction) => void;
}

/** How many names to try when the chat already has one (or another tab takes it at the same moment). */
const NAME_TRIES = 50;

export function createChatUploader(deps: ChatUploaderDeps) {
  /** Uploads one file under a free name; its chip follows. Resolves when it's done or failed. */
  async function upload(key: string, file: File, signal: AbortSignal): Promise<void> {
    try {
      const files = await deps.files();
      const parentId = await files.rootId();
      const taken = new Set<string>();
      for (let attempt = 0; ; attempt++) {
        const name = attempt === 0 ? file.name : nextFreeName(file.name, (candidate) => candidate === file.name || taken.has(candidate));
        try {
          const result = await files.storage.uploadFile({
            parentId,
            name,
            body: file,
            mediaType: file.type || mediaTypeFromName(name),
            signal,
            onProgress: (progress) => deps.dispatch({ type: "progress", key, progress }),
          });
          deps.dispatch({ type: "done", key, nodeId: result.node.id, name: result.node.name });
          return;
        } catch (error) {
          if (isApiError(error, "name_taken") && attempt < NAME_TRIES) {
            taken.add(name);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      // A chip removed while it uploaded: nothing to say.
      if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      deps.dispatch({ type: "failed", key, error: uploadErrorText(error) });
    }
  }

  /** A chip removed before sending: its file goes from the chat's files (best effort). */
  async function discard(nodeId: string): Promise<void> {
    try {
      const files = await deps.files();
      await files.storage.deleteNode(nodeId);
    } catch {
      // Left in the chat's files, which only its readers can open.
    }
  }

  return { upload, discard };
}

export type ChatUploader = ReturnType<typeof createChatUploader>;
