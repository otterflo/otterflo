import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useUndoChange } from "@/features/changes/undo-change";
import { useObjectUrl } from "@/features/chats/chat-file-chip";
import { openHere } from "@/features/chats/item-cards/item-card";
import { useChatFiles } from "@/features/chats/use-chat-files";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { changeOfDone, chatOfFilesPath, openItemOf, PREVIEW_BYTES, type DoneAction, type DoneImage, type DoneItem } from "./done-actions";

type UndoState = "idle" | "undoing" | "undone";

/**
 * One thing an agent did on its own (`action.done`): "Restored pricing.md to version 12 · Undo". Once
 * Undo worked the line says "Undone". Undo itself says what it did, or why it couldn't
 * (features/changes). What isn't a file is a link in its line: "Made a routine: Weekly bug digest".
 */
export function DoneLine({ action, canUndo, className }: { action: DoneAction; canUndo: boolean; className?: string }) {
  const { undo } = useUndoChange();
  const [state, setState] = useState<UndoState>("idle");
  const change = changeOfDone(action);

  const onUndo = async () => {
    if (!change || state !== "idle") return;
    setState("undoing");
    // Its message can put the change back: then there is something to undo here again.
    const { undone, gone } = await undo([change], { whileWorking: true, onSettled: (isUndone) => setState(isUndone ? "undone" : "idle") });
    if (undone.length + gone.length === 0) setState("idle");
  };

  // An image it made shows small under the line (until it is undone); the caller's padding then holds both.
  const preview = action.image && state !== "undone" ? action.image : null;
  const line = (
    <span className={cn("flex min-h-6 min-w-0 items-center gap-2 text-xs text-muted-foreground", !preview && className)}>
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
      <span dir="auto" className="min-w-0 truncate" title={action.path ?? undefined}>
        {action.text}
        {action.item ? (
          <>
            : <ItemLink item={action.item} />
          </>
        ) : null}
      </span>
      {state === "undone" ? (
        <span className="shrink-0">· Undone</span>
      ) : change && canUndo ? (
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
            onClick={() => void onUndo()}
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

function ItemLink({ item }: { item: DoneItem }) {
  const { href, open } = useOpenItem();
  const opens = openItemOf(item);
  return (
    <a href={href(opens)} onClick={(event) => openHere(event, () => open(opens))} className="text-inherit no-underline outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline">
      {item.name}
    </a>
  );
}

/**
 * An image an agent made (generate_image, contracts/model-routing.md, "Images"), small under its line,
 * or as large as `className` lets it: read with the workspace's files, or the chat's own files' token for
 * an image saved there. Nothing shows while it loads, when it is large, or when it can't be read.
 */
export function GeneratedImage({ image, path, name, className = "mt-1 mb-0.5 ml-5.5 max-h-36 max-w-56 rounded-md border-border" }: { image: DoneImage; path: string | null; name: string; className?: string }) {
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
      className={cn("h-auto w-auto border bg-muted object-contain", className)}
    />
  );
}
