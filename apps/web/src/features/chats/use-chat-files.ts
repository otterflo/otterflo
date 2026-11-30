import { useEffect, useState } from "react";
import { chatsApi } from "./api";
import { type ChatFiles, createChatFiles } from "./chat-files";

/*
 * One chat-files client per chat on screen, shared by its messages' chips: the token is asked for
 * once, when a chip first reads a file, and dropped when the last chip goes.
 */

const shared = new Map<string, { files: ChatFiles; users: number }>();

function take(chatId: string): ChatFiles {
  let entry = shared.get(chatId);
  if (!entry) {
    entry = { files: createChatFiles(chatId, chatsApi.chatFilesToken), users: 0 };
    shared.set(chatId, entry);
  }
  entry.users += 1;
  return entry.files;
}

function give(chatId: string) {
  const entry = shared.get(chatId);
  if (!entry) return;
  entry.users -= 1;
  if (entry.users > 0) return;
  entry.files.dispose();
  shared.delete(chatId);
}

/** The chat's own files (pasted and dropped), while the caller is mounted. */
export function useChatFiles(chatId: string | null): ChatFiles | null {
  const [files, setFiles] = useState<ChatFiles | null>(null);
  useEffect(() => {
    if (!chatId) return;
    setFiles(take(chatId));
    return () => {
      setFiles(null);
      give(chatId);
    };
  }, [chatId]);
  return files?.chatId === chatId ? files : null;
}
