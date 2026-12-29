import { chatsApi } from "./api";
import { createChatFiles } from "./chat-files";
import { type ChatFilesTarget, createChatUploader } from "./chat-uploader";
import { draftsOf, type DraftStore } from "./drafts";
import { type ChatUpload, isImageType } from "./uploads";

/*
 * The files a message box takes from outside (pasted, dropped, picked with Upload), each uploaded
 * into its chat's own files (./chat-uploader.ts) while its chip in the draft follows. Like the drafts
 * they belong to, uploads live outside the boxes: they go on when the person changes chats, opens a
 * file or closes the box, and are there when they come back. Taking a chip away stops its upload, or
 * takes its file out of the chat's files.
 */

/** Uploads at once per draft; more wait their turn. */
const AT_ONCE = 3;

/** The chat that holds a draft's files, made first when there is none yet. */
export type ChatIdFor = () => Promise<string>;

export class DraftUploads {
  readonly #drafts: DraftStore;
  readonly #filesOf: (chatId: string) => ChatFilesTarget;
  /** One client per chat: its token is asked for once, and only while it is used (no timer). */
  readonly #files = new Map<string, ChatFilesTarget>();
  readonly #waiting = new Map<string, Array<{ key: string; file: File; chatFor: ChatIdFor }>>();
  readonly #going = new Map<string, AbortController>();
  readonly #running = new Map<string, number>();

  constructor(drafts: DraftStore, filesOf: (chatId: string) => ChatFilesTarget) {
    this.#drafts = drafts;
    this.#filesOf = filesOf;
  }

  #uploader(chatFor: ChatIdFor) {
    return createChatUploader({
      files: async () => {
        const chatId = await chatFor();
        const files = this.#files.get(chatId) ?? this.#filesOf(chatId);
        this.#files.set(chatId, files);
        return files;
      },
      dispatch: (action) => {
        if (action.type !== "add" && action.type !== "clear") this.#drafts.uploadChanged(action);
      },
    });
  }

  /** Starts uploading `added` for the draft; their chips are in it at once. */
  add(draftKey: string, added: readonly File[], chatFor: ChatIdFor): void {
    if (added.length === 0) return;
    const waiting = this.#waiting.get(draftKey) ?? [];
    this.#waiting.set(draftKey, waiting);
    const chips = added.map((file): ChatUpload => {
      const key = crypto.randomUUID();
      const preview = isImageType(file.type) && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
      this.#going.set(key, new AbortController());
      waiting.push({ key, file, chatFor });
      return { key, name: file.name, size: file.size, type: file.type, preview, status: "uploading", progress: 0, nodeId: null, error: null };
    });
    this.#drafts.addUploads(draftKey, chips);
    this.#pump(draftKey);
  }

  #pump(draftKey: string): void {
    const waiting = this.#waiting.get(draftKey) ?? [];
    while ((this.#running.get(draftKey) ?? 0) < AT_ONCE && waiting.length > 0) {
      const next = waiting.shift()!;
      const controller = this.#going.get(next.key);
      if (!controller || controller.signal.aborted) continue;
      this.#running.set(draftKey, (this.#running.get(draftKey) ?? 0) + 1);
      void this.#uploader(next.chatFor)
        .upload(next.key, next.file, controller.signal)
        .finally(() => {
          this.#running.set(draftKey, (this.#running.get(draftKey) ?? 1) - 1);
          this.#going.delete(next.key);
          this.#pump(draftKey);
        });
    }
  }

  /** Takes a chip away: an upload still going stops; one that finished leaves the chat's files. */
  remove(upload: ChatUpload, chatFor: ChatIdFor): void {
    this.#going.get(upload.key)?.abort();
    this.#going.delete(upload.key);
    this.#drafts.uploadChanged({ type: "remove", key: upload.key });
    if (upload.status === "done" && upload.nodeId) void this.#uploader(chatFor).discard(upload.nodeId);
  }
}

const engines = new WeakMap<DraftStore, DraftUploads>();

/** What uploads for the drafts of a workspace. */
export function uploadsOf(workspaceId: string): DraftUploads {
  const drafts = draftsOf(workspaceId);
  let engine = engines.get(drafts);
  if (!engine) engines.set(drafts, (engine = new DraftUploads(drafts, (chatId) => createChatFiles(chatId, chatsApi.chatFilesToken))));
  return engine;
}
