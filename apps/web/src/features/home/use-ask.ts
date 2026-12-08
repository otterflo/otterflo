import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { at } from "@/lib/links";
import { sendInNewChat } from "@/features/chats/new-chat-text";
import { useFileActions } from "@/features/files/use-file-actions";

/*
 * What the ask box sends: a new chat whose first message is the person's words, through the chat
 * panel's own start (features/chats/new-chat-text.ts: the agent, model and place it would pick for
 * a message typed there). A teamspace's scope attaches its folder, so the agent works there; files
 * picked with + are uploaded to the person's Private folder first and attached too. The chat opens
 * in Chats.
 */

export interface AskState {
  text: string;
  setText: (text: string) => void;
  files: ReadonlyArray<{ id: string; name: string }>;
  attach: (picked: File[]) => void;
  removeFile: (id: string) => void;
  uploading: boolean;
  /** Sends the words, scoped to `folderId` when given. */
  submit: (folderId: string | null) => void;
}

/** The attachments a message from the ask box carries: the scope's folder first, then the files. */
export function askAttachments(folderId: string | null, files: ReadonlyArray<{ id: string }>): string[] {
  const ids = [...(folderId ? [folderId] : []), ...files.map((file) => file.id)];
  return [...new Set(ids)].slice(0, 20);
}

export function useAsk(uploadFolderId: string | null): AskState {
  const navigate = useNavigate();
  const actions = useFileActions();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([]);
  const [uploading, setUploading] = useState(false);

  return {
    text,
    setText,
    files,
    uploading,
    attach: (picked) => {
      if (!uploadFolderId) return;
      setUploading(true);
      void actions
        .upload(uploadFolderId, picked)
        .then((nodes) => setFiles((previous) => [...previous, ...nodes.map((node) => ({ id: node.id, name: node.name }))]))
        .finally(() => setUploading(false));
    },
    removeFile: (id) => setFiles((previous) => previous.filter((file) => file.id !== id)),
    submit: (folderId) => {
      const words = text.trim();
      if (!words || uploading) return;
      sendInNewChat({ text: words, attachments: askAttachments(folderId, files) });
      setText("");
      setFiles([]);
      void navigate(at.chats());
    },
  };
}
