import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { TreeRow } from "@otterflo/ui/components/tree";
import { ArrowUpRight01Icon, BubbleChatIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { FromChatsToken } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { createStorageClient, type StorageClient } from "@/lib/storage/client";
import { useOpenItem } from "@/shell/use-open-item";
import type { StorageNode } from "@/lib/storage/types";
import { chatsApi } from "@/features/chats/api";
import { ChatFileCard, useObjectUrl } from "@/features/chats/chat-file-chip";
import { isImageType } from "@/features/chats/uploads";
import { FolderIcon } from "./file-icon";
import { CHAT_FILE_DRAG_TYPE, encodeDraggedChatFile, FROM_CHATS, fromChatsFolders, type FromChatsFolder } from "./my-files";
import { NodeIcon } from "./node-icon";

/*
 * From chats (contracts/product-api.md, "From chats"): inside My files, one folder per chat the
 * person reads that has pasted or dropped files, drawn from `POST /v1/workspaces/:id/from-chats-token`
 * and read with its token, never written. Read again when Files opens it and every 2 minutes.
 * A file opens its card (Download, Save to Files); dragging one into a folder copies it.
 */

const EVERY_TWO_MINUTES = 2 * 60_000;

/** The From chats reader of each workspace while Files shows it: for a drop into a folder, and a drop into the composer. */
const readers = new Map<string, StorageClient>();

/** The client that reads From chats' files in a workspace, while Files has it open. */
export function fromChatsStorage(workspaceId: string): StorageClient | null {
  return readers.get(workspaceId) ?? null;
}

/** A storage client over a token the API gave, asking for a new one when it is turned down. */
function clientFor(answer: FromChatsToken, refresh: () => void): StorageClient {
  const expiresAt = Date.parse(answer.expiresAt);
  return createStorageClient({
    tokens: {
      getToken: async () => ({ token: answer.token, storageUrl: answer.storageUrl.replace(/\/+$/, ""), expiresAt, refreshAt: expiresAt - 60_000 }),
      invalidate: () => refresh(),
    },
  });
}

/** The chats with files the person reads, their files, and the reader: while `enabled` (My files open). */
export function useFromChats(workspaceId: string, enabled: boolean) {
  const token = useQuery({
    queryKey: ["from-chats", workspaceId],
    queryFn: () => chatsApi.fromChatsToken(workspaceId),
    enabled,
    staleTime: 60_000,
    refetchInterval: enabled ? EVERY_TWO_MINUTES : false,
  });
  const answer = token.data;
  const storage = useMemo(() => (answer ? clientFor(answer, () => void token.refetch()) : null), [answer, token.refetch]);
  useEffect(() => {
    if (!storage) return;
    readers.set(workspaceId, storage);
    return () => {
      if (readers.get(workspaceId) === storage) readers.delete(workspaceId);
    };
  }, [workspaceId, storage]);
  const tree = useQuery({
    queryKey: ["from-chats-tree", workspaceId, answer?.token ?? null],
    queryFn: () => storage!.getTree(),
    enabled: enabled && storage !== null && (answer?.chats.length ?? 0) > 0,
    staleTime: 60_000,
  });
  const folders = useMemo(() => fromChatsFolders(answer?.chats ?? [], tree.data?.nodes ?? []), [answer, tree.data]);
  return { folders, storage, loading: token.isLoading };
}

/** My files' square: the person's own avatar, where team folders have their team's square. */
export function MyFilesSquare({ size = 16 }: { size?: number }) {
  const { me } = useActiveWorkspace();
  return (
    <Avatar aria-hidden className="rounded-[4px]" style={{ width: size, height: size }}>
      <AvatarFallback className="rounded-[4px] bg-primary text-[8px] leading-none font-semibold text-primary-foreground">{initials(me.user.name).slice(0, 1)}</AvatarFallback>
    </Avatar>
  );
}

/**
 * From chats' rows, first in an open My files: the folder, and when open, each chat's folder with
 * its files. Read-only: no rename, move, delete or upload here.
 */
export function FromChatsRows({ workspaceId, depth }: { workspaceId: string; depth: number }) {
  const [open, setOpen] = useState(false);
  const [openChats, setOpenChats] = useState<ReadonlySet<string>>(() => new Set());
  const { folders, storage, loading } = useFromChats(workspaceId, true);
  const toggleChat = (chatId: string) =>
    setOpenChats((previous) => {
      const next = new Set(previous);
      if (!next.delete(chatId)) next.add(chatId);
      return next;
    });
  return (
    <>
      <TreeRow
        data-from-chats=""
        depth={depth}
        expanded={open}
        icon={<HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.5} />}
        title="Files pasted and dropped into your chats. Copy one out to change it."
        onToggle={() => setOpen(!open)}
        onClick={() => setOpen(!open)}
      >
        {FROM_CHATS}
      </TreeRow>
      {open && !loading && folders.length === 0 ? (
        <TreeRow depth={depth + 1} className="text-muted-foreground">
          <span className="truncate text-xs">Files pasted into your chats show here</span>
        </TreeRow>
      ) : null}
      {open
        ? folders.map((folder) => (
            <ChatFolderRows key={folder.chat.chatId} folder={folder} storage={storage} depth={depth + 1} open={openChats.has(folder.chat.chatId)} onToggle={() => toggleChat(folder.chat.chatId)} />
          ))
        : null}
    </>
  );
}

