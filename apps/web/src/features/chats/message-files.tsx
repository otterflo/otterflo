import { useState, type ReactNode } from "react";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { FileRemoveIcon, HugeiconsIcon, LockKeyIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import type { ChatFile, Message } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileRole } from "@/features/files/display-name";
import { itemTitleOf } from "@/features/files/item-titles";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { useOpenItem } from "@/shell/use-open-item";
import { aboutThing } from "./about-words";
import { ChatFileChip } from "./chat-file-chip";
import { PlaceChip } from "./hidden-line";
import { openHere } from "./item-cards/item-card";

/*
 * The files on a person's message, under their words. One from the workspace is a card, as what an
 * agent changed is: it opens beside the chat. One pasted or dropped into the chat is the chat's own.
 */

interface Attachment {
  nodeId?: string;
  hidden?: boolean;
  name?: string | null;
  chatFile?: ChatFile;
  myFile?: ChatFile;
}

/** Cards that show at once; the rest wait behind "9 more files", so a message with twenty stays a message. */
const SHOWN = 3;

/** The files to draw: all but the one the message was about, which stands over its words already. */
export function filesOf(message: Pick<Message, "attachments" | "about">): Attachment[] {
  const about = aboutThing(message.about)?.nodeId ?? null;
  return (message.attachments as Attachment[]).filter((file) => about === null || file.nodeId !== about);
}

export function MessageFiles({
  message,
  align = "start",
  onOpen,
  className,
}: {
  message: Pick<Message, "chatId" | "attachments" | "about">;
  align?: "start" | "end";
  onOpen: (nodeId: string) => void;
  className?: string;
}) {
  const [all, setAll] = useState(false);
  const files = filesOf(message);
  if (files.length === 0) return null;
  const pasted = files.filter((file) => !file.hidden && file.nodeId && file.chatFile);
  const cards = files.filter((file) => !file.hidden && file.nodeId && !file.chatFile);
  const hidden = files.filter((file) => file.hidden || !file.nodeId);
  const shown = all || cards.length <= SHOWN + 1 ? cards : cards.slice(0, SHOWN);
  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-1.5", align === "end" && "max-w-[min(498px,85%)] items-end self-end", className)}>
      {pasted.length > 0 ? (
        <div className={cn("flex max-w-full flex-wrap gap-1.5", align === "end" && "justify-end")}>
          {pasted.map((file) => (
            <ChatFileChip key={file.nodeId} chatId={message.chatId} nodeId={file.nodeId!} file={file.chatFile!} align={align} />
          ))}
        </div>
      ) : null}
      {shown.map((file) => (
        <FileCard key={file.nodeId} chatId={message.chatId} nodeId={file.nodeId!} name={file.myFile?.name ?? null} onOpen={onOpen} />
      ))}
      {shown.length < cards.length ? (
        <div className={cn("text-[12px] leading-4 text-muted-foreground", QUIET_LINKS)}>
          <button type="button" className="outline-none" onClick={() => setAll(true)}>
            {cards.length - shown.length} more files
          </button>
        </div>
      ) : null}
      {hidden.map((file, index) => (
        <HiddenFile key={index} folder={file.name ?? null} />
      ))}
    </div>
  );
}

/** A file's own icon, else its kind's. */
export function NodeMark({ node, tree }: { node: TreeNode; tree: TreeState }) {
  const role = fileRole(node, tree);
  return <ItemIcon nodeId={iconNodeId(node, role)} size="sm" fallback={<NodeIcon name={node.name} mediaType={node.mediaType} role={role} nodeId={node.id} className="size-4" />} />;
}

/** A file of the workspace: a link to it, which a plain click opens beside the chat. */
function FileCard({ chatId, nodeId, name, onOpen }: { chatId: string; nodeId: string; name: string | null; onOpen: (nodeId: string) => void }) {
  const tree = useTreeState();
  const { href } = useOpenItem();
  const node = getNode(tree, nodeId);
  if (tree.loaded && !node) {
    return (
      <QuietLine icon={FileRemoveIcon}>
        <span>Deleted file</span>
      </QuietLine>
    );
  }
  return (
    <ThingCard
      icon={node ? <NodeMark node={node} tree={tree} /> : undefined}
      // Files by the names Files shows.
      title={node ? itemTitleOf(node, tree) : (name ?? "File")}
      render={<a href={href({ kind: "node", node: node ?? { id: nodeId, name } }, { chat: chatId })} onClick={(event) => openHere(event, () => onOpen(nodeId))} />}
    />
  );
}

/** A file the reader can't open: "A file in [Customer data]", or one from before sharing. */
export function HiddenFile({ folder }: { folder: string | null }) {
  return (
    <QuietLine icon={LockKeyIcon}>
      {folder ? (
        <>
          <span className="shrink-0">A file in</span>
          <PlaceChip place={{ name: folder, kind: "folder" }} className="min-w-0 shrink" />
        </>
      ) : (
        <span>A file you can't open</span>
      )}
    </QuietLine>
  );
}

function QuietLine({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <span className="flex min-h-5 max-w-full min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      {children}
    </span>
  );
}
