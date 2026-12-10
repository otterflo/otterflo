import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { instructionKeys, instructionsApi } from "@/features/instructions/api";
import { useFileActions } from "@/features/files/use-file-actions";
import { useObjectUrl } from "@/features/chats/chat-file-chip";
import { useChatFiles } from "@/features/chats/use-chat-files";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { chatOfFilesPath, PREVIEW_BYTES, undoDone, type DoneAction, type DoneImage, type UndoDeps } from "./done-actions";

type UndoState = "idle" | "undoing" | "undone";

/**
 * One thing an agent did on its own that can be undone (`action.done`): "Restored pricing.md to
 * version 12 · Undo". Undo is for the person the run works for, as its cards are; once it worked
 * the line says "Undone". A failed Undo says why in a toast.
 */
export function DoneLine({ action, canUndo, className }: { action: DoneAction; canUndo: boolean; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const files = useFileActions();
  const queryClient = useQueryClient();
  const [state, setState] = useState<UndoState>("idle");
  const deps: UndoDeps = {
    restore: (nodeId, version) => files.restore(nodeId, version),
    remove: (nodeId) => files.remove(nodeId),
    restoreInstructions: async (version) => {
      await instructionsApi.restore(workspace.id, "workspace", version);
      void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
    },
  };

  const undo = () => {
    if (!action.undo || state !== "idle") return;
    setState("undoing");
    undoDone(action.undo, deps)
      .then((done) => setState(done ? "undone" : "idle"))
      .catch((error: unknown) => {
        setState("idle");
        toast.error("Couldn't undo it", { description: error instanceof Error ? error.message : undefined });
      });
  };

  // An image it made shows small under the line (until it is undone); the caller's padding then holds both.
  const preview = action.image && state !== "undone" ? action.image : null;
  const line = (
    <span className={cn("flex min-h-6 min-w-0 items-center gap-2 text-xs text-muted-foreground", !preview && className)}>
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate" title={action.path ?? undefined}>
        {action.text}
      </span>
      {state === "undone" ? (
        <span className="shrink-0">· Undone</span>
      ) : action.undo && canUndo ? (
        <>
          <span aria-hidden className="shrink-0">
            ·
          </span>
          <Button
            variant="link"
            size="sm"
            className="h-auto shrink-0 px-0 text-xs font-normal"
            disabled={state === "undoing"}
            aria-label={`Undo: ${action.text}`}
            onClick={undo}
          >
            Undo
          </Button>
        </>
      ) : null}
    </span>
  );
  if (!preview) return line;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {line}
      <GeneratedImage image={preview} path={action.path} name={action.text.replace(/^Generated /, "")} />
    </div>
  );
}

/**
 * An image an agent made (generate_image, contracts/model-routing.md, "Images"), small under its line:
 * read with the workspace's files, or the chat's own files' token for an image saved there. Nothing
 * shows while it loads, when it is large, or when it can't be read.
 */
function GeneratedImage({ image, path, name }: { image: DoneImage; path: string | null; name: string }) {
  const chatId = chatOfFilesPath(path);
  const chatFiles = useChatFiles(chatId);
  const workspace = useWorkspaceStorage();
  const storage = chatId ? (chatFiles?.storage ?? null) : (workspace?.storage ?? null);
  const url = useObjectUrl(image.size <= PREVIEW_BYTES ? storage : null, image.nodeId);
  if (!url) return null;
  return (
    <img
      src={url}
      alt={name}
      width={image.width ?? undefined}
      height={image.height ?? undefined}
      data-generated-image={image.nodeId}
      className="mt-1 mb-0.5 ml-5.5 h-auto max-h-36 w-auto max-w-56 rounded-md border border-border bg-muted object-contain"
    />
  );
}