function ChatFolderRows({ folder, storage, depth, open, onToggle }: { folder: FromChatsFolder; storage: StorageClient | null; depth: number; open: boolean; onToggle: () => void }) {
  const opener = useOpenItem();
  const { chat } = folder;
  const visit = (node: StorageNode, level: number): React.ReactNode => (
    <ChatFileRow key={node.id} node={node} chatId={chat.chatId} chatName={chat.folderName} storage={storage} depth={level}>
      {node.kind === "folder" ? (folder.children.get(node.id) ?? []).map((child) => visit(child, level + 1)) : null}
    </ChatFileRow>
  );
  return (
    <>
      <TreeRow
        data-from-chat={chat.chatId}
        depth={depth}
        expanded={open}
        icon={<FolderIcon />}
        title={chat.folderName}
        onToggle={onToggle}
        onClick={onToggle}
        trailing={
          <button
            type="button"
            aria-label={`Open the chat ${chat.folderName}`}
            title="Open chat"
            className="hidden size-4 items-center justify-center rounded-[4px] text-muted-foreground outline-none group-hover/tree-row:flex hover:text-foreground focus-visible:flex"
            onClick={(event) => {
              event.stopPropagation();
              // Beside the files, here in Files (shell/open-item.ts).
              opener.open({ kind: "chat", chat: { id: chat.chatId, title: chat.title } });
            }}
          >
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} className="size-3" />
          </button>
        }
      >
        {chat.folderName}
      </TreeRow>
      {open ? folder.top.map((node) => visit(node, depth + 1)) : null}
    </>
  );
}

/** A file (or folder) in a chat's folder: a file opens its card and drags out as a copy. */
function ChatFileRow({
  node,
  chatId,
  chatName,
  storage,
  depth,
  children,
}: {
  node: StorageNode;
  chatId: string;
  chatName: string;
  storage: StorageClient | null;
  depth: number;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const file = { name: node.name, size: node.size ?? null, mediaType: node.mediaType ?? null };
  const image = node.kind === "file" && isImageType(node.mediaType ?? "") && (node.size ?? 0) <= 8_000_000;
  const thumbnail = useObjectUrl(open && image ? storage : null, node.id);
  if (node.kind === "folder") {
    return (
      <>
        <TreeRow depth={depth} icon={<FolderIcon />} title={node.name}>
          {node.name}
        </TreeRow>
        {children}
      </>
    );
  }
  const onDragStart = (event: DragEvent) => {
    event.dataTransfer.setData(CHAT_FILE_DRAG_TYPE, encodeDraggedChatFile({ nodeId: node.id, name: node.name, chatId, mediaType: node.mediaType ?? null }));
    event.dataTransfer.effectAllowed = "copy";
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        nativeButton={false}
        render={
          <TreeRow
            data-chat-file={node.id}
            depth={depth}
            icon={<NodeIcon name={node.name} mediaType={node.mediaType} role="file" />}
            title={node.name}
            draggable
            onDragStart={onDragStart}
          />
        }
      >
        {node.name}
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-72 gap-0 p-0">
        {open ? <ChatFileCard storage={storage} nodeId={node.id} file={file} thumbnail={thumbnail} where={`in ${chatName}`} onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}
