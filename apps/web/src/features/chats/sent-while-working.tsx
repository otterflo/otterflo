import type { ComponentProps, ReactNode } from "react";
import { Face } from "@otterflo/ui/components/face";
import { ArrowTurnDownIcon, Clock01Icon, HugeiconsIcon, Message01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import type { Message } from "@/lib/api/types";
import { Markdown } from "@/lib/markdown";
import { AboutMark } from "./about-mark";
import { ChatLine, isOwnMessage, LineHeader, OwnBubble, PersonMessage, Words } from "./chat-lines";
import { MessageFiles } from "./message-files";
import type { QueuedMessage } from "./queue";
import { type RunMessageBlock, waitingLabel } from "./run-messages";
import { useSharedChat } from "./shared-chat";

/*
 * A person's messages sent while an agent worked (./run-messages.ts): at the bottom of the chat,
 * lighter and labeled, until the agent has them; then where they came in, among the agent's work,
 * as any message of theirs.
 */

const LIGHTER = "bg-subtle/55 text-muted-foreground";

/** What a message waits for, and what its sender can do about it. */
function WaitingFor({ icon, delivery, className, children }: { icon?: IconSvgElement; delivery?: string; className?: string; children: ReactNode }) {
  return (
    <div data-delivery={delivery} className={cn("flex min-h-5 max-w-full min-w-0 flex-wrap items-center gap-x-3 text-[12px] leading-4 text-muted-foreground", QUIET_LINKS, TALL_LINKS, className)}>
      {icon ? <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="-mr-1.5 size-3.5 shrink-0" /> : null}
      {children}
    </div>
  );
}

const WORD_BUTTON = "shrink-0 font-medium outline-none disabled:pointer-events-none disabled:opacity-50";

/** A message the agent doesn't have yet. Its sender may take it back until it does. */
export function WaitingMessage({
  message,
  mine,
  canRemove,
  removing,
  onRemove,
  onOpen,
}: {
  message: Message;
  mine: boolean;
  canRemove: boolean;
  removing: boolean;
  onRemove: () => void;
  onOpen: (nodeId: string) => void;
}) {
  const steering = !!message.runId && message.delivery?.mode === "steer";
  // "Sent while working", "Queued", or for a held message "Starts the next run".
  const label = (
    <WaitingFor icon={steering ? ArrowTurnDownIcon : Clock01Icon} delivery={message.runId ? (message.delivery?.mode ?? "follow_up") : "held"}>
      <span>{waitingLabel(message)}</span>
      {canRemove ? (
        <WordButton disabled={removing} onClick={onRemove}>
          Take back
        </WordButton>
      ) : null}
    </WaitingFor>
  );
  if (!mine) {
    return (
      <ChatLine mark={<Face name={message.author.name} aria-hidden />}>
        <LineHeader name={message.author.name} at={message.createdAt} />
        <AboutMark about={message.about} chatId={message.chatId} className="py-0.5" />
        <Words text={message.content} className="text-muted-foreground" />
        <MessageFiles message={message} onOpen={onOpen} className="py-1.5" />
        {label}
      </ChatLine>
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-end gap-1.5" data-waiting-message={message.id}>
      <AboutMark about={message.about} chatId={message.chatId} />
      <OwnBubble text={message.content} at={message.createdAt} className={LIGHTER} />
      <MessageFiles message={message} align="end" onOpen={onOpen} />
      {label}
    </div>
  );
}

/** The reader's own message that hasn't gone out yet: lighter, over what it waits for and what they can do about it. */
export function UnsentMessage({ content, icon, children }: { content: string; icon?: IconSvgElement; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-end gap-1.5">
      <OwnBubble text={content} className={LIGHTER} />
      <WaitingFor icon={icon} className="justify-end gap-y-1 text-right">
        {children}
      </WaitingFor>
    </div>
  );
}

/** What someone can do about a message of theirs: a word they can press. */
export function WordButton({ children, ...props }: Omit<ComponentProps<"button">, "type" | "className">) {
  return (
    <button type="button" className={WORD_BUTTON} {...props}>
      {children}
    </button>
  );
}

/** A message of the reader's that this browser holds until the run at work ends (./queue.ts), or that couldn't go out. */
export function MessageInQueue({
  message,
  first,
  agentName,
  onEdit,
  onCancel,
  onRetry,
}: {
  message: QueuedMessage;
  /** The next one to go. The others wait for it, and for what it starts. */
  first: boolean;
  /** The agent at work. */
  agentName: string;
  onEdit: () => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const { error, input } = message;
  const files = input.attachments?.length ?? 0;
  return (
    <UnsentMessage content={input.content} icon={error ? undefined : Clock01Icon}>
      {error ? <span className="min-w-0 wrap-anywhere text-destructive">Couldn't send: {error}</span> : <span className="min-w-0">{first ? `Sends when ${agentName} finishes` : "Sends after that one"}</span>}
      {files > 0 ? <span>{files === 1 ? "1 file" : `${files} files`}</span> : null}
      {error ? <WordButton onClick={onRetry}>Try again</WordButton> : null}
      <WordButton onClick={onEdit}>Edit</WordButton>
      <WordButton onClick={onCancel}>Take back</WordButton>
    </UnsentMessage>
  );
}

/**
 * A message the agent got while it worked, in place among its work: the person's own message, as
 * the chat shows it elsewhere. `message` when the chat has it loaded (for its files), else the
 * event's text.
 */
export function SentInRun({
  block,
  message,
  viewerId,
  onOpen,
}: {
  block: Pick<RunMessageBlock, "text" | "author">;
  message: Message | null;
  viewerId: string;
  onOpen: (nodeId: string) => void;
}) {
  const { shared } = useSharedChat();
  if (message) return <PersonMessage message={message} mine={isOwnMessage(message, viewerId)} onOpen={onOpen} />;
  // An older server doesn't say who wrote it: in a chat of one's own, that is the reader.
  if (block.author ? block.author.userId === viewerId : !shared) {
    return (
      <div className="flex min-w-0 flex-col items-end">
        <OwnBubble text={block.text} />
      </div>
    );
  }
  const name = block.author?.name ?? "";
  return (
    <ChatLine mark={<Face name={name} aria-hidden />}>
      <LineHeader name={name} />
      <Words text={block.text} />
    </ChatLine>
  );
}

/** In an agent's session: a person's message where it came in among the agent's steps. */
export function SentMessageNote({ block }: { block: RunMessageBlock }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line-raised bg-muted px-2.5 py-1.5" data-sent-message={block.delivery}>
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium text-foreground">{block.author?.name || "Someone"}</span>
      </span>
      <Markdown text={block.text} className="gap-1.5 text-xs leading-4 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line" />
    </div>
  );
}
