import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { chatsApi } from "@/features/chats/api";
import { knowsChatFocus, type ChatWithFocus } from "@/features/chats/focus-api";
import { sendInNewChat } from "@/features/chats/new-chat-text";
import { titleFromMessage } from "@/features/chats/timeline";
import { useFileActions } from "@/features/files/use-file-actions";
import { filesStore } from "@/features/files/files-store";
import { isPageTab } from "@/features/files/page-tabs";
import { useLayoutState } from "@/shell/layout-store";

/*
 * What the ask box sends: a new chat whose first message is the person's words, through the chat
 * panel's own start (features/chats/new-chat-text.ts: the agent, model and place it would pick for
 * a message typed there). A teamspace's scope attaches its folder, so the agent works there, and on
 * a server with chat focus the chat is focused on that teamspace (its Focus chip shows it); files
 * picked with + are uploaded to the person's Private folder first and attached too. The chat is
 * made first, named from the words, and opens in Home's center (`/w/{ws}?chat=`), so the person
 * stays in Home: a file opened from it opens in the panel beside it (the founder's rule,
 * 2026-12-07: something opens in the tab you're in when that tab can show it). From a teamspace's
 * page, a tab in Home's workbench, the chat opens beside that tab. It is listed in Chats as any
 * chat is.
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
  const queryClient = useQueryClient();
  const { workspace } = useActiveWorkspace();
  const actions = useFileActions();
  const chatPanel = useLayoutState().panels.find((panel) => panel.id === "chat");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [starting, setStarting] = useState(false);

  return {
    text,
    setText,
    files,
    uploading: uploading || starting,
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
      if (!words || uploading || starting) return;
      setStarting(true);
      // The scope's teamspace becomes the chat's focus where the server knows chat focus (its chats carry `focus`).
      const focusId = folderId && knowsChatFocus(queryClient.getQueryData<ChatWithFocus[]>(queryKeys.chats(workspace.id))) ? folderId : null;
      chatsApi
        .createChat(workspace.id, titleFromMessage(words), focusId ? { focusId } : {})
        .then((chat) => {
          sendInNewChat({ chatId: chat.id, text: words, attachments: askAttachments(folderId, files) });
          setText("");
          setFiles([]);
          void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspace.id) });
          if (isPageTab(filesStore(workspace.id).getSnapshot().tabs.active)) {
            // A teamspace's tab: the chat beside it, the column shown if it was hidden.
            if (chatPanel && !chatPanel.open) chatPanel.toggle();
            void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, ask: undefined, chat: chat.id }) } as never);
          } else void navigate({ ...at.home(), search: { chat: chat.id } as never });
        })
        .catch((error: unknown) => toast.error("Couldn't start the chat", { description: error instanceof Error ? error.message : undefined }))
        .finally(() => setStarting(false));
    },
  };
}
