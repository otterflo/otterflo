import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { chatsApi } from "./api";
import { type ChatFiles, createChatFiles } from "./chat-files";
import { createChatUploader } from "./chat-uploader";
import { type ChatUpload, isImageType, uploadsReducer } from "./uploads";

/** Uploads at once per composer; more wait their turn. */
const AT_ONCE = 3;

/**
 * The composer's pasted and dropped files: their chips' states, and the uploads behind them into
 * the chat's own files (chat-uploader.ts). `chatFor` gives the chat's id, making the chat first
 * when the composer has none yet. A new `draftKey` (another chat) starts empty; a removed chip
 * stops its upload, or takes its file out of the chat's files.
 */
export function useChatUploads(draftKey: string, chatFor: (() => Promise<string>) | null) {
  const [uploads, dispatch] = useReducer(uploadsReducer, []);
  const latest = useRef({ chatFor, uploads });
  latest.current = { chatFor, uploads };

  const files = useRef<ChatFiles | null>(null);
  const uploader = useMemo(
    () =>
      createChatUploader({
        files: async () => {
          const chatFor = latest.current.chatFor;
          if (!chatFor) throw new Error("Files can't be added here.");
          const chatId = await chatFor();
          if (files.current?.chatId !== chatId) {
            files.current?.dispose();
            files.current = createChatFiles(chatId, chatsApi.chatFilesToken);
          }
          return files.current;
        },
        dispatch,
      }),
    [],
  );
  useEffect(() => () => files.current?.dispose(), []);

  const controllers = useRef(new Map<string, AbortController>());
  const previews = useRef(new Map<string, string>());
  const queue = useRef<Array<{ key: string; file: File }>>([]);
  const running = useRef(0);

  const pump = useCallback(() => {
    while (running.current < AT_ONCE && queue.current.length > 0) {
      const next = queue.current.shift()!;
      const controller = controllers.current.get(next.key);
      if (!controller || controller.signal.aborted) continue;
      running.current += 1;
      void uploader.upload(next.key, next.file, controller.signal).finally(() => {
        running.current -= 1;
        controllers.current.delete(next.key);
        pump();
      });
    }
  }, [uploader]);

  const add = useCallback(
    (added: readonly File[]) => {
      if (added.length === 0) return;
      const chips: ChatUpload[] = added.map((file) => {
        const key = crypto.randomUUID();
        const preview = isImageType(file.type) && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
        if (preview) previews.current.set(key, preview);
        controllers.current.set(key, new AbortController());
        queue.current.push({ key, file });
        return { key, name: file.name, size: file.size, type: file.type, preview, status: "uploading", progress: 0, nodeId: null, error: null };
      });
      dispatch({ type: "add", uploads: chips });
      pump();
    },
    [pump],
  );

  const forget = useCallback((key: string) => {
    controllers.current.get(key)?.abort();
    controllers.current.delete(key);
    const preview = previews.current.get(key);
    if (preview) URL.revokeObjectURL(preview);
    previews.current.delete(key);
  }, []);

  /** Takes a chip away: an upload still going stops; one that finished leaves the chat's files. */
  const remove = useCallback(
    (key: string) => {
      const upload = latest.current.uploads.find((item) => item.key === key);
      forget(key);
      queue.current = queue.current.filter((item) => item.key !== key);
      dispatch({ type: "remove", key });
      if (upload?.status === "done" && upload.nodeId) void uploader.discard(upload.nodeId);
    },
    [forget, uploader],
  );

  /** After the message went: the chips go, their files stay with the chat. */
  const clear = useCallback(() => {
    for (const key of new Set([...previews.current.keys(), ...controllers.current.keys()])) forget(key);
    queue.current = [];
    dispatch({ type: "clear" });
  }, [forget]);

  // Another chat starts empty; leaving the page stops what is still going.
  useEffect(() => clear, [draftKey, clear]);

  return { uploads, add, remove, clear };
}
