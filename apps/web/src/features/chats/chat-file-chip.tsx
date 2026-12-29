import { useEffect, useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Download01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ChatFile } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { findChild, getNode } from "@/lib/tree/tree-state";
import { FolderMark } from "@/features/files/folder-mark";
import { NodeIcon } from "@/features/files/node-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { copyToFiles, saveTargets, type SaveTarget } from "./chat-files";
import type { StorageClient } from "@/lib/storage/client";
import { isImageType, sizeLabel } from "./uploads";
import { useChatFiles } from "./use-chat-files";

/*
 * A pasted or dropped file on a message (contracts/product-api.md, "Pasting and dropping files
 * into a message"): it belongs to the chat, so every reader of the chat opens it, with the chat's
 * files token. The chip shows a thumbnail for an image; clicking it shows the file, Download, and
 * "Save to Files", which copies it into a folder the person picks.
 */

/** Images up to this size show as a thumbnail; bigger ones show their icon. */
const THUMBNAIL_BYTES = 8_000_000;

export function ChatFileChip({ chatId, nodeId, file, align = "start" }: { chatId: string; nodeId: string; file: ChatFile; align?: "start" | "end" }) {
  const files = useChatFiles(chatId);
  const image = isImageType(file.mediaType ?? "") && (file.size ?? 0) <= THUMBNAIL_BYTES;
  const thumbnail = useObjectUrl(image ? (files?.storage ?? null) : null, nodeId);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-chat-file={nodeId}
            title={file.size === null ? file.name : `${file.name} · ${sizeLabel(file.size)}`}
            className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:bg-accent"
          />
        }
      >
        {thumbnail ? (
          <img src={thumbnail} alt="" className="size-4 shrink-0 rounded-[3px] object-cover" />
        ) : (
          <NodeIcon name={file.name} mediaType={file.mediaType} role="file" className="size-3.5 shrink-0" />
        )}
        <span className="truncate">{file.name}</span>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-72 gap-0 p-0">
        {open ? <ChatFileCard storage={files?.storage ?? null} nodeId={nodeId} file={file} thumbnail={thumbnail} onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * A chat file's card: the file, Download, and "Save to Files". `storage` reads it: the chat's
 * files token on a message, the From chats token in Files.
 */
export function ChatFileCard({
  storage,
  nodeId,
  file,
  thumbnail,
  onDone,
  where = "in this chat",
}: {
  storage: Pick<StorageClient, "getContent"> | null;
  nodeId: string;
  file: ChatFile;
  thumbnail: string | null;
  onDone: () => void;
  /** Where it is, under its name: "in this chat" on a message, the chat's name in From chats. */
  where?: string;
}) {
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const canWrite = useCanWrite();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"download" | "save" | null>(null);
  const targets = useMemo(() => saveTargets(tree, canWrite, query), [tree, canWrite, query]);

  const download = async () => {
    if (!storage) return;
    setBusy("download");
    try {
      const { blob } = await storage.getContent(nodeId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      onDone();
    } catch (error) {
      toast.error(`Couldn't download “${file.name}”`, { description: chatFileMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const save = async (target: SaveTarget) => {
    if (!storage || !session) return;
    setBusy("save");
    try {
      const saved = await copyToFiles({
        from: storage,
        to: session.storage,
        nodeId,
        name: file.name,
        folderId: target.id,
        taken: (name) => Boolean(findChild(session.tree.getState(), target.id, name)),
      });
      toast.success(`Saved “${saved.name}” to ${target.path.slice(1)}`);
      onDone();
    } catch (error) {
      toast.error(`Couldn't save “${file.name}” to Files`, { description: chatFileMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col">
      {thumbnail ? (
        <div className="flex max-h-48 justify-center overflow-hidden rounded-t-[inherit] border-b border-border bg-muted">
          <img src={thumbnail} alt={file.name} className="max-h-48 object-contain" />
        </div>
      ) : null}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{file.name}</span>
          <span className="text-xs text-muted-foreground">{file.size === null ? where.charAt(0).toUpperCase() + where.slice(1) : `${sizeLabel(file.size)} · ${where}`}</span>
        </div>
        <Button variant="outline" size="sm" disabled={!storage || busy !== null} onClick={() => void download()}>
          <HugeiconsIcon icon={Download01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Download
        </Button>
      </div>
      <div className="flex flex-col gap-1.5 border-t border-border px-3 pt-2.5 pb-3">
        <span className="text-xs font-medium text-foreground">Save to Files</span>
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a folder" aria-label="Find a folder" className="h-7 text-xs" />
        <div role="list" aria-label="Folders" className="-mx-1 flex max-h-44 flex-col overflow-y-auto">
          {targets.length === 0 ? (
            <span className="px-1 py-1.5 text-xs text-muted-foreground">{query ? "No folder by that name" : "No folder you can change"}</span>
          ) : (
            targets.map((target) => {
              const folder = getNode(tree, target.id);
              return (
                <button
                  key={target.id}
                  type="button"
                  role="listitem"
                  disabled={!storage || busy !== null}
                  onClick={() => void save(target)}
                  className={cn(
                    "flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-1 text-left text-xs text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:text-muted-foreground",
                  )}
                >
                  {folder ? <FolderMark folder={folder} state={tree} size="xs" /> : null}
                  <span className="truncate">{target.path.slice(1)}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/** A file's content as a blob URL while mounted (for a thumbnail), read with the chat's token. */
export function useObjectUrl(storage: Pick<StorageClient, "getContent"> | null, nodeId: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!storage || typeof URL.createObjectURL !== "function") return;
    let made: string | null = null;
    let live = true;
    storage
      .getContent(nodeId)
      .then(({ blob }) => {
        if (!live) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [storage, nodeId]);
  return url;
}

function chatFileMessage(error: unknown): string {
  if (isApiError(error, "forbidden")) return "You can read this folder, not change it.";
  if (isApiError(error, "not_found")) return "It isn't in the chat anymore.";
  if (isApiError(error, "plan_limit")) return "The workspace's storage is full.";
  if (isApiError(error, "too_large")) return "That file is too large.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
