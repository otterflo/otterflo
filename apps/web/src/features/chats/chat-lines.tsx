import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { ArrowUp01Icon, Clock01Icon, HugeiconsIcon, LockKeyIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ChatFile, Message } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { displayName, fileRole } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { ChatFileChip } from "./chat-file-chip";
import { clockTime, firstName, isToday } from "./format";
import { PlaceChip } from "./hidden-line";

/*
 * A shared chat's lines (W28 to W36): each person's message and each run under a 28px avatar or
 * agent mark, with the name and the time, so several people can follow who said what. A chat that
 * isn't shared keeps W04's bubbles.
 */

/** "9:12" today, "Nov 20, 16:04" before. */
export function lineTime(iso: string | null | undefined): string {
  if (!iso) return "";
  if (isToday(iso)) return clockTime(iso);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clockTime(iso)}`;
}

/** A person's 28px avatar. */
export function PersonMark({ name }: { name: string }) {
  return (
    <Avatar className="size-7" aria-hidden>
      <AvatarFallback className="text-[11px] leading-3.5">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

/** The mark column and the body of one line. */
export function ChatLine({ mark, children, className }: { mark: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 gap-3", className)}>
      <span className="flex w-7 shrink-0 justify-start">{mark}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
    </div>
  );
}

/** "Alex Morgan 9:12", with anything else (a chip) between. */
export function LineHeader({ name, at, children }: { name: string; at?: string | null; children?: ReactNode }) {
  return (
    <div className="flex h-5 min-w-0 items-center gap-2">
      <span className="truncate text-sm font-semibold text-foreground">{name}</span>
      {children}
      {at ? <span className="shrink-0 text-xs text-muted-foreground">{lineTime(at)}</span> : null}
    </div>
  );
}

/** "[AM] for Alex" or "[SL] for you": whose access a run works with (W28). */
export function ForChip({ name, isViewer }: { name: string; isViewer: boolean }) {
  return (
    <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm border border-border pr-1.5 pl-0.75">
      <Avatar className="size-3.5 after:hidden" aria-hidden>
        <AvatarFallback className="text-[7px] leading-2">{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="text-2xs font-medium text-foreground">for {isViewer ? "you" : firstName(name)}</span>
    </span>
  );
}

type AttachmentLike = { nodeId?: string; hidden?: boolean; name?: string | null; chatFile?: ChatFile };

/** A person's files on their message: each opens; one the reader can't open says where it is. */
export function LineAttachments({
  chatId,
  attachments,
  onOpen,
}: {
  chatId: string;
  attachments: readonly AttachmentLike[];
  onOpen: (nodeId: string) => void;
}) {
  const tree = useTreeState();
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {attachments.map((attachment, index) => {
        if (attachment.hidden || !attachment.nodeId) return <HiddenFileChip key={index} folder={attachment.name ?? null} />;
        // Pasted or dropped: the chat's own file, which every reader opens.
        if (attachment.chatFile) return <ChatFileChip key={attachment.nodeId} chatId={chatId} nodeId={attachment.nodeId} file={attachment.chatFile} />;
        const node = getNode(tree, attachment.nodeId);
        // Files by the names Files shows (W74).
        const name = node ? displayName(node, tree) : "File";
        const gone = tree.loaded && !node;
        return (
          <button
            key={attachment.nodeId}
            type="button"
            disabled={gone}
            onClick={() => onOpen(attachment.nodeId!)}
            className="flex h-5.5 max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:text-muted-foreground"
          >
            <NodeIcon name={node?.name ?? name} mediaType={node?.mediaType} role={node ? fileRole(node, tree) : "file"} strokeWidth={1.75} className="size-3.5 shrink-0" />
            <span className="truncate">{gone ? "Deleted file" : name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A file the reader can't open (W28): "A file in [Customer data]", or one from before sharing. */
export function HiddenFileChip({ folder }: { folder: string | null }) {
  return (
    <span className="flex h-5.5 items-center gap-1.5 rounded-sm border border-border bg-muted pr-2 pl-1.5 text-xs">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      {folder ? (
        <>
          <span className="text-muted-foreground">A file in</span>
          <PlaceChip place={{ name: folder, kind: "folder" }} />
        </>
      ) : (
        <span className="text-muted-foreground">A file you can't open</span>
      )}
    </span>
  );
}

/** A person's message in a shared chat (W28): avatar, name and time, the text, then its files. */
export function PersonMessage({ message, onOpen }: { message: Message; onOpen: (nodeId: string) => void }) {
  return (
    <ChatLine mark={<PersonMark name={message.author.name} />}>
      <LineHeader name={message.author.name} at={message.createdAt} />
      <p className="text-sm leading-[22px] wrap-anywhere whitespace-pre-wrap text-foreground">{message.content}</p>
      <LineAttachments chatId={message.chatId} attachments={message.attachments as AttachmentLike[]} onOpen={onOpen} />
    </ChatLine>
  );
}

/** A message waiting for the run to end, in a shared chat (W31): Edit puts it back in the composer. */
export function QueuedPersonMessage({
  name,
  content,
  agentName,
  error,
  onEdit,
  onCancel,
  onRetry,
}: {
  name: string;
  content: string;
  agentName: string;
  error: string | undefined;
  onEdit: () => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  return (
    <ChatLine mark={<PersonMark name={name} />} className="[&>div]:gap-1">
      <div className="flex h-4.5 min-w-0 items-center gap-2">
        <span className="truncate text-sm font-semibold text-foreground">{name}</span>
        {error ? (
          <span className="truncate text-xs text-destructive">Couldn't send: {error}</span>
        ) : (
          <span className="flex h-4.5 shrink-0 items-center gap-1 rounded-sm border border-border bg-muted pr-1.5 pl-1.25">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} aria-hidden className="size-[11px] text-muted-foreground" />
            <span className="text-2xs font-medium text-foreground">Sends when {agentName} finishes</span>
          </span>
        )}
      </div>
      <p className="text-sm leading-[22px] wrap-anywhere whitespace-pre-wrap text-muted-foreground">{content}</p>
      <div className="flex h-4 items-center gap-3 text-xs font-medium">
        {error ? (
          <button type="button" onClick={onRetry} className="text-link outline-none hover:underline focus-visible:underline">
            Try again
          </button>
        ) : (
          <button type="button" onClick={onEdit} className="text-link outline-none hover:underline focus-visible:underline">
            Edit
          </button>
        )}
        <button type="button" onClick={onCancel} className="text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          Cancel
        </button>
      </div>
    </ChatLine>
  );
}

/** "Dana started this chat · Nov 20", above the first message once the whole history is loaded (W32). */
export function StartOfHistory({ creatorName, at, viewerIsCreator }: { creatorName: string; at: string; viewerIsCreator: boolean }) {
  const date = new Date(at);
  const day = Number.isNaN(date.getTime()) ? "" : isToday(at) ? "today" : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1 bg-border" />
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="size-3" />
        {viewerIsCreator ? "You" : firstName(creatorName) || "Someone"} started this chat{day ? ` · ${day}` : ""}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** Older messages, a page at a time (W28, W31). */
export function LoadEarlier({ loading, onLoad }: { loading: boolean; onLoad: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1 bg-border" />
      {loading ? (
        <span className="flex h-6 shrink-0 items-center gap-1.5 text-xs text-muted-foreground" role="status">
          {/* Loading history isn't agent activity: the plain spinner, not the agent one. */}
          <Spinner variant="current" className="size-3" />
          Loading earlier messages
        </span>
      ) : (
        <Button variant="outline" size="sm" onClick={onLoad}>
          <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={2} data-icon="inline-start" />
          Load earlier
        </Button>
      )}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
